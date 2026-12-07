
import re
from urllib.parse import urljoin, urlsplit

from defusedxml import ElementTree
from lxml.html import fromstring
from scrapy.http import HtmlResponse

from .index import Document, clean
from .urls import PolicyError, normalize, origin

LOGIN_SEGMENTS = {"login", "log-in", "signin", "sign-in", "logout", "signout", "oauth", "oauth2", "sso", "account"}


def link(base, reference):
    if not reference or len(reference) > 2048 or reference.startswith("#"):
        return None
    try:
        value = normalize(urljoin(base, reference.strip()))
        if set(urlsplit(value).path.lower().split("/")) & LOGIN_SEGMENTS:
            return None
        return value
    except PolicyError:
        return None


def directives(response, tree):
    values = [value.decode("latin1") for value in response.headers.getlist("X-Robots-Tag")]
    values.extend(node.get("content", "") for node in tree.xpath("//meta[@name]")
                  if node.get("name", "").lower() in {"robots", "zovikbot"})
    return {token for token in re.split(r"[\s,;:]+", " ".join(values).lower()) if token}


def extract(response: HtmlResponse):
    if not response.body:
        return None, [], False
    tree = fromstring(response.text)
    rules = directives(response, tree)
    noindex = bool(rules & {"noindex", "none"})
    if tree.xpath('//input[translate(@type,"PASSWORD","password")="password"]'):
        return None, [], True

    references = []
    if not rules & {"nofollow", "none"}:
        for node in tree.xpath("//a[@href]")[:600]:
            if "nofollow" not in node.get("rel", "").lower().split():
                item = link(response.url, node.get("href"))
                if item and item != response.url:
                    references.append(item)

    if noindex:
        return None, references, True
    meta = {node.get("name", "").lower(): node.get("content", "")
            for node in tree.xpath("//meta[@name][@content]")}
    title = clean(" ".join(tree.xpath("//title/text()") or tree.xpath("//h1//text()")), 280)
    candidate = next((link(response.url, node.get("href")) for node in tree.xpath("//link[@rel][@href]")
                      if "canonical" in node.get("rel", "").lower().split()), None)
    canonical = candidate if candidate and origin(candidate) == origin(response.url) else ""

    for node in tree.xpath("//script|//style|//template|//noscript|//svg|//nav|//header|//footer|//aside|//form|//*[@hidden]"):
        node.drop_tree()
    containers = tree.xpath("//main|//article|//*[@role='main']") or tree.xpath("//body") or [tree]
    body = clean(" ".join(containers[0].itertext()), 140_000)
    if len(body) < 60:
        return None, references, False
    return Document(
        response.url, title or urlsplit(response.url).hostname, clean(meta.get("description", ""), 550),
        clean(meta.get("keywords", ""), 400), body, canonical,
    ), references, False


def sitemap(body, base):
    root = ElementTree.fromstring(body, forbid_dtd=True, forbid_entities=True, forbid_external=True)
    kind = root.tag.rsplit("}", 1)[-1]
    if kind not in {"sitemapindex", "urlset"}:
        return
    for node in root.findall("./{*}*/{*}loc")[:200]:
        address = link(base, node.text)
        if address:
            yield address, "sitemap" if kind == "sitemapindex" else "page"

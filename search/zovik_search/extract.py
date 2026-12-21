
import gzip
import io
import re
import zlib
from urllib.parse import urljoin, urlsplit

from defusedxml import ElementTree
from lxml.html import fromstring
from scrapy.http import HtmlResponse

from .index import Document, clean
from .urls import PolicyError, normalize, origin

LOGIN_SEGMENTS = {"login", "log-in", "signin", "sign-in", "logout", "signout", "oauth", "oauth2", "sso", "account"}
JOURNALS = {
    ("njns.nust.edu.pk", "/index.php/njns/article/view/"),
    ("www.journal.psc.edu.pk", "/index.php/pp/article/view/"),
    ("journal.psc.edu.pk", "/index.php/pp/article/view/"),
    ("journals.iobm.edu.pk", "/index.php/pjets/article/view/"),
    ("ojs.ucp.edu.pk", "/index.php/ucpjst/article/view/"),
}


def source_license(address):
    url = urlsplit(address)
    if url.hostname == "developer.mozilla.org" and url.path.startswith("/en-US/docs/"):
        return "MDN CC BY-SA 2.5"
    if url.hostname == "docs.python.org" and url.path.startswith("/3/"):
        return "Python Software Foundation License"
    if url.hostname == "www.postgresql.org" and url.path.startswith("/docs/current/"):
        return "PostgreSQL License"
    if url.hostname == "docs.djangoproject.com" and url.path.startswith("/en/5.2/"):
        return "Django BSD-3-Clause"
    if url.hostname == "www.sba.gov" and url.path.startswith(("/business-guide/", "/counseling/")):
        return "U.S. Small Business Administration"
    if ((url.hostname == "consumer.ftc.gov" and url.path.startswith("/articles/")) or
            (url.hostname == "www.ftc.gov" and url.path.startswith("/business-guidance/resources/"))):
        return "U.S. Federal Trade Commission"
    if url.hostname == "wiki.openstreetmap.org" and url.path.startswith("/wiki/"):
        return "OpenStreetMap Wiki CC BY-SA 2.0"
    return ""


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
    address = urlsplit(response.url)
    license_name = source_license(response.url)
    credit = ""
    if any(address.hostname == host and address.path.startswith(prefix) for host, prefix in JOURNALS):
        if not tree.xpath('//a[starts-with(@href,"https://creativecommons.org/licenses/by/4.0") or starts-with(@href,"http://creativecommons.org/licenses/by/4.0")]'):
            return None, references, False
        credit = ", ".join(tree.xpath('//meta[@name="citation_author"]/@content'))
        if not credit:
            return None, references, False
        license_name = "CC BY 4.0"
        title = clean(meta.get("citation_title") or title, 280)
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
        clean(meta.get("keywords", ""), 400), body, canonical, license_name, credit,
    ), references, False


def sitemap(body, base):
    if body.startswith(b"\x1f\x8b"):
        maximum = 8 * 1024 * 1024
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(body)) as compressed:
                body = compressed.read(maximum + 1)
        except (EOFError, OSError, zlib.error) as error:
            raise ValueError("Invalid compressed sitemap.") from error
        if len(body) > maximum:
            raise ValueError("Expanded sitemap exceeds eight MiB.")
    root = ElementTree.fromstring(body, forbid_dtd=True, forbid_entities=True, forbid_external=True)
    kind = root.tag.rsplit("}", 1)[-1]
    if kind not in {"sitemapindex", "urlset"}:
        raise ValueError("Unsupported sitemap root.")
    for node in root.findall("./{*}*/{*}loc")[:200]:
        address = link(base, node.text)
        if address:
            yield address, "sitemap" if kind == "sitemapindex" else "page"

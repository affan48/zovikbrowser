
import asyncio
from collections import Counter
from urllib.parse import urlsplit
from xml.etree.ElementTree import ParseError

import scrapy
from defusedxml.common import DefusedXmlException
from lxml.etree import ParserError
from scrapy.crawler import AsyncCrawlerProcess
from scrapy.http import Headers, HtmlResponse, Response

from .extract import extract, link, sitemap
from .index import SQLiteIndex
from .transport import FetchError, Transport
from .urls import PolicyError, normalize

SETTINGS = {
    "TWISTED_REACTOR_ENABLED": False,
    "CONCURRENT_REQUESTS": 1,
    "DOWNLOAD_HANDLERS_BASE": {},
    "DOWNLOAD_HANDLERS": {
        "http": "zovik_search.crawler.PublicDownload",
        "https": "zovik_search.crawler.PublicDownload",
    },
    "ROBOTSTXT_OBEY": False,  # The pinned handler enforces fail-closed robots policy, including redirects.
    "COOKIES_ENABLED": False,
    "HTTPPROXY_ENABLED": False,
    "REDIRECT_ENABLED": False,
    "METAREFRESH_ENABLED": False,
    "RETRY_ENABLED": False,
    "TELNETCONSOLE_ENABLED": False,
    "LOG_ENABLED": False,
}


class PublicDownload:
    lazy = False

    @classmethod
    def from_crawler(cls, crawler):
        obj = cls()
        obj.crawler = crawler
        return obj

    async def download_request(self, request):
        purpose = request.meta["purpose"]
        if request.method != "GET" or purpose not in {"page", "sitemap"}:
            raise FetchError("unsupported crawl request")
        resource = await asyncio.to_thread(self.crawler.spider.transport.get, request.url, purpose)
        request.meta["sitemaps"] = resource.sitemaps
        headers = Headers()
        for name, value in resource.headers:
            headers.appendlist(name, value.encode("latin1"))
        response_type = HtmlResponse if purpose == "page" else Response
        return response_type(resource.url, headers=headers, status=resource.status, body=resource.body, request=request)

    async def close(self):
        pass


class ZOVIKBot(scrapy.Spider):
    name = "ZOVIKBot"

    def __init__(self, seeds, path, requests, frontier, **kwargs):
        super().__init__(**kwargs)
        self.seeds = seeds
        self.index = SQLiteIndex(path)
        self.transport = Transport(requests, database=path)
        self.frontier = frontier
        self.seen = set()
        self.hosts = Counter()
        self.stats = Counter()
        self.failures = Counter()
        self.finished_reason = "interrupted"

    def request(self, url, depth=0, purpose="page", priority=0):
        url = normalize(url)
        key = url, purpose
        host = urlsplit(url).hostname
        if key in self.seen or len(self.seen) >= self.frontier or self.hosts[host] >= 14:
            return
        if self.transport.requests >= self.transport.budget:
            return
        self.seen.add(key)
        self.hosts[host] += 1
        self.stats["scheduled_" + purpose] += 1
        return scrapy.Request(url, callback=self.parse, errback=self.error, priority=priority,
                              dont_filter=True, meta={"purpose": purpose, "crawl_depth": depth})

    async def start(self):
        for address in self.seeds:
            request = self.request(address, priority=100)
            if request:
                yield request

    def parse(self, response):
        depth = response.meta["crawl_depth"]
        if response.meta["purpose"] == "sitemap":
            self.stats["sitemaps_fetched"] += 1
            try:
                for target, purpose in sitemap(response.body, response.url):
                    request = self.request(target, depth + 1, purpose, -2) if depth < 3 else None
                    if request:
                        yield request
            except (DefusedXmlException, ParseError):
                self.failures["invalid sitemap"] += 1
            return

        self.stats["pages_fetched"] += 1
        if response.request.url != response.url:
            self.stats["redirected_pages"] += 1
            self.index.remove(response.request.url)
        for announced in response.meta["sitemaps"]:
            address = link(response.url, announced)
            if address:
                request = self.request(address, 0, "sitemap", 12)
                if request:
                    yield request

        try:
            document, links, noindex = extract(response)
        except (ValueError, ParserError):
            self.failures["HTML extraction failed"] += 1
            return
        if noindex:
            self.index.remove(response.url)
            self.stats["excluded_noindex_or_login"] += 1
        elif document:
            self.stats[self.index.publish(document)] += 1
            if document.canonical_hint and document.canonical_hint != response.url:
                request = self.request(document.canonical_hint, depth, priority=30)
                if request:
                    yield request
        else:
            self.index.remove(response.url)
            self.stats["excluded_empty"] += 1

        if depth >= 2:
            return
        parent = urlsplit(response.url).hostname
        internal = [url for url in dict.fromkeys(links) if urlsplit(url).hostname == parent]
        external = [url for url in dict.fromkeys(links) if urlsplit(url).hostname != parent]
        for category, candidates in (("internal", internal[:8]), ("external", external[:4])):
            for target in candidates:
                request = self.request(target, depth + 1, priority=4 if category == "internal" else 6)
                if request:
                    self.stats["discovered_" + category] += 1
                    yield request

    def error(self, failure):
        error = failure.value
        if isinstance(error, FetchError) and error.remove and failure.request.meta["purpose"] == "page":
            self.index.remove(failure.request.url)
        key = str(error) if isinstance(error, PolicyError) else type(error).__name__
        self.failures[key] += 1

    def closed(self, reason):
        self.finished_reason = reason

    def report(self):
        return {**self.stats, "network_requests": self.transport.requests, "failures": dict(self.failures),
                "finish_reason": self.finished_reason}


def crawl(seeds, path, requests, frontier):
    process = AsyncCrawlerProcess(SETTINGS)
    crawler = process.create_crawler(ZOVIKBot)
    process.crawl(crawler, seeds=seeds, path=path, requests=requests, frontier=frontier)
    process.start()
    if not crawler.spider:
        raise RuntimeError("Scrapy did not start")
    report = crawler.spider.report()
    if crawler.stats.get_value("spider_exceptions/count", 0):
        raise RuntimeError("Scrapy spider callback failed")
    return report

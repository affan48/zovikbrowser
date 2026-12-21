
import asyncio
import os
import sqlite3
import time
from collections import Counter
from urllib.parse import urlsplit
from xml.etree.ElementTree import ParseError

import scrapy
from defusedxml.common import DefusedXmlException
from lxml.etree import ParserError
from scrapy.crawler import AsyncCrawlerProcess
from scrapy.http import Headers, HtmlResponse, Response

from .extract import extract, link, sitemap
from .index import SQLiteIndex, connection
from .jobs import control, change_control
from .resources import INDEX_STORAGE_LIMIT, limit, storage_bytes, under_pressure, working_set_mib
from .transport import FetchError, Transport
from .urls import PolicyError, normalize, origin

SETTINGS = {
    "TWISTED_REACTOR_ENABLED": False,
    "CONCURRENT_REQUESTS": 2,
    "CONCURRENT_REQUESTS_PER_DOMAIN": 1,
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
    "LOG_LEVEL": "ERROR",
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
        spider = self.crawler.spider
        if spider.at_capacity or storage_bytes(spider.path) >= INDEX_STORAGE_LIMIT - 8 * 1024 * 1024:
            raise FetchError("index limit reached")
        start = time.monotonic()
        while True:
            action = control(spider.path, spider.job)
            if action == "cancel":
                raise FetchError("cancelled")
            working, _ = working_set_mib()
            constrained = under_pressure() or (working is not None and working >= 230)
            if action != "pause" and not constrained:
                break
            if time.monotonic() - start > 25:
                if spider.job and action == "run":
                    change_control(spider.path, spider.job, "pause")
                raise FetchError("paused")
            await asyncio.sleep(1)
        for attempt in range(2):
            try:
                resource = await asyncio.to_thread(spider.transport.get, request.url, purpose)
                break
            except FetchError as error:
                transient = str(error).startswith("network failure:") and "SSLCert" not in str(error)
                if not transient or attempt or control(spider.path, spider.job) != "run":
                    raise
                await asyncio.sleep(2 ** (attempt + 1))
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

    def __init__(self, seeds, path, requests, frontier, job=None, **kwargs):
        super().__init__(**kwargs)
        self.seeds = seeds
        self.index = SQLiteIndex(path)
        self.path = path
        self.job = job
        self.additive = os.environ.get("ZOVIK_ADDITIVE_CRAWL") == "1"
        self.at_capacity = False
        self.origins = {origin(url) for url in seeds}
        self.batch = []
        self.transport = Transport(requests, database=path, job=job)
        self.frontier = frontier
        self.seen = set()
        self.hosts = Counter()
        self.stats = Counter()
        self.pending = []
        self.deferred = []
        if self.additive:
            with connection(path) as db:
                total = db.execute("SELECT count(*) FROM documents").fetchone()[0]
            self.at_capacity = total >= limit("ZOVIK_MAX_DOCUMENTS", 1000, 1, 1000)
        if job:
            with connection(path) as db:
                rows = db.execute("SELECT url,purpose,depth,priority,done FROM crawl_frontier WHERE job=? ORDER BY rowid", (job,)).fetchall()
                if db.execute("SELECT scoped FROM jobs WHERE id=?", (job,)).fetchone()[0]:
                    self.origins = {origin(row["url"]) for row in rows}
                if not rows:
                    self.deferred = db.execute("""
                        SELECT url, purpose, depth, priority FROM crawl_frontier
                        WHERE job=(
                            SELECT previous.id FROM jobs previous
                            JOIN jobs current ON current.id=?
                            WHERE previous.id<current.id AND previous.status='completed'
                              AND previous.seeds=current.seeds
                            ORDER BY previous.id DESC LIMIT 1
                        ) AND result IN ('request budget exhausted','host request budget exhausted')
                        ORDER BY priority DESC, url LIMIT ?
                    """, (job, frontier)).fetchall()
            for row in rows:
                self.seen.add((row["url"], row["purpose"]))
                self.hosts[urlsplit(row["url"]).hostname] += 1
                if not row["done"]:
                    self.pending.append(tuple(row)[:4])
        self.failures = Counter()
        self.finished_reason = "interrupted"
        self.transport.allowed_origins = self.origins

    def request(self, url, depth=0, purpose="page", priority=0):
        url = normalize(url)
        if not self.transport.in_scope(url, purpose):
            return
        key = url, purpose
        host = urlsplit(url).hostname
        if key in self.seen or len(self.seen) >= self.frontier or self.hosts[host] >= limit("ZOVIK_HOST_FRONTIER", 14, 2, 1200):
            return
        self.seen.add(key)
        self.hosts[host] += 1
        self.stats["scheduled_" + purpose] += 1
        if self.job:
            with connection(self.path) as db:
                db.execute("INSERT OR IGNORE INTO crawl_frontier(job,url,purpose,depth,priority) VALUES (?,?,?,?,?)",
                           (self.job,url,purpose,depth,priority))
        return self.to_request(url, purpose, depth, priority)

    def to_request(self, url, purpose, depth, priority):
        return scrapy.Request(url, callback=self.parse, errback=self.error, priority=priority,
                              dont_filter=True, meta={"purpose": purpose, "crawl_depth": depth})

    def checkpoint(self, requests, result='processed'):
        if self.job:
            with connection(self.path) as db:
                db.executemany("UPDATE crawl_frontier SET done=1,result=? WHERE job=? AND url=? AND purpose=?",
                               [(result, self.job, request.url, request.meta["purpose"]) for request in requests])

    def flush(self):
        if not self.batch:
            return
        requests, documents = zip(*self.batch)
        self.batch.clear()
        try:
            results = self.index.publish_batch(documents, additive=self.additive)
        except sqlite3.OperationalError as error:
            if error.sqlite_errorcode != sqlite3.SQLITE_FULL:
                raise
            results = ["storage_limit"] * len(documents)
        self.stats.update(results)
        for request, result in zip(requests, results):
            self.checkpoint([request], result)
        self.at_capacity = "storage_limit" in results or (self.additive and "document_limit" in results)

    async def start(self):
        for url, purpose, depth, priority in self.pending:
            yield self.to_request(url, purpose, depth, priority)
        for address in self.seeds:
            request = self.request(address, priority=100)
            if request:
                yield request

        for url, purpose, depth, priority in self.deferred:
            request = self.request(url, depth, purpose, max(priority, 20))
            if request:
                self.stats["carried_forward"] += 1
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
            except (DefusedXmlException, ParseError, ValueError):
                self.failures["invalid sitemap"] += 1
                self.checkpoint([response.request], "invalid sitemap")
                return
            self.checkpoint([response.request])
            return

        self.stats["pages_fetched"] += 1
        if response.request.url != response.url:
            self.stats["redirected_pages"] += 1
            self.flush()
            if not self.additive:
                self.index.remove(response.request.url)
        for announced in response.meta["sitemaps"] if depth < 2 else ():
            address = link(response.url, announced)
            if address:
                request = self.request(address, 0, "sitemap", 12)
                if request:
                    yield request

        try:
            document, links, noindex = extract(response)
        except (ValueError, ParserError):
            self.failures["HTML extraction failed"] += 1
            self.checkpoint([response.request])
            return
        if noindex:
            self.flush()
            if not self.additive:
                self.index.remove(response.url)
            self.checkpoint([response.request], "excluded")
            self.stats["excluded_noindex_or_login"] += 1
        elif document:
            self.batch.append((response.request, document))
            if len(self.batch) >= 6:
                self.flush()
            if document.canonical_hint and document.canonical_hint != response.url:
                request = self.request(document.canonical_hint, depth, priority=30)
                if request:
                    yield request
        else:
            self.flush()
            if not self.additive:
                self.index.remove(response.url)
            self.checkpoint([response.request], "excluded")
            self.stats["excluded_empty"] += 1

        if depth >= 2:
            return
        parent = urlsplit(response.url).hostname
        eligible = [url for url in dict.fromkeys(links) if self.transport.in_scope(url, "page")]
        internal = [url for url in eligible if urlsplit(url).hostname == parent]
        external = [url for url in eligible if urlsplit(url).hostname != parent] if not self.origins else []
        for category, candidates in (("internal", internal[:8]), ("external", external[:4])):
            for target in candidates:
                request = self.request(target, depth + 1, priority=4 if category == "internal" else 6)
                if request:
                    self.stats["discovered_" + category] += 1
                    yield request

    def error(self, failure):
        error = failure.value
        if not self.additive and isinstance(error, FetchError) and error.remove and failure.request.meta["purpose"] == "page":
            self.index.remove(failure.request.url)
        key = str(error) if isinstance(error, PolicyError) else type(error).__name__
        self.failures[key] += 1
        if key not in {'paused', 'cancelled'}:
            self.checkpoint([failure.request], key)

    def closed(self, reason):
        self.flush()
        self.index.checkpoint()
        action = control(self.path, self.job)
        self.finished_reason = {"pause": "paused", "cancel": "cancelled"}.get(action, reason)

    def report(self):
        _, peak = working_set_mib()
        return {**self.stats, "network_requests": self.transport.requests, "failures": dict(self.failures),
                "finish_reason": self.finished_reason, "peak_working_set_mib": round(peak, 2) if peak is not None else None}


def crawl(seeds, path, requests, frontier, job=None):
    process = AsyncCrawlerProcess(SETTINGS)
    crawler = process.create_crawler(ZOVIKBot)
    process.crawl(crawler, seeds=seeds, path=path, requests=requests, frontier=frontier, job=job)
    process.start()
    if not crawler.spider:
        raise RuntimeError("Scrapy did not start")
    report = crawler.spider.report()
    callback_errors = crawler.stats.get_value("spider_exceptions/count", 0)
    if callback_errors:
        report.update(finish_reason="callback_error", callback_errors=callback_errors)
    return report

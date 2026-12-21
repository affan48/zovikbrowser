
import gzip
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from zovik_search.api import create_app
from zovik_search.commoncrawl import MAX_EXPANDED, catalog_request, parse_record, record_bytes
from zovik_search.crawler import ZOVIKBot
from zovik_search.extract import sitemap
from zovik_search.index import Document, SQLiteIndex, connection, initialize
from zovik_search.jobs import change_control, claim, control, dashboard, enqueue, finish, seed_put


def document(url, title, body):
    return Document(url, title, "", "", body)


def warc(address, extra_header=b""):
    body = b"<title>Real fixture</title><p>This content is long enough to index in the controlled archive test.</p>"
    http = b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n" + extra_header + b"\r\n" + body
    return gzip.compress(b"WARC/1.1\r\nWARC-Type: response\r\nWARC-Target-URI: " + address.encode() +
                         b"\r\nContent-Length: " + str(len(http)).encode() + b"\r\n\r\n" + http)


class ScalableIndexTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "index.sqlite"
        initialize(self.path)
        self.index = SQLiteIndex(self.path)

    def test_exact_domain_and_brand_without_token_in_text(self):
        url = "https://www.samplebrand.example.com/"
        self.index.publish(document("https://www.dropteez.store/", "T-shirts", "Plain content about fashion"))
        self.index.publish(document(url, "Overview", "A document which never mentions the site's brand."))
        self.assertEqual(self.index.search("dropteez", 1, 2)["results"][0]["url"], "https://www.dropteez.store/")
        self.assertEqual(self.index.search(url.split("/")[2], 1, 2)["results"][0]["url"], url)
        self.assertEqual(self.index.search("notindexedbrand", 1, 10)["total"], 0)

    def test_batch_cap_and_unchanged_incremental_writes(self):
        original = document("https://example.com/a", "A", "first content")
        second = document("https://example.com/b", "B", "second content")
        with patch.dict(os.environ, {"ZOVIK_MAX_DOCUMENTS": "1"}):
            self.assertEqual(self.index.publish_batch([original, second, original]),
                             ["indexed", "document_limit", "unchanged"])
        self.assertEqual(self.index.search("second", 1, 1)["total"], 0)

    def test_pause_resume_cancel_and_no_overlap(self):
        seed_put(self.path, "https://example.com/", True, 24)
        job = enqueue(self.path)
        change_control(self.path, job, "pause")
        self.assertIsNone(claim(self.path))
        change_control(self.path, job, "run")
        self.assertEqual(claim(self.path)[0], job)
        self.assertIsNone(claim(self.path))
        change_control(self.path, job, "cancel")
        self.assertEqual(control(self.path, job), "cancel")

    def test_budget_deferred_frontier_carries_to_matching_crawl(self):
        seed = "https://example.com/"
        seed_put(self.path, seed, True, 24)
        previous = enqueue(self.path)
        claim(self.path)
        with connection(self.path) as db:
            db.executemany(
                "INSERT INTO crawl_frontier VALUES (?,?,?,1,4,1,?)",
                [(previous, seed + "deferred", "page", "request budget exhausted"),
                 (previous, seed + "denied", "page", "robots denied")],
            )
        finish(self.path, previous, "completed", {})
        current = enqueue(self.path)
        _, seeds = claim(self.path)
        spider = ZOVIKBot(seeds, self.path, 10, 14, current)
        self.assertEqual([row["url"] for row in spider.deferred], [seed + "deferred"])

    def test_cache_opt_in_and_public_health_admin_auth(self):
        with patch.object(SQLiteIndex, "search", return_value={"total": 0}) as search:
            with TestClient(create_app(self.path, self.path.parent, "test-secret-at-least-twenty-four", ["testserver"])) as client:
                payload = {"q": "private content"}
                for _ in range(2):
                    client.post("/api/search", json=payload)
                self.assertEqual(search.call_count, 2)
                for _ in range(2):
                    client.post("/api/search", json={"q": "normal"}, headers={"X-Zovik-Normal-Cache": "1"})
                self.assertEqual(search.call_count, 3)
                self.assertEqual(client.get("/api/health").json()["documents"], 0)
                self.assertEqual(client.post("/api/admin/crawls/1/pause").status_code, 401)
                self.assertEqual(client.get("/api/health", headers={"Host": "evil.example"}).status_code, 400)

    def test_console_bulk_sitemap_progress_and_retry(self):
        token = "test-secret-at-least-twenty-four"
        auth = {"Authorization": f"Bearer {token}"}
        with TestClient(create_app(self.path, self.path.parent, token, ["testserver"])) as client:
            payload = {"urls": ["https://example.com/map.xml", "https://example.com/map.xml#section"],
                       "kind": "sitemap", "rights_confirmed": True}
            self.assertEqual(client.post("/api/admin/submissions", json=payload).status_code, 401)
            self.assertEqual(client.post("/api/admin/submissions", json={**payload, "rights_confirmed": False}, headers=auth).status_code, 422)
            self.assertEqual(client.post("/api/admin/submissions", json={**payload, "urls": ["http://127.0.0.1/"]}, headers=auth).status_code, 422)
            response = client.post("/api/admin/submissions", json=payload, headers=auth)
            self.assertEqual(response.status_code, 202)
            job = response.json()["job"]
            self.assertEqual(claim(self.path), (job, []))
            spider = ZOVIKBot([], self.path, 10, 14, job)
            self.assertEqual(spider.pending, [("https://example.com/map.xml", "sitemap", 0, 100)])
            self.assertFalse(spider.transport.in_scope("https://unrelated.org/page", "page"))
            self.assertFalse(spider.transport.in_scope("https://unrelated.org/map.xml", "sitemap"))
            with connection(self.path) as db:
                db.execute("UPDATE crawl_frontier SET done=1,result='HTTP 503' WHERE job=?", (job,))
            self.assertEqual(dashboard(self.path)["jobs"][0]["progress"]["processed"], 1)
            finish(self.path, job, "completed", {})
            retried = client.post(f"/api/admin/retries/{job}", headers=auth)
            self.assertEqual(retried.status_code, 202)
            self.assertEqual(claim(self.path), (retried.json()["job"], []))

    def test_additive_writes_preserve_existing_canonical_and_content(self):
        url = "https://example.com/alias"
        target = "https://example.com/preferred"
        text = "Original retained content about index maintenance."
        self.index.publish(Document(url, "Original", "", "", text, target))
        self.assertEqual(self.index.publish_batch([document(target, "Canonical", text),
                                                   document(url, "Updated", "Replacement body")], additive=True),
                         ["duplicate", "unchanged"])
        self.assertEqual(self.index.search("maintenance", 1, 5)["results"][0]["url"], url)

    def test_gzip_sitemap_bounded_expansion(self):
        source = '<urlset><url><loc>https://example.com/article</loc></url></urlset>'
        self.assertEqual(list(sitemap(gzip.compress(source.encode()), 'https://example.com/map.xml.gz')),
                         [('https://example.com/article', 'page')])
        with self.assertRaisesRegex(ValueError, 'exceeds'):
            list(sitemap(gzip.compress(b'x' * (8 * 1024 * 1024 + 1)), 'https://example.com/map.xml.gz'))


class WarcTest(unittest.TestCase):
    def test_controlled_fixture_and_noindex(self):
        address = "https://example.com/public"
        item = parse_record(warc(address), address, "example.com")
        self.assertEqual(item.title, "Real fixture")
        self.assertIsNone(parse_record(warc(address, b"X-Robots-Tag: noindex\r\n"), address, "example.com"))
        with self.assertRaises(ValueError):
            parse_record(warc(address), address, "example.org")

    def test_compressed_bomb_and_invalid_ranges_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "byte limit"):
            parse_record(gzip.compress(b"x" * (MAX_EXPANDED + 1)), "https://example.com/", "example.com")
        with patch("zovik_search.commoncrawl.request") as network:
            for path, length in [("https://localhost/internal", "1"), ("crawl-data/CC-MAIN-2026-47/segments/123.1/warc/sample.warc.gz", "9999999")]:
                with self.assertRaises(ValueError):
                    record_bytes({"filename": path, "offset": "0", "length": length}, "CC-MAIN-2026-47")
            network.assert_not_called()


class ScopedArchiveTests(unittest.TestCase):
    def test_catalog_timeout_retries_once_but_invalid_response_does_not(self):
        with patch("zovik_search.commoncrawl.request", side_effect=[TimeoutError("slow"), b"catalog"]) as fetch:
            with patch("zovik_search.commoncrawl.time.sleep"):
                self.assertEqual(catalog_request("/collinfo.json", 100), b"catalog")
            self.assertEqual(fetch.call_count, 2)
        with patch("zovik_search.commoncrawl.request", side_effect=ValueError("invalid range")) as fetch:
            with self.assertRaisesRegex(ValueError, "invalid range"):
                catalog_request("/collinfo.json", 100)
            fetch.assert_called_once()

    def test_page_scope_blocks_sitemaps_and_external_requests_before_network(self):
        from zovik_search.transport import FetchError, Transport
        with patch.dict(os.environ, {"ZOVIK_CRAWL_PAGE_PREFIXES": "https://example.com/docs/"}):
            transport = Transport(6)
        self.assertTrue(transport.in_scope("https://example.com/docs/test", "page"))
        self.assertFalse(transport.in_scope("https://example.com/docs/site.xml", "sitemap"))
        with patch.object(transport, "_robots") as robots:
            with self.assertRaisesRegex(FetchError, "outside configured crawl scope"):
                transport.get("https://example.com/private", "page")
            robots.assert_not_called()

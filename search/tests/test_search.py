
import socket
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from defusedxml.common import DefusedXmlException
from fastapi.testclient import TestClient
from scrapy.http import HtmlResponse

from zovik_search.api import create_app
from zovik_search.extract import extract, sitemap
from zovik_search.index import Document, SQLiteIndex, initialize
from zovik_search.jobs import claim, dashboard, enqueue, finish, seed_put
from zovik_search.transport import FetchError, Resource, Transport
from zovik_search.urls import PolicyError, normalize, pin

PAGE = "https://example.com/docs"


def document(path, title, body, canonical=""):
    return Document("https://example.com/" + path, title, "Indexed description", "", body, canonical)


class PublicPolicyTest(unittest.TestCase):
    def test_normalization_rejects_unsafe_or_nonpublic_inputs(self):
        for url in ("file:///etc/passwd", "https://127.0.0.1/", "http://169.254.169.254/",
                    "http://[::ffff:127.0.0.1]/", "http://[64:ff9b::7f00:1]/", "https://hidden.onion./",
                    "https://name:password@example.com/", "https://example.com:8443/",
                    "https://localhost/", "https://example.com/?token=secret", "http://printer.local/",
                    "http://100.64.2.5/", "https://example.com\\@127.0.0.1/"):
            with self.subTest(url=url), self.assertRaises(PolicyError):
                normalize(url)
        self.assertEqual(normalize("https://ExAmPLe.COM:443/caf\u00e9#section"), "https://example.com/caf%C3%A9")

    def test_mixed_dns_answers_are_rejected_and_public_targets_are_numeric(self):
        public = (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("93.184.216.34", 443))
        private = (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("10.0.0.3", 443))
        with patch("socket.getaddrinfo", return_value=[public, private]):
            with self.assertRaisesRegex(PolicyError, "non-public"):
                pin("example.com", 443)
        with patch("socket.getaddrinfo", return_value=[public]) as lookup:
            self.assertEqual(pin("example.com", 443), [(socket.AF_INET, ("93.184.216.34", 443))])
            lookup.assert_called_once()

    def test_pinned_connection_dials_numeric_socket_without_resolving_hostname_again(self):
        from zovik_search.transport import PinnedConnection
        import time

        address = ("93.184.216.34", 80)
        with patch("socket.socket") as socket_factory, patch("socket.getaddrinfo") as dns:
            connection = PinnedConnection("example.com", 80, [(socket.AF_INET, address)], time.monotonic() + 2, False)
            connection.connect()
            socket_factory.return_value.connect.assert_called_once_with(address)
            dns.assert_not_called()
        connection.close()

    def test_robots_denial_precedes_fetch_and_carries_sitemaps(self):
        transport = Transport(10)
        robots = Resource("https://example.com/robots.txt", 200, [],
                          b"User-agent: ZOVIKBot\nDisallow: /blocked\nSitemap: https://example.com/map.xml")
        with patch.object(transport, "_read", side_effect=[robots, Resource(PAGE, 200, [], b"public")]) as read:
            with self.assertRaisesRegex(FetchError, "robots denied"):
                transport.get("https://example.com/blocked", "page")
            self.assertEqual(read.call_count, 1)
            self.assertEqual(transport.get(PAGE, "page").sitemaps, ("https://example.com/map.xml",))

    def test_each_redirect_is_validated_before_fetch(self):
        for target in ("http://127.0.0.1/", "https://hidden.onion/", "http://example.com/open"):
            empty = Resource("https://example.com/robots.txt", 404, [], b"")
            redirect = Resource(PAGE, 302, [("Location", target)], b"")
            with patch.object(Transport, "_read", side_effect=[empty, redirect]) as read:
                with self.assertRaises(PolicyError):
                    Transport(10).get(PAGE, "page")
                self.assertEqual(read.call_count, 2)

    def test_redirect_requires_new_origin_robots_and_unavailable_robots_fail_closed(self):
        source_robots = Resource("https://example.com/robots.txt", 404, [], b"")
        redirect = Resource(PAGE, 302, [("Location", "https://example.org/hidden")], b"")
        target_robots = Resource("https://example.org/robots.txt", 503, [], b"")
        with patch.object(Transport, "_read", side_effect=[source_robots, redirect, target_robots]) as read:
            with self.assertRaisesRegex(FetchError, "robots policy unavailable"):
                Transport(10).get(PAGE, "page")
            self.assertEqual(read.call_args.args[0], "https://example.org/robots.txt")

    def test_enforces_budget_before_any_network_call(self):
        with patch("zovik_search.transport.pin") as resolve:
            with self.assertRaisesRegex(FetchError, "budget"):
                Transport(0).get(PAGE, "page")
            resolve.assert_not_called()


class ExtractionTest(unittest.TestCase):
    def test_plain_content_canonical_and_bounded_link_discovery(self):
        markup = b"""<title>A crawler tutorial</title><meta name="keywords" content="test, useful">
        <link rel="canonical" href="/canonical"><script>SECRET_SCRIPT_TEXT</script>
        <main>A real document has enough words to provide a useful result excerpt for a query.
        <a href="/another#p">Internal</a><a href="https://example.org/">External</a>
        <a href="http://127.0.0.1/">Blocked</a><a rel="nofollow" href="/skip">Skip</a></main>"""
        item, links, noindex = extract(HtmlResponse(PAGE, body=markup, encoding="utf8"))
        self.assertFalse(noindex)
        self.assertEqual(item.canonical_hint, "https://example.com/canonical")
        self.assertEqual(item.title, "A crawler tutorial")
        self.assertNotIn("SECRET_SCRIPT_TEXT", item.body)
        self.assertEqual(links, ["https://example.com/another", "https://example.org/"])

    def test_noindex_header_meta_and_authentication_form(self):
        for markup, headers in (
            (b"<p>content</p>", {"X-Robots-Tag": "ZOVIKBot: noindex"}),
            (b"<meta name='robots' content='none'><p>content</p>", {}),
            (b"<form><input type='password'></form>", {}),
        ):
            item, _, noindex = extract(HtmlResponse(PAGE, headers=headers, body=markup, encoding="utf8"))
            self.assertIsNone(item)
            self.assertTrue(noindex)

    def test_sitemap_structures_and_rejects_external_entities(self):
        data = b'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/ok</loc></url><url><loc>http://localhost/no</loc></url></urlset>'
        self.assertEqual(list(sitemap(data, PAGE)), [("https://example.com/ok", "page")])
        with self.assertRaises(DefusedXmlException):
            list(sitemap(b'<!DOCTYPE x [<!ENTITY secret SYSTEM "file:///a">]><urlset/>', PAGE))


class PersistenceTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "test.sqlite3"
        self.ui = Path(temporary.name) / "ui"
        initialize(self.path)
        self.index = SQLiteIndex(self.path)

    def test_ranking_pagination_persistence_and_empty_matches(self):
        self.index.publish(document("one", "Wal file tuning", "A document about detailed database checkpoint behavior."))
        self.index.publish(document("two", "Database guide", "The database uses a wal file after an update."))
        self.index.publish(document("three", "Other reference", "A different document about schema constraints."))
        opened_again = SQLiteIndex(self.path)
        first = opened_again.search("wal file", 1, 1)
        self.assertEqual(first["total"], 2)
        self.assertEqual(first["results"][0]["url"], "https://example.com/one")
        self.assertEqual(opened_again.search("wal file", 2, 1)["results"][0]["url"], "https://example.com/two")
        self.assertEqual(opened_again.search('other" OR *', 1, 10)["results"], [])
        self.assertEqual(opened_again.search("nowherematch123", 1, 10)["total"], 0)
        self.assertTrue(first["results"][0]["snippet"])

    def test_duplicate_canonical_promotion_and_index_replacement(self):
        content = "The same body content should be indexed only once, even with different titles."
        self.assertEqual(self.index.publish(document("alias", "Alias", content, "https://example.com/canonical")), "indexed")
        self.assertEqual(self.index.publish(document("canonical", "Preferred", content)), "indexed")
        self.assertEqual(self.index.publish(document("copy", "Copy", content)), "duplicate")
        hits = self.index.search("same body", 1, 10)["results"]
        self.assertEqual([hit["url"] for hit in hits], ["https://example.com/canonical"])
        self.index.publish(document("canonical", "Revised", "Brand-new text changes the full text index on this address."))
        self.assertEqual(self.index.search("same body", 1, 10)["total"], 0)
        self.index.remove("https://example.com/canonical")
        self.assertEqual(self.index.search("changes", 1, 10)["total"], 0)

    def test_job_schedule_respects_enabled_seeds_and_no_overlapping_crawls(self):
        seed_put(self.path, PAGE, True, 24)
        seed_put(self.path, "https://example.com/disabled", False, 24)
        job = enqueue(self.path)
        self.assertEqual(claim(self.path), (job, [PAGE]))
        self.assertIsNone(claim(self.path))
        with self.assertRaises(ValueError):
            enqueue(self.path)
        finish(self.path, job, "completed", {"indexed": 0})
        self.assertIsNone(claim(self.path))
        self.assertEqual(dashboard(self.path)["jobs"][0]["report"], {"indexed": 0})

    def test_rate_limit_cooldown_survives_worker_restart(self):
        first = Transport(10, database=self.path)
        first._defer_host("example.com", 60)
        next_worker = Transport(10, timeout=1, database=self.path)
        with patch("zovik_search.transport.pin") as resolve:
            with self.assertRaisesRegex(FetchError, "rate limit"):
                next_worker._read(PAGE, 5000, 1, time.monotonic() + 1, "page")
            resolve.assert_not_called()

    def test_public_search_and_token_gated_administration(self):
        token = "test-fixture-token-32-characters-long"
        self.index.publish(document("sqlite", "SQLite reference", "SQLite powers an embedded database and full text search."))
        app = create_app(self.path, self.ui, token, ["testserver"])
        with TestClient(app) as client:
            result = client.get("/api/search", params={"q": "SQLite"})
            self.assertEqual(result.json()["total"], 1)
            self.assertEqual(client.post("/api/search", json={"q": "SQLite"}).json(), result.json())
            self.assertEqual(result.headers["referrer-policy"], "no-referrer")
            self.assertEqual(result.headers["cache-control"], "no-store")
            self.assertEqual(client.get("/api/search?page=0").status_code, 422)
            self.assertEqual(client.get("/api/admin/status").status_code, 401)
            self.assertEqual(client.get("/api/search", headers={"Host": "evil.example"}).status_code, 400)
            headers = {"Authorization": "Bearer " + token}
            self.assertEqual(client.put("/api/admin/seeds", headers=headers, json={"url": "http://127.0.0.1/"}).status_code, 422)
            self.assertEqual(client.put("/api/admin/seeds", headers=headers, json={"url": PAGE}).status_code, 204)
            self.assertEqual(client.post("/api/admin/crawls", headers=headers).status_code, 202)
            report = client.get("/api/admin/status", headers=headers).json()
            self.assertEqual(report["documents"], 1)
            self.assertEqual(report["jobs"][0]["status"], "queued")


if __name__ == "__main__":
    unittest.main()

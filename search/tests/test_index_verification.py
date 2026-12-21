import sqlite3
import tempfile
import unittest
from pathlib import Path

from zovik_search.index import Document, SQLiteIndex, connection, initialize


class IndexVerificationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "index.sqlite3"
        initialize(self.path)
        self.index = SQLiteIndex(self.path)
        self.index.publish(Document("https://example.com/", "Guide to online shopping", "", "", "Online shopping for beginners"))
        self.index.publish(Document("https://example.org/", "Guide", "", "", "Shopping is available online"))

    def test_phrase_and_explicit_prefix(self):
        self.assertEqual(self.index.search("online shopping", 1, 10)["total"], 2)
        self.assertEqual(self.index.search('"ONLINE SHOPPING"', 1, 10)["total"], 1)
        self.assertEqual(self.index.search("shopp*", 1, 10)["total"], 2)

    def test_suggestion_recovers_indexed_match(self):
        result = self.index.search("exampel.com", 1, 10)
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["suggestion"], "example.com")
        self.assertNotIn("suggestion", self.index.search("unknownxqz", 1, 10))
        self.assertIn("Guide to online shopping", self.index.suggest("online shop"))

    def test_integrity_check_detects_missing_postings(self):
        self.assertEqual(self.index.verify(), {"documents": 2, "domains": 2})
        with connection(self.path) as db:
            db.execute("INSERT INTO fulltext(fulltext) VALUES('delete-all')")
        with self.assertRaises(sqlite3.DatabaseError):
            self.index.verify()


import hashlib
import re
import sqlite3
import unicodedata
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from typing import Protocol

from .urls import normalize

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT NOT NULL,
    keywords TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, canonical_hint TEXT NOT NULL,
    indexed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE VIRTUAL TABLE IF NOT EXISTS fulltext USING fts5(
    title, keywords, description, body, content='documents', content_rowid='id',
    tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS document_insert AFTER INSERT ON documents BEGIN
    INSERT INTO fulltext(rowid,title,keywords,description,body) VALUES(new.id,new.title,new.keywords,new.description,new.body);
END;
CREATE TRIGGER IF NOT EXISTS document_delete AFTER DELETE ON documents BEGIN
    INSERT INTO fulltext(fulltext,rowid,title,keywords,description,body)
        VALUES('delete',old.id,old.title,old.keywords,old.description,old.body);
END;
CREATE TRIGGER IF NOT EXISTS document_update AFTER UPDATE ON documents BEGIN
    INSERT INTO fulltext(fulltext,rowid,title,keywords,description,body)
        VALUES('delete',old.id,old.title,old.keywords,old.description,old.body);
    INSERT INTO fulltext(rowid,title,keywords,description,body) VALUES(new.id,new.title,new.keywords,new.description,new.body);
END;
CREATE TABLE IF NOT EXISTS seeds (
    url TEXT PRIMARY KEY, enabled INTEGER NOT NULL, interval_hours INTEGER NOT NULL, next_due REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS host_cooldowns (host TEXT PRIMARY KEY, until REAL NOT NULL);
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY, status TEXT NOT NULL, created REAL NOT NULL, started REAL,
    finished REAL, seeds TEXT NOT NULL, report TEXT NOT NULL DEFAULT '{}'
);
"""


def clean(text, limit):
    value = unicodedata.normalize("NFC", text)
    value = "".join(c if c.isspace() or unicodedata.category(c) not in ("Cc", "Cf") else " " for c in value)
    return " ".join(value.split())[:limit]


@dataclass(frozen=True)
class Document:
    url: str
    title: str
    description: str
    keywords: str
    body: str
    canonical_hint: str = ""


class SearchIndex(Protocol):
    def search(self, query: str, page: int, size: int) -> dict: ...
    def publish(self, document: Document) -> str: ...
    def remove(self, url: str) -> None: ...


@contextmanager
def connection(path):
    db = sqlite3.connect(path, timeout=8)
    db.row_factory = sqlite3.Row
    try:
        with db:
            yield db
    finally:
        db.close()


def initialize(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with connection(path) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA)


def query_expression(query):
    tokens = re.findall(r"[^\W_]+", unicodedata.normalize("NFC", query), re.UNICODE)[:16]
    return " AND ".join(f'"{token[:80]}"' for token in tokens)


class SQLiteIndex:
    def __init__(self, path):
        self.path = path

    def publish(self, document):
        item = Document(normalize(document.url), clean(document.title, 280), clean(document.description, 550),
                        clean(document.keywords, 400), clean(document.body, 140_000), document.canonical_hint)
        digest = hashlib.sha256(item.body.casefold().encode()).hexdigest()
        with connection(self.path) as db:
            db.execute("BEGIN IMMEDIATE")
            match = db.execute("SELECT url, canonical_hint FROM documents WHERE digest=?", (digest,)).fetchone()
            if match and match["url"] != item.url:
                if match["canonical_hint"] != item.url:
                    db.execute("DELETE FROM documents WHERE url=?", (item.url,))
                    return "duplicate"
                db.execute("DELETE FROM documents WHERE url=?", (match["url"],))
            db.execute("""
                INSERT INTO documents(url,title,description,keywords,body,canonical_hint,digest)
                VALUES (:url,:title,:description,:keywords,:body,:canonical_hint,:digest)
                ON CONFLICT(url) DO UPDATE SET title=excluded.title,description=excluded.description,
                    keywords=excluded.keywords,body=excluded.body,canonical_hint=excluded.canonical_hint,
                    digest=excluded.digest,indexed_at=CURRENT_TIMESTAMP
            """, {**asdict(item), "digest": digest})
        return "indexed"

    def remove(self, url):
        with connection(self.path) as db:
            db.execute("DELETE FROM documents WHERE url=?", (url,))

    def search(self, query, page, size):
        expression = query_expression(query)
        result = {"total": 0, "page": page, "size": size, "results": []}
        if not expression:
            return result
        with connection(self.path) as db:
            db.execute("BEGIN")
            result["total"] = db.execute("SELECT count(*) FROM fulltext WHERE fulltext MATCH ?", (expression,)).fetchone()[0]
            rows = db.execute("""
                SELECT d.title, d.url, d.description,
                    snippet(fulltext, 3, '', '', ' … ', 27) AS excerpt
                FROM fulltext JOIN documents d ON d.id=fulltext.rowid
                WHERE fulltext MATCH ?
                ORDER BY bm25(fulltext, 8.0, 4.0, 2.0, 1.0), d.url
                LIMIT ? OFFSET ?
            """, (expression, size, (page - 1) * size))
            result["results"] = [{"title": row["title"] or row["url"], "url": row["url"],
                                  "snippet": clean(row["excerpt"] or row["description"], 340)} for row in rows]
        return result

    def export(self):
        with connection(self.path) as db:
            for row in db.execute("SELECT url,title,description,keywords,body,canonical_hint FROM documents ORDER BY id"):
                yield dict(row)

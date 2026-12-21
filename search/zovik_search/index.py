
import hashlib
import re
import sqlite3
import unicodedata
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from difflib import get_close_matches
from typing import Protocol

from urllib.parse import urlsplit

from .resources import INDEX_STORAGE_LIMIT, limit, storage_bytes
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
CREATE TABLE IF NOT EXISTS document_attribution (url TEXT PRIMARY KEY, license TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS document_attribution_cleanup AFTER DELETE ON documents BEGIN
    DELETE FROM document_attribution WHERE url=old.url;
END;
CREATE TABLE IF NOT EXISTS crawl_budget (
    job INTEGER NOT NULL, host TEXT NOT NULL, requests INTEGER NOT NULL, PRIMARY KEY(job,host)
);
CREATE TABLE IF NOT EXISTS crawl_frontier (
    job INTEGER NOT NULL, url TEXT NOT NULL, purpose TEXT NOT NULL, depth INTEGER NOT NULL,
    priority INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, result TEXT NOT NULL DEFAULT '', PRIMARY KEY(job,url,purpose)
);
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
    license: str = ""
    credit: str = ""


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
        db.execute("BEGIN IMMEDIATE")
        columns = {row[1] for row in db.execute("PRAGMA table_info(documents)")}
        if "host" not in columns:
            db.execute("ALTER TABLE documents ADD COLUMN host TEXT NOT NULL DEFAULT ''")
            db.execute("ALTER TABLE documents ADD COLUMN brand TEXT NOT NULL DEFAULT ''")
            for row in db.execute("SELECT id,url FROM documents").fetchall():
                db.execute("UPDATE documents SET host=?,brand=? WHERE id=?", (*host_fields(row["url"]), row["id"]))
        db.execute("CREATE INDEX IF NOT EXISTS document_host ON documents(host)")
        db.execute("CREATE INDEX IF NOT EXISTS document_brand ON documents(brand)")
        if 'result' not in {row[1] for row in db.execute('PRAGMA table_info(crawl_frontier)')}:
            db.execute("ALTER TABLE crawl_frontier ADD COLUMN result TEXT NOT NULL DEFAULT ''")
        if "control" not in {row[1] for row in db.execute("PRAGMA table_info(jobs)")}:
            db.execute("ALTER TABLE jobs ADD COLUMN control TEXT NOT NULL DEFAULT 'run'")
        if "scoped" not in {row[1] for row in db.execute("PRAGMA table_info(jobs)")}:
            db.execute("ALTER TABLE jobs ADD COLUMN scoped INTEGER NOT NULL DEFAULT 0")
        if "credit" not in {row[1] for row in db.execute("PRAGMA table_info(document_attribution)")}:
            db.execute("ALTER TABLE document_attribution ADD COLUMN credit TEXT NOT NULL DEFAULT ''")


def query_expression(query):
    clauses = []
    remaining = 16
    normalized = unicodedata.normalize("NFC", query)
    for part in re.finditer(r'"([^"]*)"|([^"]+)', normalized):
        phrase = part.group(1) is not None
        tokens = re.findall(r"[^\W_]+\*?", part.group(1) if phrase else part.group(2))[:remaining]
        if phrase and tokens:
            words = " ".join(token.rstrip("*")[:80] for token in tokens)
            clauses.append(f'"{words}"')
        elif tokens:
            for token in tokens:
                word = token.rstrip("*")[:80]
                suffix = "*" if token.endswith("*") and len(word) >= 3 else ""
                clauses.append(f'"{word}"{suffix}')
        remaining -= len(tokens)
        if not remaining:
            break
    return " AND ".join(clauses)


def host_fields(address):
    host = (urlsplit(address).hostname or "").removeprefix("www.")
    parts = host.split(".")
    skip = 3 if len(parts) > 2 and len(parts[-1]) == 2 and parts[-2] in {"co", "com", "org", "net"} else 2
    return host, parts[-skip] if len(parts) >= skip else host


class SQLiteIndex:
    def __init__(self, path):
        self.path = path

    def verify(self):
        if not self.path.is_file():
            raise FileNotFoundError(self.path)
        with connection(self.path) as db:
            db.execute("BEGIN IMMEDIATE")
            checks = [row[0] for row in db.execute("PRAGMA integrity_check")]
            if checks != ["ok"]:
                raise sqlite3.DatabaseError("; ".join(checks))
            db.execute("INSERT INTO fulltext(fulltext, rank) VALUES('integrity-check', 1)")
            counts = db.execute("SELECT count(*) AS documents, count(DISTINCT host) AS domains FROM documents").fetchone()
            return dict(counts)

    def publish(self, document):
        return self.publish_batch([document])[0]

    def publish_batch(self, documents, *, additive=False):
        results = []
        with connection(self.path) as db:
            page_size = db.execute("PRAGMA page_size").fetchone()[0]
            cap = limit("ZOVIK_INDEX_STORAGE_MIB", 128, 1, 160) * 1048576
            db.execute(f"PRAGMA max_page_count={cap // page_size}")
            db.execute("PRAGMA journal_size_limit=4194304")
            db.execute("BEGIN IMMEDIATE")
            maximum = limit("ZOVIK_MAX_DOCUMENTS", 1_000, 1, 1_000)
            total = db.execute("SELECT count(*) FROM documents").fetchone()[0]
            full = (db.execute("PRAGMA page_count").fetchone()[0] * page_size > cap or
                    storage_bytes(self.path) >= INDEX_STORAGE_LIMIT - 8 * 1024 * 1024)
            for document in documents:
                if full:
                    results.append("storage_limit")
                    continue
                result, delta = self._publish(db, document, total < maximum, additive)
                total += delta
                results.append(result)
        return results

    @staticmethod
    def _publish(db, document, room, additive=False):
        item = Document(normalize(document.url), clean(document.title, 280), clean(document.description, 550),
                        clean(document.keywords, 400), clean(document.body, limit("ZOVIK_DOCUMENT_CHARS", 140_000, 1000, 140_000)),
                        document.canonical_hint)
        host, brand = host_fields(item.url)
        digest = hashlib.sha256(item.body.casefold().encode()).hexdigest()
        match = db.execute("SELECT url, canonical_hint FROM documents WHERE digest=?", (digest,)).fetchone()
        known = db.execute("SELECT 1 FROM documents WHERE url=?", (item.url,)).fetchone() is not None
        if additive and (known or match):
            return ("unchanged" if known else "duplicate"), 0
        replaced = False
        if match and match["url"] != item.url:
            if match["canonical_hint"] != item.url:
                db.execute("DELETE FROM documents WHERE url=?", (item.url,))
                return "duplicate", -int(known)
            db.execute("DELETE FROM documents WHERE url=?", (match["url"],))
            replaced = True
        if not known and not replaced and not room:
            return "document_limit", 0
        result = db.execute("""
            INSERT INTO documents(url,title,description,keywords,body,canonical_hint,digest,host,brand)
            VALUES (:url,:title,:description,:keywords,:body,:canonical_hint,:digest,:host,:brand)
            ON CONFLICT(url) DO UPDATE SET title=excluded.title,description=excluded.description,
                keywords=excluded.keywords,body=excluded.body,canonical_hint=excluded.canonical_hint,
                digest=excluded.digest,indexed_at=CURRENT_TIMESTAMP
            WHERE documents.digest<>excluded.digest OR documents.title<>excluded.title OR
                documents.description<>excluded.description OR documents.keywords<>excluded.keywords OR
                documents.canonical_hint<>excluded.canonical_hint
        """, {**asdict(item), "digest": digest, "host": host, "brand": brand})
        if document.license:
            db.execute("INSERT OR REPLACE INTO document_attribution(url,license,credit) VALUES (?,?,?)",
                       (item.url, document.license, clean(document.credit, 1000)))
        return ("indexed" if result.rowcount else "unchanged"), int(not known) - int(replaced)

    def checkpoint(self):
        with connection(self.path) as db:
            db.execute("PRAGMA wal_checkpoint(PASSIVE)")

    def remove(self, url):
        with connection(self.path) as db:
            db.execute("DELETE FROM documents WHERE url=?", (url,))

    def search(self, query, page, size, fallback=True):
        expression = query_expression(query)
        result = {"total": 0, "page": page, "size": size, "results": []}
        if not expression:
            return result
        key = query.strip().lower().removeprefix("www.").rstrip(".")
        exact = key if re.fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)*", key) else ""
        offset = (page - 1) * size
        with connection(self.path) as db:
            db.execute("BEGIN")
            total_exact = db.execute("SELECT count(*) FROM documents WHERE host=? OR brand=?", (exact, exact)).fetchone()[0]
            total_fts = db.execute("""
                SELECT count(*) FROM fulltext JOIN documents d ON d.id=fulltext.rowid
                WHERE fulltext MATCH ? AND d.host<>? AND d.brand<>?
            """, (expression, exact, exact)).fetchone()[0]
            result["total"] = total_exact + total_fts
            exact_rows = db.execute("""
                SELECT title,url,description,substr(body,1,340) AS excerpt FROM documents
                WHERE host=? OR brand=? ORDER BY (host=?) DESC, length(url),url LIMIT ? OFFSET ?
            """, (exact, exact, exact, size, offset)).fetchall() if offset < total_exact else []
            text_rows = db.execute("""
                SELECT d.title, d.url, d.description,
                    snippet(fulltext, 3, '', '', ' … ', 27) AS excerpt
                FROM fulltext JOIN documents d ON d.id=fulltext.rowid
                WHERE fulltext MATCH ? AND d.host<>? AND d.brand<>?
                ORDER BY bm25(fulltext, 8.0, 4.0, 2.0, 1.0), d.url
                LIMIT ? OFFSET ?
            """, (expression, exact, exact, size - len(exact_rows), max(0, offset - total_exact)))
            result["results"] = [{"title": row["title"] or row["url"], "url": row["url"],
                                  "snippet": clean(row["excerpt"] or row["description"], 340)}
                                 for row in [*exact_rows, *text_rows]]
            for item in result["results"]:
                row = db.execute("SELECT license,credit FROM document_attribution WHERE url=?", (item["url"],)).fetchone()
                if row:
                    item.update(dict(row))
            if not result["total"] and exact:
                if 4 <= len(exact) <= 64 and not exact.isdecimal():
                    column = "host" if "." in exact else "brand"
                    candidates = db.execute(
                        f"SELECT DISTINCT {column} FROM documents WHERE {column}<>'' ORDER BY {column} LIMIT 4096"
                    )
                    matches = get_close_matches(exact, (row[0] for row in candidates), n=1, cutoff=0.8)
                    if matches:
                        result["suggestion"] = matches[0]
                seeds = [row[0] for row in db.execute("SELECT url FROM seeds WHERE enabled")]
                for seed in seeds:
                    if exact not in host_fields(seed):
                        continue
                    latest = db.execute("""
                        SELECT result FROM crawl_frontier WHERE url=? AND purpose='page'
                        ORDER BY job DESC LIMIT 1
                    """, (seed,)).fetchone()
                    reason = latest[0] if latest else ""
                    if reason == "robots denied":
                        result["coverage"] = "prohibited"
                    elif reason.startswith(("network failure", "DNS resolution", "HTTP 4", "HTTP 5")):
                        result["coverage"] = "unreachable"
                    elif not reason or "budget" in reason or "rate limit" in reason:
                        result["coverage"] = "pending"
                    break
        if fallback and not result["total"] and exact:
            alternative = result.get("suggestion")
            for candidate in (alternative, exact + "*" if len(exact) >= 3 and "." not in exact else None):
                if candidate:
                    expanded = self.search(candidate, page, size, fallback=False)
                    if expanded["total"]:
                        return {**expanded, "suggestion": candidate.rstrip("*"), "expanded": True}
        return result

    def suggest(self, query):
        query = clean(query, 100).casefold().removeprefix("www.")
        if len(query) < 2:
            return []
        with connection(self.path) as db:
            rows = db.execute("""
                SELECT title, host, brand, keywords FROM documents ORDER BY host, title LIMIT 1000
            """).fetchall()
        matches = {}
        for row in rows:
            keywords = [entry.strip() for entry in row["keywords"].split(",") if 0 < len(entry.strip()) <= 70]
            for value in (row["title"], row["host"], row["brand"], *keywords):
                if not value or len(value) > 160:
                    continue
                key = value.casefold()
                if key.startswith(query):
                    matches[value] = 0
                elif f" {query}" in key:
                    matches[value] = 1
        ordered = sorted(matches, key=lambda value: (matches[value], len(value), value.casefold()))
        if not ordered and len(query) >= 4:
            ordered = get_close_matches(query, {value for row in rows for value in (row['title'], row['host'], row['brand']) if 0 < len(value) <= 100}, n=10, cutoff=0.8)
        return ordered[:10]

    def export(self):
        with connection(self.path) as db:
            for row in db.execute("""SELECT d.url,d.title,d.description,d.keywords,d.body,d.canonical_hint,a.license,a.credit
                FROM documents d LEFT JOIN document_attribution a ON a.url=d.url ORDER BY d.id"""):
                yield dict(row)

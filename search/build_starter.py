"""Build a clean starter, never distribute the operator database or crawl state."""
import argparse
import hashlib
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit

from zovik_search.index import Document, SQLiteIndex, initialize

CHECKPOINT = "846970a0c12ebaa3a17db0d7b72f54b52e7c595369a75b6758ac7bf765a705a4"
CC = {"CC BY 4.0", "MDN CC BY-SA 2.5", "OpenStreetMap Wiki CC BY-SA 2.0"}


def selected_documents(source):
    with source.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != CHECKPOINT:
            raise ValueError("This index has not been selected for the internal release")
    db = sqlite3.connect(source.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        for url, title, description, keywords, body, license_name, author in db.execute("""
            SELECT url,title,description,keywords,body,license,credit
            FROM documents LEFT JOIN document_attribution USING(url) ORDER BY id
        """):
            address = urlsplit(url)
            if address.scheme != "https" or address.query or address.fragment or address.username:
                raise ValueError("Unexpected directory address")
            sqlite_docs = address.hostname == "sqlite.org" and address.path.startswith(("/c3ref/", "/lang", "/fts5.", "/pragma.", "/json1.", "/datatype", "/windowfunctions."))
            if sqlite_docs:
                license_name = "SQLite documentation"
            permitted = (license_name in CC and (license_name != "CC BY 4.0" or author) or
                         sqlite_docs or
                         (license_name == "PostgreSQL License" and url.startswith("https://www.postgresql.org/docs/current/")) or
                         (license_name == "Python Software Foundation License" and url.startswith("https://docs.python.org/3/")))
            if permitted:
                yield Document(url, title, description, keywords, body, license=license_name, credit=author or "")
            else:
                host = address.hostname.removeprefix("www.")
                path = unquote(address.path).strip("/").replace("_", " ").replace("-", " ")
                label = path.split("/")[-1].removesuffix(".html") or host
                yield Document(url, label if label == host else f"{label} | {host}",
                               f"Directory link to {host}", host, f"{host} {path} {url}")
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=Path, required=True)
    source = parser.parse_args().checkpoint
    with TemporaryDirectory(dir=".runtime") as folder:
        path = Path(folder) / "starter.sqlite3"
        initialize(path)
        index = SQLiteIndex(path)
        documents = list(selected_documents(source))
        index.publish_batch(documents)
        counts = index.verify()
        if counts != {"documents": 1000, "domains": 30}:
            raise RuntimeError(counts)
        index.checkpoint()
        print(counts, "attributed texts", sum(bool(doc.license) for doc in documents))
        path.replace(".runtime/starter.sqlite3")

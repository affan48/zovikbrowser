
"""Opt-in range importer for selected Common Crawl WARC records."""

import argparse
import gzip
import http.client
import io
import json
import os
import shutil
import re
import socket
import time
from threading import Timer
from urllib.parse import urlencode, urlsplit

from scrapy.http import HtmlResponse

from .config import DATABASE, BOT, USER_AGENT
from .extract import extract
from .index import SQLiteIndex, connection, initialize
from .resources import under_pressure, working_set_mib
from .transport import FetchError, PinnedConnection, Transport, remaining
from .urls import normalize, pin

INDEX = "index.commoncrawl.org"
DATA = "data.commoncrawl.org"
ARCHIVE = re.compile(r"CC-MAIN-\d{4}-\d{2}")
WARC_PATH = re.compile(r"crawl-data/(CC-MAIN-\d{4}-\d{2})/segments/[\d.]+/warc/[a-zA-Z0-9_.-]+\.warc\.gz")
MAX_COMPRESSED = 2 * 1024 * 1024
MAX_EXPANDED = 3 * 1024 * 1024


def bounded_read(stream, maximum, stage="import response"):
    data = stream.read(maximum + 1)
    if len(data) > maximum:
        raise ValueError(f"{stage} exceeds its byte limit")
    return data


def request(host, path, maximum, byte_range=None, lines=None):
    if host not in {INDEX, DATA} or not path.startswith("/") or path.startswith("//"):
        raise ValueError("unsupported archive endpoint")
    deadline = time.monotonic() + 10
    conn = PinnedConnection(host, 443, pin(host, 443), deadline, True)
    timer = response = None
    try:
        conn.connect()
        sock = conn.sock
        def interrupt():
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        timer = Timer(remaining(deadline), interrupt)
        timer.daemon = True
        timer.start()
        headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "identity", "Connection": "close"}
        if byte_range:
            lo, hi = byte_range
            headers["Range"] = f"bytes={lo}-{hi}"
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        if response.status != (206 if byte_range else 200):
            raise ValueError(f"archive server returned unusable HTTP {response.status}")
        if byte_range:
            match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.getheader("Content-Range", ""))
            if not match or (int(match[1]), int(match[2])) != byte_range or int(match[3]) <= hi:
                raise ValueError("archive Content-Range does not match requested member")
        if response.getheader("Content-Encoding", "identity").lower() != "identity":
            raise ValueError("unsupported transport content encoding")
        if lines is None:
            result = bounded_read(response, maximum)
        else:
            content = bytearray()
            for _ in range(lines):
                line = response.readline(maximum + 1 - len(content))
                if not line:
                    break
                content.extend(line)
                if len(content) > maximum:
                    raise ValueError("archive index response exceeds its byte limit")
            result = bytes(content)
        remaining(deadline)
        if byte_range and len(result) != hi - lo + 1:
            raise ValueError("incomplete archive range")
        return result
    finally:
        if timer:
            timer.cancel()
        if response:
            response.close()
        conn.close()


def catalog_request(path, maximum, lines=None):
    # Retry metadata only, once. A rejected archive range or document is never retried here.
    for attempt in range(2):
        try:
            return request(INDEX, path, maximum, lines=lines)
        except (TimeoutError, ConnectionError, http.client.RemoteDisconnected):
            if attempt:
                raise
            time.sleep(0.5)


def archives():
    values = json.loads(catalog_request("/collinfo.json", 1024 * 1024))
    return sorted({entry["id"] for entry in values if isinstance(entry, dict) and ARCHIVE.fullmatch(entry.get("id", ""))}, reverse=True)


def domain_match(url, domain):
    host = urlsplit(url).hostname or ""
    return host == domain or host.endswith("." + domain)


def members(archive, domain, maximum, address=None, article_prefix=False):
    if not ARCHIVE.fullmatch(archive):
        raise ValueError("invalid archive ID")
    target = address or (f"https://{domain}/wiki/" if article_prefix else domain)
    match_type = "exact" if address else "prefix" if article_prefix else "domain"
    parameters = urlencode({"url": target, "matchType": match_type, "output": "json", "limit": maximum,
                            "filter": "status:200", "collapse": "urlkey"})
    data = catalog_request(f"/{archive}-index?" + parameters, 256 * 1024, lines=maximum)
    for line in data.splitlines()[:maximum]:
        yield json.loads(line)


def record_bytes(row, archive):
    path = row.get("filename", "")
    matched = WARC_PATH.fullmatch(path)
    if not matched or matched[1] != archive:
        raise ValueError("unexpected WARC path")
    start, length = int(row["offset"]), int(row["length"])
    if not 0 <= start <= 2**43 or not 1 <= length <= MAX_COMPRESSED:
        raise ValueError("invalid archive byte range")
    return request(DATA, "/" + path, length, (start, start + length - 1))


def parse_record(compressed, address, domain, license_name=None):
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
        expanded = bounded_read(stream, MAX_EXPANDED, "expanded WARC member")
    stream = io.BytesIO(expanded)
    if stream.readline(32).strip() not in {b"WARC/1.0", b"WARC/1.1"}:
        raise ValueError("invalid WARC record")
    warc = http.client.parse_headers(stream)
    target = normalize(warc.get("WARC-Target-URI", "").strip("<>"))
    if target != address or not domain_match(target, domain) or warc.get("WARC-Type") != "response":
        raise ValueError("archive target did not match the selected public URL")
    size = int(warc.get("Content-Length", "0"))
    if not 0 < size <= MAX_EXPANDED:
        raise ValueError("invalid WARC record length")
    http_bytes = stream.read(size)
    if len(http_bytes) != size:
        raise ValueError("truncated WARC response")
    payload = io.BytesIO(http_bytes)
    status = payload.readline(8192).split()
    if len(status) < 2 or status[1] != b"200":
        return None
    headers = http.client.parse_headers(payload)
    mime = headers.get("Content-Type", "").lower()
    if not mime.startswith(("text/html", "application/xhtml+xml")):
        return None
    if headers.get("Transfer-Encoding"):
        return None
    encoding = headers.get("Content-Encoding", "identity").lower()
    if encoding == "gzip":
        with gzip.GzipFile(fileobj=payload) as decoded:
            body = bounded_read(decoded, 1_500_000, "decoded archived HTML")
    elif encoding == "identity":
        body = bounded_read(payload, 1_500_000, "archived HTML")
    else:
        return None
    html = HtmlResponse(address, headers=list(headers.items()), body=body)
    if license_name == "CC BY-SA 4.0":
        path = urlsplit(address).path
        if not path.startswith("/wiki/") or ":" in path or "%3a" in path.lower():
            return None
        if not html.css('a[href*="creativecommons.org/licenses/by-sa/4.0"]'):
            return None
    document, _, _ = extract(html)
    return document


def tables(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS archive_progress (
            name TEXT NOT NULL, member TEXT NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY(name,member)
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS archive_control (
            name TEXT PRIMARY KEY, action TEXT NOT NULL, held_until REAL NOT NULL DEFAULT 0
        )
    """)


def command(args):
    if os.environ.get("ZOVIK_ENABLE_CC_IMPORT") != "1":
        raise ValueError("Common Crawl is disabled. Set ZOVIK_ENABLE_CC_IMPORT=1 for an explicit import.")
    if args.action == "discover":
        print(json.dumps(archives(), indent=2))
        return
    if not args.archive or not args.domain or not ARCHIVE.fullmatch(args.archive):
        raise ValueError("an archive ID and public domain are required")
    domain = urlsplit(normalize("https://" + args.domain + "/")).hostname
    if domain != args.domain.lower().rstrip("."):
        raise ValueError("enter a hostname only")
    selected = normalize(args.url) if args.url else None
    if selected and not domain_match(selected, domain):
        raise ValueError('selected URL is outside the allowed domain')
    topic = args.topic.strip().casefold()
    name = f"{args.archive}/{domain}/{topic}/{selected or ''}"
    initialize(DATABASE)
    with connection(DATABASE) as db:
        tables(db)
        db.execute("BEGIN IMMEDIATE")
        db.execute("INSERT OR IGNORE INTO archive_control(name,action) VALUES (?, 'run')", (name,))
        if args.action != "import":
            db.execute("UPDATE archive_control SET action=? WHERE name=?",
                       ({"pause":"pause", "resume":"run", "cancel":"cancel"}[args.action], name))
            return
        state = db.execute("SELECT action, held_until FROM archive_control WHERE name=?", (name,)).fetchone()
        if state["action"] != "run" or state["held_until"] > time.time():
            raise ValueError("import is paused, cancelled or already running")
        db.execute("UPDATE archive_control SET held_until=? WHERE name=?", (time.time() + 600, name))
        done = {record[0] for record in db.execute("SELECT member FROM archive_progress WHERE name=?", (name,))}
    index = SQLiteIndex(DATABASE)
    transport = Transport(args.records + 5, database=DATABASE)
    batch = []
    added = {}
    downloaded = 0
    started = time.monotonic()
    def flush():
        if not batch:
            return
        for (fingerprint, _), result in zip(batch, index.publish_batch(item for _, item in batch)):
            added[fingerprint] = result
        with connection(DATABASE) as db:
            if args.license:
                db.executemany("INSERT OR IGNORE INTO document_attribution(url,license) VALUES (?,?)",
                               [(item.url, args.license) for fingerprint, item in batch if added[fingerprint] in {"indexed", "unchanged"}])
            db.executemany("INSERT OR IGNORE INTO archive_progress VALUES (?,?,?)",
                           [(name, member, result) for member, result in added.items()])
        batch.clear()

    state = "completed"
    failure = None
    try:
        for row in members(args.archive, domain, args.records, selected, args.license == 'CC BY-SA 4.0'):
            with connection(DATABASE) as db:
                mode = db.execute("SELECT action FROM archive_control WHERE name=?", (name,)).fetchone()[0]
            working_set, _ = working_set_mib()
            if (mode != "run" or under_pressure() or (working_set or 0) >= 250 or
                    shutil.disk_usage(DATABASE.parent).free < 200_000_000):
                state = mode if mode != "run" else "resource pressure"
                break
            fingerprint = f"{row.get('filename')}:{row.get('offset')}"
            if fingerprint in done or fingerprint in added:
                continue
            try:
                address = normalize(row["url"])
                if not domain_match(address, domain):
                    raise ValueError("outside selected domain")
                robots, _ = transport._robots(address, time.monotonic() + transport.timeout)
                if not robots.can_fetch(address, BOT) or not robots.can_fetch(address, "CCBot"):
                    added[fingerprint] = "robots"
                    continue
                length = int(row["length"])
                if downloaded + length > 32 * 1024 * 1024:
                    state = "download budget"
                    break
                payload = record_bytes(row, args.archive)
                downloaded += len(payload)
                item = parse_record(payload, address, domain, args.license)
                if item is None or topic and topic not in (item.title + " " + item.body).casefold():
                    added[fingerprint] = "noindex, unsupported or off-topic"
                    continue
                batch.append((fingerprint, item))
                if len(batch) >= 3:
                    flush()
            except (OSError, KeyError, ValueError, http.client.HTTPException, FetchError) as error:
                added[fingerprint] = str(error)[:180] if isinstance(error, (ValueError, FetchError)) else type(error).__name__
        flush()
    except (OSError, ValueError, http.client.HTTPException, FetchError) as error:
        state = "failed"
        failure = str(error)
    finally:
        with connection(DATABASE) as db:
            db.executemany("INSERT OR IGNORE INTO archive_progress VALUES (?,?,?)",
                           [(name, member, result) for member, result in added.items()])
            db.execute("UPDATE archive_control SET held_until=0 WHERE name=?", (name,))
    _, peak = working_set_mib()
    print(json.dumps({"state": state, "error": failure, "peak_mib": peak, "archive": args.archive, "domain": domain, "processed": len(added),
                      "indexed": sum(result == "indexed" for result in added.values()),
                      "downloaded_bytes": downloaded, "seconds": round(time.monotonic() - started, 3),
                      "skipped": sum(result != "indexed" for result in added.values()),
                      "outcomes": dict((result, list(added.values()).count(result)) for result in set(added.values()))}))
    if failure is not None:
        raise SystemExit(1)


def main():
    options = argparse.ArgumentParser(prog="zovik-commoncrawl")
    options.add_argument("action", choices=["discover", "import", "pause", "resume", "cancel"])
    options.add_argument("--archive")
    options.add_argument("--domain")
    options.add_argument("--topic", default="")
    options.add_argument("--url")
    options.add_argument("--records", type=int, choices=range(1, 25), default=3)
    options.add_argument("--license", choices=["CC BY-SA 4.0"])
    options.add_argument("--confirm-rights", action="store_true")
    args = options.parse_args()
    if args.action == "import" and not args.confirm_rights:
        options.error("confirm rights and indexing policy for the selected content using --confirm-rights")
    try:
        command(args)
    except (OSError, ValueError, http.client.HTTPException) as error:
        options.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()

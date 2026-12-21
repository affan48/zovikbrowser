
import json
import time

from .index import connection
from .resources import storage_bytes
from .urls import normalize

MAX_SEEDS = 40
LEASE_SECONDS = 3900
MAX_SUBMISSION = 200
RETRYABLE = ("network failure:", "DNS resolution failed", "host queue deadline", "robots queue deadline",
             "host rate limit", "HTTP 429", "HTTP 5", "incomplete response", "request budget exhausted", "host request budget exhausted")
NON_FAILURE_RESULTS = ("", "processed", "indexed", "duplicate", "unchanged", "document_limit", "storage_limit", "excluded", "index limit reached")


def retryable(reason):
    return reason.startswith(RETRYABLE) and "SSL" not in reason


def seed_put(path, url, enabled, interval):
    url = normalize(url)
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        exists = db.execute("SELECT 1 FROM seeds WHERE url=?", (url,)).fetchone()
        if not exists and db.execute("SELECT count(*) FROM seeds").fetchone()[0] >= MAX_SEEDS:
            raise ValueError("seed limit reached")
        db.execute("""
            INSERT INTO seeds(url,enabled,interval_hours) VALUES (?,?,?)
            ON CONFLICT(url) DO UPDATE SET enabled=excluded.enabled, interval_hours=excluded.interval_hours,
                next_due=CASE WHEN seeds.enabled=0 AND excluded.enabled=1 THEN 0 ELSE seeds.next_due END
        """, (url, enabled, interval))


def seed_delete(path, url):
    with connection(path) as db:
        db.execute("DELETE FROM seeds WHERE url=?", (normalize(url),))


def enqueue(path, only=()):
    requested = {normalize(url) for url in only}
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('queued','running','paused')").fetchone():
            raise ValueError("a crawl is already queued or running")
        seeds = [row[0] for row in db.execute("SELECT url FROM seeds WHERE enabled ORDER BY url")]
        if requested:
            if not requested.issubset(seeds):
                raise ValueError('requested seeds must be enabled')
            seeds = [seed for seed in seeds if seed in requested]
        if not seeds:
            raise ValueError("enable at least one seed")
        return db.execute("INSERT INTO jobs(status,created,seeds) VALUES ('queued',?,?)",
                          (time.time(), json.dumps(seeds))).lastrowid


def _submit(db, rows):
    if not rows:
        raise ValueError("No eligible URLs to queue.")
    if db.execute("SELECT count(*) FROM jobs WHERE status IN ('queued','running','paused')").fetchone()[0] >= 12:
        raise ValueError("The crawl queue is full.")
    job = db.execute("INSERT INTO jobs(status,created,seeds,scoped) VALUES ('queued',?,?,1)",
                     (time.time(), json.dumps(list(dict.fromkeys(row[0] for row in rows))))).lastrowid
    db.executemany("INSERT INTO crawl_frontier(job,url,purpose,depth,priority) VALUES (?,?,?,?,?)",
                   [(job, *row) for row in rows])
    return job


def submit(path, urls, *, sitemap=False, discover=False):
    if not 1 <= len(urls) <= MAX_SUBMISSION:
        raise ValueError(f"Submit between 1 and {MAX_SUBMISSION} URLs.")
    urls = tuple(dict.fromkeys(normalize(url.strip()) for url in urls))
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        return _submit(db, [(url, "sitemap" if sitemap else "page", 0 if sitemap or discover else 2, 100) for url in urls])


def retry(path, job):
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        prior = db.execute("SELECT status FROM jobs WHERE id=?", (job,)).fetchone()
        if not prior or prior[0] not in {"completed", "failed", "cancelled"}:
            raise ValueError("Retry URLs after the crawl has stopped.")
        rows = db.execute("SELECT url,purpose,depth,priority,result,done FROM crawl_frontier WHERE job=? ORDER BY priority DESC,url", (job,))
        return _submit(db, [tuple(row)[:4] for row in rows
                            if retryable(row["result"]) or (not row["done"] and prior[0] in {"failed", "cancelled"})][:MAX_SUBMISSION])


def claim(path, schedule=True):
    now = time.time()
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""
            UPDATE jobs SET status=CASE control WHEN 'cancel' THEN 'cancelled' WHEN 'pause' THEN 'paused' ELSE 'queued' END
            WHERE status='running' AND started<?
        """, (now - LEASE_SECONDS,))
        if db.execute("SELECT 1 FROM jobs WHERE status='running'").fetchone():
            return None
        row = db.execute("SELECT id,seeds,scoped FROM jobs WHERE status='queued' AND control='run' ORDER BY id LIMIT 1").fetchone()
        if row and row["scoped"]:
            db.execute("UPDATE jobs SET status='running',started=? WHERE id=?", (now, row["id"]))
            return row["id"], []
        if row:
            candidates = json.loads(row["seeds"])
        elif schedule and not db.execute("SELECT 1 FROM jobs WHERE status='paused'").fetchone():
            candidates = [record[0] for record in db.execute(
                "SELECT url FROM seeds WHERE enabled AND next_due<=? ORDER BY next_due,url", (now,))]
        else:
            return None
        enabled = {record[0] for record in db.execute("SELECT url FROM seeds WHERE enabled")}
        seeds = [seed for seed in candidates if seed in enabled]
        if not seeds:
            if row:
                db.execute("UPDATE jobs SET status='failed',finished=?,report=? WHERE id=?",
                           (now, json.dumps({"error": "no enabled seeds"}), row["id"]))
            return None
        if row:
            job = row["id"]
            db.execute("UPDATE jobs SET status='running',started=?,seeds=? WHERE id=?", (now, json.dumps(seeds), job))
        else:
            job = db.execute("INSERT INTO jobs(status,created,started,seeds) VALUES ('running',?,?,?)",
                             (now, now, json.dumps(seeds))).lastrowid
        db.executemany("UPDATE seeds SET next_due=? + interval_hours * 3600 WHERE url=?", [(now, seed) for seed in seeds])
        return job, seeds


def finish(path, job, status, report):
    with connection(path) as db:
        db.execute("UPDATE jobs SET status=?,finished=?,report=? WHERE id=? AND status='running'",
                   (status, time.time(), json.dumps(report), job))


def control(path, job):
    if not job:
        return "run"
    with connection(path) as db:
        row = db.execute("SELECT control FROM jobs WHERE id=?", (job,)).fetchone()
        return row[0] if row else "cancel"


def change_control(path, job, action):
    if action not in {"pause", "run", "cancel"}:
        raise ValueError("Unknown crawl action")
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT status FROM jobs WHERE id=?", (job,)).fetchone()
        if not row or row[0] not in {"queued", "running", "paused"}:
            raise ValueError("Crawl is not active")
        status = row[0]
        if status != "running":
            status = {"pause": "paused", "cancel": "cancelled", "run": "queued"}[action]
        db.execute("UPDATE jobs SET status=?,control=? WHERE id=?", (status, action, job))


def dashboard(path):
    with connection(path) as db:
        jobs = [{**dict(row), "report": json.loads(row["report"])} for row in db.execute(
            "SELECT id,status,created,started,finished,report,control FROM jobs ORDER BY id DESC LIMIT 20")]
        for job in jobs:
            marks = dict(db.execute("SELECT result,count(*) FROM crawl_frontier WHERE job=? GROUP BY result", (job["id"],)))
            job["progress"] = {"urls": sum(marks.values()), "processed": sum(marks.values()) - marks.get("", 0),
                               "indexed": marks.get("indexed", 0), "requests": db.execute(
                                   "SELECT coalesce(sum(requests),0) FROM crawl_budget WHERE job=?", (job["id"],)).fetchone()[0]}
            job["failure_count"] = sum(count for reason, count in marks.items() if reason not in NON_FAILURE_RESULTS)
            placeholders = ",".join("?" for _ in NON_FAILURE_RESULTS)
            job["failed_urls"] = [dict(row) for row in db.execute(f"""SELECT url,result FROM crawl_frontier WHERE job=? AND done=1
                AND result NOT IN ({placeholders}) ORDER BY priority DESC,url LIMIT 25""", (job["id"], *NON_FAILURE_RESULTS))]
            job["retryable"] = any(retryable(reason) for reason in marks) or (
                job["status"] in {"failed", "cancelled"} and "" in marks)
            elapsed = max(1, (job["finished"] or time.time()) - job["started"]) if job["started"] else None
            job["pages_per_minute"] = round(job["progress"]["indexed"] * 60 / elapsed, 1) if elapsed else 0
        return {
            "documents": db.execute("SELECT count(*) FROM documents").fetchone()[0],
            "domains": db.execute("SELECT count(DISTINCT host) FROM documents").fetchone()[0],
            "storage_bytes": storage_bytes(path),
            "recent_pages": [dict(row) for row in db.execute(
                "SELECT title,url,indexed_at FROM documents ORDER BY indexed_at DESC,id DESC LIMIT 10")],
            "host_counts": [dict(row) for row in db.execute(
                "SELECT host,count(*) AS pages FROM documents GROUP BY host ORDER BY pages DESC,host LIMIT 12")],
            "seeds": [dict(row) for row in db.execute("SELECT * FROM seeds ORDER BY url")],
            "jobs": jobs,
        }

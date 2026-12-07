
import json
import time

from .index import connection
from .urls import normalize

MAX_SEEDS = 40
LEASE_SECONDS = 1800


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


def enqueue(path):
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('queued','running')").fetchone():
            raise ValueError("a crawl is already queued or running")
        seeds = [row[0] for row in db.execute("SELECT url FROM seeds WHERE enabled ORDER BY url")]
        if not seeds:
            raise ValueError("enable at least one seed")
        return db.execute("INSERT INTO jobs(status,created,seeds) VALUES ('queued',?,?)",
                          (time.time(), json.dumps(seeds))).lastrowid


def claim(path, schedule=True):
    now = time.time()
    with connection(path) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("UPDATE jobs SET status='failed',finished=?,report=? WHERE status='running' AND started<?",
                   (now, json.dumps({"error": "worker lease expired"}), now - LEASE_SECONDS))
        if db.execute("SELECT 1 FROM jobs WHERE status='running'").fetchone():
            return None
        row = db.execute("SELECT id,seeds FROM jobs WHERE status='queued' ORDER BY id LIMIT 1").fetchone()
        if row:
            candidates = json.loads(row["seeds"])
        elif schedule:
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


def dashboard(path):
    with connection(path) as db:
        return {
            "documents": db.execute("SELECT count(*) FROM documents").fetchone()[0],
            "seeds": [dict(row) for row in db.execute("SELECT * FROM seeds ORDER BY url")],
            "jobs": [{**dict(row), "report": json.loads(row["report"])} for row in db.execute(
                "SELECT id,status,created,started,finished,report FROM jobs ORDER BY id DESC LIMIT 20")],
        }

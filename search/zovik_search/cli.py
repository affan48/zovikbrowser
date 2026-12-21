
import argparse
import json
import subprocess
import sys
import time

from .config import DATABASE, DEFAULT_SEEDS, COVERAGE_SEEDS, SEED_GROUPS
from .index import SQLiteIndex, initialize
from .jobs import MAX_SUBMISSION, claim, dashboard, enqueue, finish, retry, seed_put, submit


def worker(once, budget, frontier, schedule=False):
    while True:
        job = claim(DATABASE, schedule=schedule and not once)
        if job:
            job_id, seeds = job
            try:
                completed = subprocess.run(
                    [sys.executable, "-m", "zovik_search.cli", "_crawl", "--budget", str(budget), "--frontier", str(frontier), "--job", str(job_id)],
                    input=json.dumps(seeds), text=True, encoding="utf-8", capture_output=True, check=True, timeout=3600,
                )
                report = json.loads(completed.stdout)
                status = {"finished": "completed", "paused": "paused", "cancelled": "cancelled"}.get(report["finish_reason"], "failed")
                if status == "failed" and completed.stderr:
                    print(completed.stderr[-12_000:], file=sys.stderr)
            except (subprocess.SubprocessError, ValueError) as error:
                report = {"error": type(error).__name__}
                if isinstance(error, subprocess.CalledProcessError):
                    print(error.stderr, file=sys.stderr)
                status = "failed"
            finish(DATABASE, job_id, status, report)
            print(json.dumps({"job": job_id, "status": status, **report}), flush=True)
            if once:
                return int(status != "completed")
        elif once:
            print("No queued crawl.")
            return 1
        time.sleep(3)


def main():
    parser = argparse.ArgumentParser(prog="zovik-search")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("seed-demo", help="Add the bounded demonstration seed set.")
    sub.add_parser("seed-coverage", help="Add the Phase 3A coverage seeds.")
    group = sub.add_parser("seed-group", help="Enable a curated group without starting a crawl.")
    group.add_argument("group", choices=SEED_GROUPS)
    group.add_argument("--interval-hours", type=int, choices=range(1, 721), metavar="1..720", default=168)
    add = sub.add_parser("seed")
    add.add_argument("url")
    queue = sub.add_parser("queue")
    queue.add_argument("--seed", action="append", default=[])
    submission = sub.add_parser("submit", help="Queue public pages or XML sitemaps you have permission to index.")
    submission.add_argument("urls", nargs="*")
    submission.add_argument("--file", type=argparse.FileType("r", encoding="utf-8-sig"))
    submission.add_argument("--sitemap", action="store_true")
    submission.add_argument("--discover", action="store_true")
    retry_job = sub.add_parser("retry", help="Queue transient failures from a finished crawl.")
    retry_job.add_argument("job", type=int)
    sub.add_parser("stats")
    sub.add_parser("verify-index", help="Check the persisted SQLite database and FTS5 synchronization.")
    sub.add_parser("export", help="Stream indexed documents as JSONL for reindexing.")
    sub.add_parser("serve")
    sub.add_parser("serve-managed", help=argparse.SUPPRESS)
    for name in ("worker", "_crawl"):
        command = sub.add_parser(name)
        command.add_argument("--budget", type=int, default=48, choices=range(6, 2001), metavar="6..2000")
        command.add_argument("--frontier", type=int, default=64, choices=range(6, 4001), metavar="6..4000")
        if name == "worker":
            mode = command.add_mutually_exclusive_group()
            mode.add_argument("--once", action="store_true")
            mode.add_argument("--schedule", action="store_true", help="Opt in to scheduled seed recrawls.")
        else:
            command.add_argument("--job", type=int)
    options = parser.parse_args()

    if options.command == "verify-index":
        print(json.dumps(SQLiteIndex(DATABASE).verify()))
        return 0

    initialize(DATABASE)
    match options.command:
        case "seed-demo" | "seed-coverage":
            for url in (DEFAULT_SEEDS if options.command == 'seed-demo' else COVERAGE_SEEDS):
                seed_put(DATABASE, url, True, 168)
        case "seed-group":
            for url in SEED_GROUPS[options.group]:
                seed_put(DATABASE, url, True, options.interval_hours)
        case "seed":
            seed_put(DATABASE, options.url, True, 168)
        case "queue":
            print(enqueue(DATABASE, options.seed))
        case "submit":
            urls = options.urls
            if options.file:
                limit = MAX_SUBMISSION * 2050
                with options.file as submission_file:
                    body = submission_file.read(limit + 1)
                if len(body) > limit:
                    parser.error("The URL list exceeds the submission size limit.")
                urls = urls + [line for line in body.splitlines() if line.strip()]
            print(submit(DATABASE, urls, sitemap=options.sitemap, discover=options.discover))
        case "retry":
            print(retry(DATABASE, options.job))
        case "stats":
            print(json.dumps(dashboard(DATABASE), indent=2))
        case "export":
            for document in SQLiteIndex(DATABASE).export():
                print(json.dumps(document))
        case "serve" | "serve-managed":
            from .server import serve
            return serve(options.command == "serve-managed")
        case "worker":
            return worker(options.once, options.budget, options.frontier, options.schedule)
        case "_crawl":
            from .crawler import crawl
            print(json.dumps(crawl(json.load(sys.stdin), DATABASE, options.budget, options.frontier, options.job)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

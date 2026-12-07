
import argparse
import json
import subprocess
import sys
import time

from .config import DATABASE, DEFAULT_SEEDS
from .index import SQLiteIndex, initialize
from .jobs import claim, dashboard, enqueue, finish, seed_put


def worker(once, budget, frontier):
    while True:
        job = claim(DATABASE, schedule=not once)
        if job:
            job_id, seeds = job
            try:
                completed = subprocess.run(
                    [sys.executable, "-m", "zovik_search.cli", "_crawl", "--budget", str(budget), "--frontier", str(frontier)],
                    input=json.dumps(seeds), text=True, encoding="utf-8", capture_output=True, check=True, timeout=1000,
                )
                report = json.loads(completed.stdout)
                status = "completed" if report["finish_reason"] == "finished" else "failed"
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
    add = sub.add_parser("seed")
    add.add_argument("url")
    sub.add_parser("queue")
    sub.add_parser("stats")
    sub.add_parser("export", help="Stream indexed documents as JSONL for reindexing.")
    sub.add_parser("serve")
    for name in ("worker", "_crawl"):
        command = sub.add_parser(name)
        command.add_argument("--budget", type=int, default=48, choices=range(6, 101), metavar="6..100")
        command.add_argument("--frontier", type=int, default=64, choices=range(6, 161), metavar="6..160")
        if name == "worker":
            command.add_argument("--once", action="store_true")
    options = parser.parse_args()

    initialize(DATABASE)
    match options.command:
        case "seed-demo":
            for url in DEFAULT_SEEDS:
                seed_put(DATABASE, url, True, 168)
        case "seed":
            seed_put(DATABASE, options.url, True, 168)
        case "queue":
            print(enqueue(DATABASE))
        case "stats":
            print(json.dumps(dashboard(DATABASE), indent=2))
        case "export":
            for document in SQLiteIndex(DATABASE).export():
                print(json.dumps(document))
        case "serve":
            import uvicorn
            uvicorn.run("zovik_search.api:app", host="127.0.0.1", port=8742, access_log=False, proxy_headers=False)
        case "worker":
            return worker(options.once, options.budget, options.frontier)
        case "_crawl":
            from .crawler import crawl
            print(json.dumps(crawl(json.load(sys.stdin), DATABASE, options.budget, options.frontier)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

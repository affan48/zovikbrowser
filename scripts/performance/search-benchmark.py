
"""Benchmark Search over loopback and optionally exercise the managed process lifecycle."""

import argparse
import json
import statistics
import socket
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import Request, urlopen

parser = argparse.ArgumentParser()
parser.add_argument("--managed", action="store_true")
options = parser.parse_args()
endpoint = "http://127.0.0.1:8742"
process = None

def health():
    with urlopen(endpoint + "/api/health", timeout=1) as response:
        return json.load(response)["service"] == "zovik-search"

try:
    if options.managed:
        try:
            live_socket = socket.create_connection(("127.0.0.1", 8742), timeout=.5)
        except OSError:
            pass
        else:
            live_socket.close()
            raise RuntimeError("the managed lifecycle test requires a free port")
        launch = [sys.executable, "-m", "zovik_search.cli", "serve-managed"]
        process = subprocess.Popen(launch, stdin=subprocess.PIPE)
        for _ in range(40):
            if process.poll() is not None:
                raise RuntimeError("service exited before readiness")
            try:
                if health():
                    break
            except URLError:
                time.sleep(.15)
        else:
            raise RuntimeError("service readiness timed out")
        duplicate = subprocess.run(launch, stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
        assert duplicate.returncode == 1 and b"Another listener" in duplicate.stderr and health()
    times = []
    for _ in range(30):
        request = Request(endpoint + "/api/search",
                          data=b'{"q":"full text search","page":1,"size":10}',
                          headers={"Content-Type": "application/json"}, method="POST")
        start = time.perf_counter()
        with urlopen(request, timeout=5) as response:
            assert json.load(response)["total"] > 0
        times.append((time.perf_counter() - start) * 1000)
finally:
    if process:
        process.stdin.close()
        try:
            assert process.wait(timeout=8) == 0
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=4)
            raise
        try:
            live_socket = socket.create_connection(("127.0.0.1", 8742), timeout=.5)
        except OSError:
            pass
        else:
            live_socket.close()
            raise RuntimeError("service port remained open after shutdown")

print(json.dumps({"trials": len(times), "medianMs": statistics.median(times),
                  "p95Ms": sorted(times)[28], "maxMs": max(times), "managedLifecycle": options.managed}))

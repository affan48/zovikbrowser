
import ctypes
import json
import sys
import time
from pathlib import Path
from zovik_search.crawler import crawl
from zovik_search.index import initialize
from zovik_search.jobs import dashboard
from zovik_search.transport import Transport

class Metrics(ctypes.Structure):
    _fields_ = [("size", ctypes.c_ulong), ("faults", ctypes.c_ulong)] + [
        (name, ctypes.c_size_t) for name in ("peak", "current", "pqp", "pq", "pnqp", "pnq", "page", "peakpage")
    ]

original = Transport._read
transferred = 0
def counted(self, *args, **kwargs):
    global transferred
    response = original(self, *args, **kwargs)
    transferred += len(response.body)
    return response
Transport._read = counted
path = Path(sys.argv[1])
initialize(path)
start = time.monotonic()
cpu = time.process_time()
report = crawl(["https://sqlite.org/fts5.html", "https://www.rfc-editor.org/rfc/rfc9309.html"], path, 10, 12)
metrics = Metrics()
ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(metrics), ctypes.sizeof(metrics))
result = dict(report, elapsedSeconds=time.monotonic()-start, cpuSeconds=time.process_time()-cpu,
              peakWorkingSetMiB=metrics.peak/1048576, responseBodyBytes=transferred,
              documents=dashboard(path)["documents"], databaseBytes=path.stat().st_size)
print(json.dumps(result))

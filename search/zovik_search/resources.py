
import ctypes
import os
import time

INDEX_STORAGE_LIMIT = 200_000_000


def storage_bytes(path):
    total = 0
    for file in (path, path.with_name(path.name + "-wal"), path.with_name(path.name + "-shm")):
        try:
            total += file.stat().st_size
        except FileNotFoundError:
            pass
    return total


def limit(name, default, minimum, maximum):
    try:
        selected = int(os.environ.get(name, str(default)))
    except ValueError:
        return default
    return max(minimum, min(maximum, selected))


def free_mib():
    if os.name == "nt":
        class MemoryStatus(ctypes.Structure):
            _fields_ = [("length", ctypes.c_uint32), ("usage", ctypes.c_uint32)] + [
                (name, ctypes.c_uint64) for name in ("total", "free", "page", "freepage", "virtual", "freevirtual", "ext")
            ]
        data = MemoryStatus()
        data.length = ctypes.sizeof(data)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(data)):
            return data.free / 1048576
    elif os.path.isfile("/proc/meminfo"):
        with open("/proc/meminfo", encoding="ascii") as memory:
            for line in memory:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) / 1024
    return None


_cpu_previous = None


def cpu_busy():
    global _cpu_previous
    if os.name != "nt":
        return hasattr(os, "getloadavg") and os.getloadavg()[0] / (os.cpu_count() or 1) >= limit("ZOVIK_CPU_PERCENT", 85, 25, 95) / 100
    times = [ctypes.c_uint64() for _ in range(3)]
    if not ctypes.windll.kernel32.GetSystemTimes(*(ctypes.byref(item) for item in times)):
        return False
    idle, kernel, user = [item.value for item in times]
    now = time.monotonic()
    if _cpu_previous is None:
        _cpu_previous = idle, kernel + user, now
        return False
    previous_idle, previous_total, sampled = _cpu_previous
    total = kernel + user - previous_total
    if now - sampled < 0.5 or total <= 0:
        return False
    _cpu_previous = idle, kernel + user, now
    return 1 - (idle - previous_idle) / total >= limit("ZOVIK_CPU_PERCENT", 85, 25, 95) / 100


def under_pressure():
    free = free_mib()
    return (free is not None and free < limit("ZOVIK_MIN_FREE_MIB", 500, 128, 4096)) or cpu_busy()


def working_set_mib():
    if os.name == "nt":
        class Counters(ctypes.Structure):
            _fields_ = [("size", ctypes.c_uint32), ("faults", ctypes.c_uint32)] + [
                (name, ctypes.c_size_t) for name in (
                    "peak", "working_set", "peak_paged", "paged", "peak_nonpaged", "nonpaged", "page", "peak_page"
                )
            ]
        counters = Counters()
        counters.size = ctypes.sizeof(counters)
        if ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1), ctypes.byref(counters), counters.size):
            return counters.working_set / 1048576, counters.peak / 1048576
    if os.path.isfile("/proc/self/status"):
        with open("/proc/self/status", encoding="ascii") as status:
            values = {line.split(":")[0]: int(line.split()[1]) / 1024 for line in status
                      if line.startswith(("VmRSS:", "VmHWM:"))}
        return values.get("VmRSS"), values.get("VmHWM")
    return None, None

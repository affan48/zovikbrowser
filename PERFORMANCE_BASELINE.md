
# Phase 3A performance baseline

Measured December 8, 2026 against pre-optimization checkpoint `daac7ad` on Windows 10 x64. Intel Core i5-6400, four logical CPUs, 7.88 GiB installed RAM, and 105.22 GiB free on C:. The prior browser and loopback Search service were running outside the measured Electron tree.

The startup sample measures process launch through the first React heading rendered, with a fresh profile and a warm OS filesystem cache. The static HTTP fixture was served on loopback. Each working-set sample sums Electron's reported process working sets, which can count shared pages in multiple processes. CPU is the sum of Electron's process CPU percentages over a 2.3-second interval after 1.5 seconds of settling. These figures are one run, not a hardware guarantee.

| Scenario | Working set (MiB) | CPU (%) | Electron processes |
| --- | ---: | ---: | ---: |
| New-tab shell | 356.05 | 0.118 | 4 |
| 1 loaded tab | 446.26 | 0.083 | 5 |
| 5 loaded tabs | 801.48 | 0.060 | 9 |
| 10 loaded tabs | 1,277.04 | 5.851 | 14 |

Cold-profile startup was **1,115 ms**. Search over 30 separate loopback POST requests had 27.03 ms median and 58.38 ms nearest-rank p95. Python's HTTP client opens a fresh connection each time. The 27-document search database occupied 978,944 bytes for the main file.

The separate 10-request public crawler benchmark returned six indexed pages in 36.11 seconds wall time, used 1.16 process CPU seconds, reached 79.85 MiB peak working set, and consumed 614,966 bytes of response bodies. The fixture indexed into a separate database. Wire bytes, DNS and TLS overhead are outside the response-byte figure.

Browser web build was 259,574 bytes, Electron JavaScript 64,781 bytes, and Search web build 240,051 bytes. These are raw file totals without Electron binaries or dependencies.

The source audit found a native view allocated for each blank tab, no deliberate background eviction, repeated state IPC and favicon decoding, direct per-document SQLite writes, and an eagerly imported Search admin frontend. The original browser already held a single-instance lock. Process listings alone do not establish a renderer memory leak or a duplicate service.

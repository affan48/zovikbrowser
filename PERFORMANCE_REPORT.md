
# Phase 3A performance report

Measured December 8, 2026 on the Windows 10 workstation described in [PERFORMANCE_BASELINE.md](PERFORMANCE_BASELINE.md). Baseline and final browser runs used the same local HTML fixture and fresh browser profiles. The operating system cache was warm. CPU measurements are short post-load samples, so transient work can affect a row. Summed working sets may count shared pages in multiple processes.

| Browser scenario | Before working set | After working set | Before CPU | After CPU |
| --- | ---: | ---: | ---: | ---: |
| New-tab shell | 356.05 MiB | 441.07 MiB | 0.118% | 0.027% |
| 1 loaded tab | 446.26 MiB | 548.41 MiB | 0.083% | 0.080% |
| 5 loaded tabs | 801.48 MiB | 944.76 MiB | 0.060% | 0.062% |
| 10 loaded tabs | 1,277.04 MiB | 1,437.14 MiB | 5.851% | 0.064% |
| 10 tabs, 9 suspended | Unavailable | 562.52 MiB | Unavailable | 0.019% |

- Cold-profile startup measured 1,115 ms before and 727 ms after. The shell created one WebContents at startup after the change, compared with two before.
- Suspending nine tabs released nine native contents and reduced the final run's working set by 60.9%. Keeping all tabs live used more RAM than the baseline in this run. The aspirational 200–350 MiB idle range was missed.
- 30 loopback Search POSTs measured 27.03 ms median and 58.38 ms p95 before, and 13.05 ms median and 50.34 ms p95 after. These tests used the same query and request protocol with result caching off. The indexed corpus grew from 27 to 48 documents, so the figures are an end-to-end comparison rather than an isolated SQLite microbenchmark.
- The managed lifecycle test started the API, rejected a second listener on its port, completed 30 searches, shut down on parent-pipe EOF, and verified that the port closed.

## Crawler and storage

The same two public documentation seeds and ten-request cap were used for both crawler measurements. Host timing and the concurrent request order changed the resulting frontier.

| Metric | Before | After |
| --- | ---: | ---: |
| Wall time | 36.11 s | 22.22 s |
| Process CPU time | 1.16 s | 0.70 s |
| Peak working set | 79.85 MiB | 81.10 MiB |
| Network requests | 10 | 10 |
| Response-body bytes | 614,966 | 343,784 |
| Indexed documents in benchmark DB | 6 | 3 |

The after run reached fewer pages and followed a sitemap. Its shorter runtime does not demonstrate better indexing throughput. Neither body byte count includes wire overhead. The working local catalog has **48 documents** and uses **1,617,920 bytes** for its SQLite main file at rest, compared with 978,944 bytes for the 27-document baseline.

| Production output | Before (bytes) | After (bytes) |
| --- | ---: | ---: |
| Browser UI | 259,574 | 268,814 |
| Electron JavaScript | 64,781 | 86,810 |
| Search UI | 240,051 | 242,849 |

Build output includes lazily loaded Performance Manager and Search administration chunks. Raw totals include more features and exclude Electron binaries and external dependencies.

## Verification and limits

Python passed 21 tests and Node passed 13 tests. Both builds, lint and type checking passed. The Electron desktop, public and on-demand Search suites passed. Desktop tests covered renderer release, history restoration, private isolation, real memory sampling, and rejection of a self-signed TLS fixture. The Search suite exercised the token-gated admin UI. The local catalog returned genuine matches for all five requested queries. One public Common Crawl WARC member was indexed in a separate verification database. The dashboard shows reported process memory and does not estimate saved memory.

The Performance Manager skips automatic suspension on interactive or script-driven pages, media, forms and embedded content. History is restored from URL and title entries. Chromium page state, unsaved form state and scroll positions are outside the suspension snapshot. The normal cache limit is enforced periodically and the cache may temporarily exceed it. The browser's bounded lists are rendered directly, and search results are paginated. Battery behavior and Windows 11 were not exercised. Docker and hosted deployment remain unverified. The npm start wrapper focused the existing single-instance window. The performance harness opened a fresh visible window with the updated build.

Implementation changes are concentrated in `src/main/tab.ts`, `window.ts`, `performance.ts` and `search-service.ts`, the trusted settings UI, Search's API/index/crawler/transport/jobs modules, and the opt-in archive module. The reproducible harnesses are under `scripts/performance`. Repeat the browser runs on Windows 11 and on a 4 GiB machine with representative pages before setting release RAM targets. Compare multiple repetitions and an identical search corpus before attributing latency gains to a specific change.

## December 14 continuation benchmark

The same Windows Electron fixture measured summed process working sets and sampled CPU before and after the tab-strip changes. A first after run showed an unexpected navigation and ten suspended tabs, so the table uses the repeat run with nine suspended tabs. The baseline launcher measured 6,837 ms and the repeat after run measured 994 ms. Baseline CPU was elevated during the loaded-tab samples. These single runs show startup and CPU variability and cannot establish a speedup.

| Scenario | Before RAM (MiB) | After RAM (MiB) | Before CPU | After CPU |
| --- | ---: | ---: | ---: | ---: |
| New-tab shell | 301.65 | 303.87 | 0.188% | 0.037% |
| 1 loaded tab | 397.87 | 398.90 | 0.561% | 0.176% |
| 5 loaded tabs | 757.07 | 757.29 | 4.853% | 0.076% |
| 10 loaded tabs | 1,213.02 | 1,199.92 | 17.262% | 0.060% |
| 10 tabs, 9 suspended | 440.12 | 424.01 | 4.237% | 0.025% |

In the repeat run, suspension reduced the working set by approximately 65% and reduced WebContents from 11 to 2. The managed Search benchmark sent 30 uncached loopback POSTs against the 84-document index. It measured 14.48 ms median and 19.94 ms p95. The benchmark confirmed startup, duplicate-listener rejection and shutdown. The prior Phase 3A run used a different corpus of 48 documents, so its latency serves as historical context.

## December 15 Phase 4 spot check

Same hidden-window fixture and machine as the independent restoration run. These are single runs. Short CPU samples and summed working sets vary with system load.

| Fixture | Before working set | Phase 4 working set | Before CPU | Phase 4 CPU |
| --- | ---: | ---: | ---: | ---: |
| Shell | 294.67 MiB | 423.79 MiB | 0.189% | 0.065% |
| 1 live tab | 392.41 MiB | 524.09 MiB | 0.251% | 0.463% |
| 5 live tabs | 733.91 MiB | 904.00 MiB | 0.435% | 0.909% |
| 10 live tabs | 968.94 MiB | 893.86 MiB | 2.164% | 0.254% |
| 10 tabs, 9 suspended | 372.71 MiB | 368.48 MiB | 0.328% | 0.123% |

Launcher to shell was 948 ms before and 1,168 ms in Phase 4. The Phase 4 suspension sample released nine website views and measured 59% lower working set than the ten-live-tab sample. The Phase 4 search API returned 30 uncached loopback requests with a 15.85 ms median and a 34.25 ms p95. The prior spot check measured 31.0 ms median and 51.38 ms p95. Persisted corpus size was 84 documents and 2,678,784 bytes. Single samples do not establish a general performance gain. Final browser entry output measured 251.83 kB, and Search entry output measured 231.47 kB before compression.

## Phase 5 profile-enabled spot check

The comparison uses hidden Electron windows and the same local static fixture. Phase 5 opens a fresh profile database. Phase 4 did not include that database. These are single samples of summed process working sets.

| Scenario | Phase 4 RAM | Phase 5 RAM | Phase 4 CPU | Phase 5 CPU |
| --- | ---: | ---: | ---: | ---: |
| Shell | 423.79 MiB | 438.25 MiB | 0.065% | 0.048% |
| 1 live tab | 524.09 MiB | 542.78 MiB | 0.463% | 0.111% |
| 5 live tabs | 904.00 MiB | 938.05 MiB | 0.909% | 0.964% |
| 10 live tabs | 893.86 MiB | 1,425.33 MiB | 0.254% | 0.339% |
| 10 tabs with 9 suspended | 368.48 MiB | 553.50 MiB | 0.123% | 0.118% |

Launcher-to-shell startup changed from 1,168 ms to 684 ms. Phase 5 released nine website views and measured 61% less RAM with those tabs suspended. Working sets increased across the comparison, and the spot checks do not support a general performance improvement. Thirty uncached loopback Search POSTs against the unchanged 84-document corpus measured 17.13 ms median and 51.01 ms p95, compared with 15.85 ms and 34.25 ms in Phase 4. Persisted index size was 2,678,784 bytes. Browser and independent Search entry chunks were 253.70 kB and 231.47 kB before compression. The Library and Extensions chunks load on demand.

## Phase 6 repeated hidden-window fixture

Two pre-change and two post-change hidden Electron runs used the same local static page, fresh SQLite profiles, and the same sampling intervals. RAM is summed process working set. It can count shared pages more than once. The figures below are two-run means. The raw JSON is in .runtime/phase3.

| Scenario | Before RAM | After RAM | Before sampled CPU | After sampled CPU |
| --- | ---: | ---: | ---: | ---: |
| Shell | 489.61 MiB | 376.46 MiB | 0.057% | 0.117% |
| 1 live tab | 604.60 MiB | 478.08 MiB | 0.141% | 0.273% |
| 5 live tabs | 1,049.58 MiB | 862.81 MiB | 1.083% | 0.992% |
| 10 live tabs | 1,604.02 MiB | 1,344.95 MiB | 0.285% | 0.442% |
| 10 tabs, 9 suspended | 619.22 MiB | 497.36 MiB | 0.089% | 0.324% |

Before startup samples were 899 and 1,016 ms. After samples were 809 and 1,893 ms. Ten live tabs had 11 native contents and 14 processes in every run, and nine suspensions left two native contents and five processes. The unchanged baseline already reproduced high memory without duplicate views or extension processes. Tab renderer working sets dominated and baseline renderer working sets were about 107–110 MiB per website. GPU and utility working sets also moved between runs. The code now avoids redundant native resize and visibility writes. The lower post-change working sets cannot be attributed to those changes alone. No renderer isolation setting was changed.

Thirty uncached Search API requests with 98 indexed documents measured 25.66 ms median and 92.43 ms p95. The separately running Search API process had a 17.07 MiB working-set snapshot. Main index storage is 3,313,664 bytes. The browser entry chunk is 255.57 kB uncompressed, and Shield and Downloads load lazily as separate chunks.


## Internal Windows evaluation, 2026-12-21

The Windows 10 build 19045 desktop smoke exercised tab suspension, renderer release and history restoration. No full CPU, working-set, crawler, startup or latency benchmark was repeated in this pass. Historical measurements above remain separate. See [current evidence](FINAL_COMPLETION_REPORT.md).

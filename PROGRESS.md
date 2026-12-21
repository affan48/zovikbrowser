# Windows x64 0.3.0 evaluation | 2026-12-21

Windows 10 build 19045, Node 24.20.0, Electron 45.6.1 and Builder 26.18.0. Browser and Search frontend builds, lint, both TypeScript checks and 25 Node tests passed. Two additional isolated update-policy tests rejected invalid metadata, changed bytes and an untrusted simulated signer. They are now included in npm.cmd test. No production update was installed.

- One approved native rendering test used loopback SOCKS on 49175. Native rendering under WFP passed. Rollback, six absent filter keys, no remaining stage, process or temporary Chromium profile were verified. See [Tor evidence](TOR_SECURITY_REPORT.md).
- Windows asynchronous protected storage passed encrypted reopen, replacement, deletion, same-origin fill without submission and rejection of cross-origin requests and form targets. The first test checked while navigation was still pending and failed closed. The corrected test waited for completion. Shell UI tests used a local HTTPS protocol fixture and simulated confirmation dialogs. Profile creation, editing, archive and restore passed. Full relaunch switching and real account logins remain untested.
- Search starter generation verified SQLite and FTS5. Read-only checks on the packaged starter confirmed 1,000 entries across 30 hosts, 754 attributed texts and 229 Python FTS matches. The original development database hash is unchanged.
- NSIS build and metadata checks passed. URL parsing passed. Automatic approval review hit a usage limit before the live packaged link handoff test could start. No Windows registry installation, clean upgrade, uninstall, Windows 11 or public onion browsing claim is made.

---

# 0.2.0 internal build | 2026-12-21

Windows 10 x64 build 19045, Node 24.20.0, Electron 45.6.1, Electron Builder 26.18.0, Python 3.12.10. npm.cmd run build, typecheck and lint passed. npm.cmd test passed 21 tests. The focused worker-channel suite passed two tests after adding the fixed-URL fixture case. Lucide use-client warnings remain. Logs under .runtime/020-* and .runtime/v2-*.

- test:windows passed simultaneous normal/private windows, private cookie and storage isolation, cleanup, IPC routing, primary handoff and Maximum script blocking with a Standard positive control.
- test:shield passed quarantine, hash, simulated scanning and export. Real Defender malware detection was not tested.
- Visible test:search-browser -- --zovik-capture initially timed out. The API returned suggestions while the menu was closed. After changing the debounced effect and adding a single bounded local retry, two visible checks passed autocomplete, fuzzy matching and four live queries.
- Starter integrity and FTS5 verified 1,000 rows and 30 hosts. Packaged sidecar and first launch in a new test directory passed. The hidden window exited via a targeted normal Close message. Development index hash unchanged.
- A single managed Tor trial passed the functional assertions and failed initial cleanup. Independent readback and approved targeted cleanup verified the final state. A separate local native rendering fixture passed. No live public onion access, Windows 11 validation, signed upgrade or performance comparison.
- Internal NSIS build succeeded. See [artifact and checksum](FINAL_COMPLETION_REPORT.md). Older entries describe earlier builds.

---

# ZOVIK Browser progress

## Phase 1

Verified December 8, 2026 on Windows 10 x64 (build 19045) with Node.js 24.20.0 and npm 11.19.0. The dependency lockfile resolves Electron 45.6.1, React 19.3.1, TypeScript 6.0.3, Vite 8.4.1 and Tailwind CSS 4.3.5.

Run from Windows PowerShell:

```powershell
$env:npm_config_cache = Join-Path (Get-Location) '.npm-cache'
$env:electron_config_cache = Join-Path (Get-Location) '.electron-cache'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:desktop
npm.cmd start
```

- Dependency installation succeeded. The install-time npm audit reported zero findings.
- ESLint and TypeScript checks passed. The final production build passed without the initial Vite config warning.
- All three URL policy tests passed.
- The desktop smoke test passed with a local HTTP fixture. It exercised address-form submission, native site rendering, malformed IPC payload rejection, OS-level renderer sandboxing, distinct sessions, absence of Node globals and the remote bridge, permission denial, popup denial, download cancellation, and onion address and redirect rejection.
- The normal application launch opened a visible window titled ZOVIK Browser.
- The desktop runner logged the deliberately rejected IPC call and Chromium GPU messages during shutdown. The desktop verification exited with code 0.

The workstation inherited Electron's Node-only environment flag, which prevented the first desktop run. Clearing it in the launch shell restored Electron desktop mode. Windows 11 and public-site compatibility were outside this verification run.


## Phase 2

Verified December 8, 2026 on Windows 10 x64 (build 19045). The accepted Phase 1 source is checkpointed at `0a037f9`. Phase 2 adds the original ZOVIK chrome and Lucide React 1.88.0. From a built workspace, use the Phase 1 run commands above and run `npm.cmd run test:public` separately when public HTTPS is available.

| Check | Result |
| --- | --- |
| `npm.cmd run lint` | Passed |
| `npm.cmd run typecheck` | Passed |
| `npm.cmd run build` | Passed. Vite reports Lucide's module-level React Server Components directives while bundling this client-only shell. |
| `npm.cmd test` | 9 passed, 0 failed. The three Phase 1 tests and six added tests cover URL handling, search encoding and engines, IPC payload checks, view geometry, permission origins and TLS error classification. |
| `npm.cmd run test:desktop` | Passed the Phase 1 security regressions and the Phase 2 Windows loopback suite. |
| `npm.cmd run test:public` | Passed public Chromium HTTPS rendering for Example Domain, Wikipedia and Google. |
| Visible application | The updated ZOVIK Browser opened in a visible Windows window. A captured screenshot of the new-tab UI was inspected. |

The desktop suite verified omnibox form submission, OS renderer sandboxing, session separation, absence of remote privileged globals, popup and download denial, and onion policy. It exercised native tab creation, activation, title and favicon updates, duplicate, close, reopen, back, forward, home, reload, stop, and a rendered network error with a Chromium error code. It verified notification permission grant and revocation, location permission status, private cookie and localStorage isolation, private workspace sharing and cleanup, sidebar and panel resize bounds, fullscreen and exit, theme application, and shortcut edits. The malformed IPC and deliberately failed fixture navigation produced their expected diagnostic logs.

Keyboard commands include Ctrl+L, Ctrl+T, Ctrl+W, Ctrl+Shift+T, Ctrl+Shift+N, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+1–9, Ctrl+R, F5, Alt+Left, Alt+Right, Alt+Home, F11, and Escape. Windows 11 and a real location fix were outside this run. Favicon rendering falls back to a globe for unavailable or cross-origin icons. Tab reopen is workspace-local and lasts only for that workspace's lifetime. Downloads, Tor, malware scanning, signed updates and ZOVIK Shield remain pending.

## ZOVIK Search prototype

Verified December 8, 2026 on Windows 10 x64 with Python 3.12.10, SQLite 3.49.1, Scrapy 2.20.0 and FastAPI 0.165.2. The running search service binds to `127.0.0.1:8742`. The browser now defaults to ZOVIK Search. Existing Google preferences without the new provider marker migrate to ZOVIK Search. Google and other providers remain selectable explicitly.

Public crawl job 1 started from six documentation seeds. It fetched 27 HTML pages and one sitemap, persisted **27 searchable pages**, and stopped at the 42-request network budget. It discovered 29 internal and 12 external links, recorded three robots denials and one rate window beyond the request deadline, and skipped 16 queued requests after exhausting the network budget. The persisted count was re-read from SQLite and the dashboard retrieved its live indexing report. The crawl included public documentation from Python, SQLite, FastAPI and the RFC Editor, plus permitted pages discovered from those seeds.

| Query submitted in Electron | Matches | First result |
| --- | ---: | --- |
| full text search | 3 | Full-text search — Wikipedia |
| sqlite cursor | 2 | sqlite3 — DB-API 2.0 interface for SQLite databases |
| asyncio tasks | 2 | asyncio — Asynchronous I/O |
| pathlib paths | 2 | pathlib — Object-oriented filesystem paths |
| fastapi tutorial | 2 | Tutorial — User Guide — FastAPI |
| robots exclusion protocol | 1 | RFC 9309: Robots Exclusion Protocol |
| zovikneverindexedxq7 | 0 | No results found |

- Python tests passed with **15 passed, 0 failed**, including redirect and DNS policy, robots handling, cross-run cooldown, XML and HTML extraction, deduplication, persistence, BM25 weighting, pagination, API validation and admin authentication. `pip check` reported no broken requirements.
- Browser lint and TypeScript checks passed. Both production builds passed. Vite reported Lucide's client-module directive warnings. The Python test client reported Starlette's HTTPX deprecation warning.
- Node tests passed with **11 passed, 0 failed**. The Phase 1 and 2 desktop regressions passed. The ZOVIK Search desktop test exercised the default omnibox, six result queries, the zero-result page and the token-gated dashboard. Public browsing still rendered Example Domain, Wikipedia, and Google's homepage over HTTPS.
- Docker configuration is included. Docker was unavailable on this workstation, so container build and startup remain unverified. SQLite is the working backend. The OpenSearch specification and export path are in [search/README.md](search/README.md). Search coverage is limited to the indexed corpus.

## Phase 3A performance and search

The pre-change browser and Search source is checkpointed at `daac7ad`. Phase 3A adds lazy native tabs, the Performance Manager, protected suspension and restoration, cache controls, on-demand Search API lifecycle, bounded result caching, crawl controls and an opt-in WARC importer. It keeps ZOVIK Search as default and leaves the crawler outside desktop startup.

The local index now has 48 documents. Coverage jobs 2 and 3 used 50 requests in total, including robots and sitemap traffic. Verified queries returned `dropteez` 1, `Python` 18, `software engineering` 4, `cybersecurity` 3 and `online shopping` 2. `aastoreonline.shop` returned 5. ZOVIKBot reported robots denial and HTTP 403 among the targeted crawl outcomes. One public WARC record from `CC-MAIN-2026-47` was indexed into a separate benchmark database.

See the [baseline](PERFORMANCE_BASELINE.md), [performance report](PERFORMANCE_REPORT.md), [search limits and importer](SEARCH_SCALABILITY.md), and [deployment plan](DEPLOYMENT_PLAN.md).

## December 14 search retrieval and index verification

On Windows with Node 24.20.0 and Python 3.12.10, lint, TypeScript and the browser production build passed. Node reported 13 passing tests. Python reported 23 passing tests, including phrase adjacency, explicit prefix matching and detection of missing FTS5 postings. The production build emitted existing Lucide module directive warnings. Python emitted the existing Starlette HTTPX deprecation warning.

The local SQLite and FTS5 integrity checks passed for 48 documents across 18 normalized hostnames. See [current state audit](CURRENT_STATE_AUDIT.md) for measured query counts. The initial desktop smoke run aborted because Windows denied the Chromium AppContainer access to the local Electron binary directory.

The Search frontend production build also passed. After granting AppContainer read and execute access to the local Electron distribution and running outside the command sandbox, the Electron smoke suite passed all three phases with Chromium sandboxing enabled. FastAPI TestClient checks against the persisted index returned 48 documents from both health and authenticated administration. Search returned HTTP 200 with one result for Dropteez, one for the quoted online shopping phrase, five for the JavaScript prefix and zero for a deliberately unindexed query.

The Electron Search smoke suite passed with six indexed queries, the zero-result page and the authenticated dashboard. It exercised the browser omnibox and the managed local API.

## December 14 continuation

Two bounded public jobs used 120 network requests and raised the persisted count from 48 to 84 documents across 23 normalized hostnames. The second job carried 48 budget-deferred URLs from the first. Added curated seed groups with configurable recrawl intervals and bounded spelling suggestions drawn from indexed brands and hostnames. SQLite and FTS5 checks passed. See [the indexing report](SEARCH_INDEXING_REPORT.md).

The desktop now supports workspace-local tab reordering by drag and drop or Alt+Shift+Left/Right on a focused tab. The shell and Search UI use a more compact Obsidian and Ice Gray treatment. Search follows the operating system color scheme and displays measured request duration.

Lint, TypeScript, both production builds, 13 Node tests and 25 Python tests passed. Electron desktop smoke passed including the new ordering assertion. The first Search smoke run during the public crawl reached the admin dashboard but expected the latest crawl to say completed. Its assertion now accepts valid crawl states and checks the measured timing in the results.

The corrected Electron Search smoke passed, including the live authenticated admin dashboard. The managed API benchmark made 30 uncached loopback POSTs with a 14.48 ms median and 19.94 ms p95. It also verified that a duplicate listener was rejected and the managed API released the port on shutdown. Git resolves to the workspace's hidden .git directory, which is exposed read-only by this session's managed permissions. The changelist remains uncommitted at daac7ad.

The browser benchmark repeat measured 994 ms launcher-to-shell startup, 303.87 MiB at idle and 1,199.92 MiB with 10 live tabs. With nine suspended it measured 424.01 MiB. See [the continuation benchmark](PERFORMANCE_REPORT.md) for all samples and caveats.

## December 14 Google default and independent Search teardown

Google is now the browser default. Legacy ZOVIK defaults migrate to Google and explicitly saved Bing, Brave Search and DuckDuckGo choices persist. All legacy ZOVIK entries migrate because the old format did not distinguish a default from an explicit choice. Settings still allows explicit selection of manually operated ZOVIK Search. The desktop no longer spawns Python or polls the independent backend for the Google configuration. Docker crawl workers and CLI recrawl scheduling are opt-in. The independent index passed SQLite and FTS5 checks with its existing 84 documents and 23 hostnames.

The matched Windows fixture recorded 1,890 ms startup before and 712 ms after. Idle working set increased from 428.73 to 445.38 MiB. Live working sets at 1, 5 and 10 tabs changed from 541.02, 941.21 and 1,324.60 MiB to 554.13, 954.36 and 1,453.50 MiB. The nine-suspended scenario changed from 419.26 to 572.96 MiB. CPU samples at 1, 5 and 10 tabs were 0.382%, 3.444% and 0.030% before, and 0.035%, 0.171% and 0.049% after. Idle CPU before was 0.151%. Electron returned a negative aggregate idle sample after, so that sample is invalid. These are single fixture runs and do not establish that disabling Python improved startup, CPU, or RAM. The fixture loads static pages and the old browser started Python only on a qualifying Search navigation.

On Windows with Node 24.20.0, Python 3.12.10 and Electron 45.6.1, lint, type checking, both production builds, 14 Node tests, 25 Python tests and Electron desktop regressions passed. The public and Google search suites passed through npm start. Chromium showed live Google result headings for droptee, dropteez, cyber security, software engineering and online shopping. The original Search smoke sampling assertion was corrected to open Performance Manager before requesting the metrics. Local port 8742 returned ECONNREFUSED before and after both final smoke suites. The old browser-managed Python service was stopped before this run. The existing corpus remains on disk. The Electron Builder configuration is prepared and no installer or signed update was built.

## December 14 branded Search

The trusted browser shell now includes a lazy-loaded ZOVIK Search homepage and results layout. A configurable main-process Brave adapter supports genuine web results, provider icons, pagination, spelling corrections and opt-in autosuggest. The branded API is restricted to the active normal Search tab. Google remains available as a direct provider and is the fallback when the branded API has no configuration. See [configuration and provider documentation](BRANDED_SEARCH.md).

On Windows with Node 24.20.0, Electron 45.6.1 and Python 3.12.10, lint, type checking, browser and Search builds, 16 Node tests, 25 Python tests and both desktop smoke suites passed. The branded Electron fixture exercised the homepage, suggestions, title text escaping, provider spelling corrections, pagination and private workspace denial. The direct Google smoke verified the unconfigured branded homepage and live results for all five previously requested queries. Existing SQLite and FTS5 checks still report 84 documents across 23 hostnames. The workspace supplied no Brave API subscription token, so live Brave results and plan entitlements remain unverified. The independent crawler and importer were not started.

## December 15 independent Search restoration

The restored production desktop entry point defaults to the existing independent service and does not activate the third-party adapter. The operator starts the service separately. The v4 preference migration changes legacy Google values to ZOVIK because prior settings could not distinguish defaults from explicit Google choices. The browser still validates direct addresses and rejects onion text before search dispatch.

Added an indexed autocomplete endpoint, 125 ms input debounce, superseded-request handling, normal-workspace omnibox integration, independent page autocomplete, and genuine prefix or high-confidence indexed typo recovery when exact retrieval yields nothing. Results render highlights as text and display stored CC BY-SA attribution when present. The admin status displays hostname count and SQLite storage. The importer retains CLI controls, bounded WARC ranges and persistent per-member outcomes, and adds license-marker checks for Wikimedia attempts, successful archive-byte accounting and Windows working-set reporting. See [the indexing report](SEARCH_INDEXING_REPORT.md).

On Windows with Node 24.20.0, Electron 45.6.1 and Python 3.12.10, lint, type checking, both production builds, 16 Node tests, 25 Python tests and the Electron desktop and independent Search suites passed. Electron verified the default, live omnibox suggestions while typing and a persisted Dropteez result for droptee. The first visible benchmark was interrupted by a destroyed window. The API was started separately from the browser and reopened the persisted index.

A hidden-window repeat of the static local browser fixture measured 948 ms launcher-to-shell, 294.67 MiB and 0.189% sampled CPU at idle, 392.41 MiB at one tab, 733.91 MiB at five tabs and 968.94 MiB at ten live tabs. With nine suspended, working set was 372.71 MiB. The hidden fixture differs from the historical visible benchmark and no comparative speedup is claimed.

The first npm start smoke timed out waiting for autocomplete. The same command passed on repeat after confirming the live suggestion endpoint returned Dropteez. The final Search frontend build passed with the existing Lucide module-directive warnings. The loopback service remains running at 127.0.0.1:8742.

## December 15 search UI polish

Replaced native datalist popups in the omnibox and independent Search page with themed keyboard-selectable listboxes. The shell reserves a bounded strip above native content while omnibox suggestions are visible, preventing the site view from covering the dropdown. Adjusted tab width, search spacing, result cards, source labels and snippet emphasis for the Obsidian and Ice themes.

On Windows with Node 24.20.0 and Electron 45.6.1, lint, type checking, 16 Node tests, browser and Search production builds, Electron desktop smoke and independent Search desktop smoke passed. The Search smoke exercised the custom omnibox list against persisted results. Both builds emitted existing Lucide module-directive warnings.

## December 15 Phase 4 UI and retrieval

SQLite and FTS5 integrity passed before and after restarting the separately run API, with 84 documents and 23 hostnames. The cap remains 1,000. No Common Crawl import was started in this pass. The previous CDX timeout limitation still applies.

New-tab and omnibox suggestions use the local index with 125 ms debounce, keyboard and mouse selection, and match emphasis. The index now includes document keywords as completion candidates. The normal workspace keeps a bounded in-memory list of visited website origins and offers them on the new tab and in omnibox suggestions. Private tabs receive an empty list. Search fallback results can be rerun with the original query and expansion disabled.

Windows verification with Node 24.20.0, Electron 45.6.1 and Python 3.12.10 passed lint, type checks, 16 Node tests, 25 Python tests, both builds, and the Electron desktop, independent Search and branded fixture suites. The Electron Search suite verified live suggestions, fuzzy Dropteez retrieval and the literal-query control. API partials drop, pyth, cyber, soft, shop and you each produced indexed suggestions. The first desktop run hit a Windows EPERM replacing fixture preferences and passed on retry. The first results screenshot attempt was blocked by a hidden display surface. Capture succeeded with the test window visible. See [UI design](UI_DESIGN_SYSTEM.md) and [performance measurements](PERFORMANCE_REPORT.md).

The final build also passed the public HTTPS smoke with Example Domain, Wikipedia and Google's homepage as direct destinations. Captures are in .runtime/smoke/phase-four-new-tab.png and .runtime/search-smoke/phase-four-search.png.

## Phase 5 verification

On Windows with Node 24.20.0, Electron 45.6.1 and Python 3.12.10, lint, type checks, 16 Node tests, 25 independent Search Python tests, 3 sync gateway fixture tests, and both production builds passed. Desktop, public HTTPS, independent Search, branded fixture and browser-data smoke passed. The browser-data fixture reopened the SQLite file, restored normal tabs with a pinned background tab, verified bookmarks and folders, cleared browsing and search history, verified separate database state, and loaded and ran a safe local extension. It also exercised enable, disable, reload, remove and private-workspace exclusion. An earlier run raced the bookmark operation against Chromium loading and was rerun after waiting for the fixture page to settle.

Controlled Common Crawl retries against CC-MAIN-2026-47 used exact Wikimedia URLs and bounded article-prefix lookups. One returned 479,829 WARC bytes and was rejected by record validation. Other lookups timed out or returned HTTP 404. There were zero new documents. Maximum reported importer working set was 56.88 MiB. The persisted index passed SQLite and FTS5 checks at 84 documents and 23 hostnames, using 2,678,784 bytes. See [performance measurements](PERFORMANCE_REPORT.md) and [account and sync setup](ACCOUNT_SYNC.md).

Remaining work includes the 1,000-document target, tab grouping, multiple windows, a download manager, cookie and site-data clearing, guest workspace, ZIP extensions and toolbar actions or popups. Google OAuth, account UI, desktop sync and live Supabase verification remain pending. The only sync testing in this phase used local gateway fixtures.

## Phase 6 verification

On Windows with Node 24.20.0, Electron 45.6.1 and Python 3.12.10, lint, type checks, 16 Node tests, 27 Search Python tests, 3 sync gateway fixture tests, browser and Search builds, and the final Shield, desktop, browser-data, independent Search, branded fixture and public HTTPS Electron suites passed. Earlier runs hit a Windows export-marker collision and a suspension fixture that attempted suspension while the background view was still loading. The final run normalized the copied zone marker and waited for the fixture load. Chromium still rejected the untrusted TLS certificate.

ZOVIKBot added 14 public-domain SQLite documentation records; FTS5 verifies 98 documents across 23 normalized hostnames. Common Crawl returned no usable new record. The independently operated Search API returned SQLite's Window Functions documentation first for sqlite window functions. The Tor workspace remains disabled with no verified browser bundle or network isolation tests. See [indexing](SEARCH_INDEXING_REPORT.md), [Shield testing](SHIELD_TEST_REPORT.md), [Tor status](TOR_SECURITY_REPORT.md), and [repeated benchmarks](PERFORMANCE_REPORT.md).

The unchanged npm.cmd start launcher also passed the independent Search smoke on the final build. Defender's harmless-file scan completed separately and returned no threat reported. Benchmark startup varied from 809 to 1,893 ms.

## December 16 native Tor experiment

The development browser gained a dedicated Tor tab, signed Windows x64 Expert Bundle startup, SAFECOOKIE control, real bootstrap status, disconnect and emergency stop. The native WebContentsView uses a dedicated in-memory session with strict Shield policies. Packaged builds hide the experiment. Main keeps public onion navigation locked pending verified Windows egress containment, packet-level leak tests and independent review. ZMAIL and cloud sync are outside active development.

Windows 10 build 19045 with Node 24.20.0 and Electron 45.6.1 passed lint, type checking, all 16 Node tests, all 27 Search Python tests, both production builds and the desktop, Shield, browser-data, branded Search, public HTTPS, and independent Search Electron suites. The desktop suite verified rejection of an untrusted TLS certificate. Builds emitted the existing Lucide module-directive warnings. The Tor desktop suite passed with the signed local bundle, authenticated daemon startup, emergency stop, temporary state cleanup, and a local native SOCKS fixture for isolation, rendering and proxy failure. The scoped tool sandbox initially prevented Chromium's AppContainer from reading its install directory. The desktop checks passed with Chromium sandboxing active in the approved process environment.

The limited-network daemon run timed out at 0%. Two network-enabled runs reached 100% at 44.17 and 12.30 seconds. The measured repeat peaked at 70.49 MiB working set and used 4.47 CPU seconds over a 14.76-second daemon sampling window. Public onion rendering and packet-level leak verification remain pending. [Tor security report](TOR_SECURITY_REPORT.md)

The preserved `npm.cmd start` launcher passed the independent Search desktop smoke. The final production build also passed the signed-daemon Tor desktop test.

## Native Tor access follow-up

The experimental workspace now supports up to four ephemeral Tor tabs, separate native view history, Back, Forward, Reload, and native load and error status. Blank tabs allocate no website renderer. Native requests recheck the authenticated route and explicit SOCKS proxy, and leave normal search, history and site storage outside Tor. The Windows startup command remains `npm.cmd start`.

On Windows 10 build 19045 with Electron 45.6.1, the signed daemon reached 100% in 15.30 seconds and returned HTTP 200 from the Tor Project onion site through an independent SOCKS diagnostic. It rejected ordinary hostname and IPv4 and IPv6 destinations. The desktop Tor fixture verified native rendering, history controls, IPv4 and IPv6 URL canaries, script restrictions, proxy loss, distinct cookies, and signed-daemon emergency shutdown. It initially checked Back before Chromium finished updating its navigation state and passed after waiting for that state. Lint, type checking, 16 Node tests, the browser build, and the launcher, desktop and Shield regressions passed. Windows egress enforcement and packet-level leak testing remain unresolved. The native address field and Open stay locked, and the network diagnostic did not render the public onion site in ZOVIK. [Tor security report](TOR_SECURITY_REPORT.md)

## Windows Tor isolation implementation

Added a native capability-free AppContainer launcher with a package SID, process-creation job, explicit handle inheritance, observed descendant inspection and parent-loss cleanup. The Windows user-level test passed local IPv4 and IPv6 TCP and UDP canaries, private pipe challenge, child identity and cleanup. A dedicated diagnostic Electron entry and its restricted command parser were added outside distribution. The AppContainer Electron probe exited with Windows status `0x80000003` before authentication. The ordinary Electron control probe also failed to complete the handshake. Public rendering and packet-level leak verification remain pending.

Added the package-specific dynamic WFP blocking lease, an administrator setup script and a rollback script. The helper compiled and the scripts passed PowerShell parsing. The non-admin preflight refused to install any filters. The elevated test was not run pending explicit approval. No positive SOCKS permission or public navigation was activated. `npm.cmd start` passed the normal desktop smoke. Lint, type checks, the production build and 17 Node tests passed. Previously completed live Tor connectivity tests were not repeated. [Tor security report](TOR_SECURITY_REPORT.md)

## Electron worker startup investigation

The ordinary Electron worker's handshake now uses the inherited input pipe directly. The dedicated worker authenticated and rendered a local sandboxed WebContentsView with temporary storage. A symbol-matched full dump and first-chance dump identified the separate AppContainer startup failure in Chromium's sandbox broker. The native preflight reproduced ERROR_ACCESS_DENIED in both alternate window station creation attempts under AppContainer. Normal-token calls succeeded. The blocked AppContainer worker never reached its JavaScript entry point. WFP was not run, and onion navigation remains locked. [Tor security report](TOR_SECURITY_REPORT.md)

The normal worker handshake test and native broker preflight passed. Lint, type checking, the production build and all 17 Node tests passed.

## Dedicated Windows ALE isolation trial

Replaced the outer AppContainer approach for the experimental Chromium worker with a separate Windows executable identity. The native job launcher preserved Chromium sandboxing, isolated the worker profile, confirmed observed executable paths and verified the six application-scoped persistent WFP filters before resuming the protected worker.

The approved test kept the filters active after terminating a separate filter monitor. The worker reached the synthetic SOCKS fixture and its direct IPv4 and IPv6 TCP attempts were denied. Both UDP listeners received zero worker datagrams. The WFP engine recorded one target-port TCP drop and one UDP drop for each IP family. The ordinary control reached all four canaries with the policy installed. Chromium's DNS fixture was rejected and its WebRTC fixture returned zero candidates. Packet Monitor recorded zero packets even for the allowed loopback controls, leaving raw packet verification inconclusive. Local experimental onion navigation and public distribution stay gated.

The final approved trial restored Packet Monitor's empty filter list and removed the protected worker files. Independent read-back verified that all six filter keys were absent for each of the four scoped deployments. Firewall and Defender remained running. [Tor security report](TOR_SECURITY_REPORT.md)

## Managed Tor endpoint and worker termination

Confirmed that all 24 previous WFP filter keys were absent and removed the four workspace trial directories. Windows Defender Firewall, Defender Antivirus and the Base Filtering Engine remained running. Current Packet Monitor status and removal of the empty protected staging root require administrator access.

Added an authenticated, circuit-bound endpoint for the dedicated worker. The native host checks the six application filters and confirms the approved SOCKS listener belongs to the exact Tor process. On Windows 10 build 19045, the live signed daemon passed that listener check. Forced daemon termination revoked the endpoint, rejected a stale launch and removed temporary Tor files. An ordinary-user Electron 45.6.1 test confirmed that killing the worker host removes its Chromium process tree. The test exposed a race when inspecting an exiting renderer, which was fixed by checking the state of the exact Windows process handle.

Lint, type checking, all 17 Node tests, the production build and the Phase 1, 2 and 3A desktop smoke through `npm.cmd start` passed. The loopback capture helper compiled and refused to run without Npcap. The joint protected-worker test against real Tor and packet-level leak coverage require further verification. The onion navigation gate remains closed and this pass produced no public onion screenshot. [Tor security report](TOR_SECURITY_REPORT.md)

## Bookmark organization

The Library can move saved bookmarks between folders or return them to Unfiled without changing the bookmark ID, title or URL. The normal workspace applies the change to the existing SQLite row through validated browser IPC. The Windows desktop regression verified persistence after reopening the browser and moving the bookmark back through the Library control. Lint, type checking, all 17 Node tests and the production build passed. The desktop regression passed under the standard Windows user token outside the tool sandbox after the sandboxed run failed at Chromium startup.

Elevated WFP testing is paused. A read-only audit confirmed all 36 filter keys from six ZOVIK trial deployments were absent and found no matching Tor test processes or staged workers. Windows denied the unprivileged query for current Packet Monitor status. The Tor module and onion navigation gate were preserved.

## Independent Search Console and web coverage

Added authenticated page and bulk submission, bounded XML and gzip sitemap ingestion, durable retry jobs and live SQLite-backed progress. The console shows indexed hostnames, recent pages, index storage, throughput and failed URLs. Explicit submissions constrain navigation to the submitted origins, with the existing robots, DNS pinning, noindex and HTTP limits enforced. The crawler uses at most two simultaneous requests and a per-host throttle. Search continues to use SQLite FTS5, BM25 and autocomplete over genuine indexed text.

Verified 30 Python tests, the search frontend build, lint and type checking, the Electron Search Console, and the normal ZOVIK Browser search smoke on Windows. Live runs exercised manual discovery, bulk submission, a compressed MDN sitemap and retry. The crawl also indexed licensed Pakistani science and education articles and an FTC e-commerce business resource. [Search indexing report](SEARCH_INDEXING_REPORT.md)

The bounded crawl reached **1,000 persisted documents across 30 hostnames**. All 98 starting rows matched the backup, and SQLite and FTS5 integrity checks passed. The idle database measured 22,654,976 bytes. The highest reported crawler working set was 97.98 MiB. Sixty uncached loopback search requests measured 12.18 ms median and 80.04 ms p95. Both newly indexed pages and the retained Dropteez page appeared in live search and autocomplete. A real scheduled SQLite recrawl ran in a disposable database, retained its unchanged document and advanced the next due time. The expansion worker exited at the target. [Search indexing report](SEARCH_INDEXING_REPORT.md)

## Browser-managed Search startup

The connection error came from the previous launcher starting Electron alone. The browser routed queries to port 8742 even when the separately started FastAPI process had exited. Electron main now supervises the serving API on exclusive IPv4 loopback, checks frontend readiness before opening local results, and uses bounded restart attempts and automatic reconnection. An occupied port is left alone until a compatible service is ready or the port becomes free. Browser shutdown closes the managed service's input pipe. The crawler and indexing worker remain operator-started.

On Windows 10, `npm.cmd start` verified live results for Dropteez, Python, PostgreSQL and Pakistan and recovered from two managed Search process terminations. The desktop regression smoke still passed. The standalone Windows Search executable served all 1,000 documents with Python off PATH, exposed live autocomplete and authenticated Search Console status, rejected a duplicate bind, and exited on stdin closure. A separate supervisor check left an unrelated listener untouched and connected after its exit. The Windows installer configuration stages the tested serving runtime and frontend and checks the packaged resources. Signed installer creation remains a release verification step. [Architecture](ARCHITECTURE.md) · [Search setup and packaging](search/README.md)

The supervisor stopped after four failed starts with an unavailable test executable and accepted a fresh budget on an explicit retry. After browser exit, port 8742 was free and the existing `.runtime/search/index.sqlite3` had the same SHA-256 as before testing. SQLite and FTS5 verification reported 1,000 documents across 30 hostnames. All 17 Node tests and 30 Python tests passed, along with lint, type checking and the two production frontend builds.

## Windows x64 internal candidate, 2026-12-21

Windows 10 build 19045, Node 24.20.0, Python 3.12.10 and Electron 45.6.1. Lint, typecheck, both Vite builds, 18 Node tests and 30 Python tests passed. Lucide directive warnings remain. Development and unpacked desktop, browser data, Shield with simulated scanning, branded provider and public HTTPS smoke passed. Search recovered from two forced crashes on repeat. Visible autocomplete timed out intermittently. Standalone private and live result captures passed. SQLite and FTS5 verified 1,000 documents on 30 hosts. Candidate service test passed with four separate starter entries. NSIS succeeded after explicit resource staging. No clean install, uninstall, update, Windows 11 or elevated Tor testing. [Full evidence and artifact hash](FINAL_COMPLETION_REPORT.md)

## 2026-12-21 ? Tor worker session integration (public browsing locked)

Windows 10 build 19045, Node 24.20.0, Electron 45.6.1. Browser commands now target an authenticated page worker and the ordinary window no longer creates a networked TorView. The worker uses a separate native ZOVIK window. The managed host retains process, WFP and listener polling beyond the diagnostic timeout. The Tor controller checks the SOCKS endpoint on each circuit poll.

Passed npm.cmd run lint, npm.cmd run typecheck, Electron TypeScript emit, four focused worker-channel unit tests, staging script parse and x64 C# host compilation. Local Electron tests passed with tests/tor-render-fixture.cjs --session (navigate, reload and forbidden path), tests/tor-page-client.cjs (browser client, local script and tracking attempts, TCP/UDP listener controls and pipe loss), and tests/tor-render-fixture.cjs --staged (copied worker modules and nonempty native frame). No UAC trials repeated. No public website rendered.

The new managed path has no provisioned production deployment. The review gate remains closed on both ends. Host polling leaves listener replacement and child startup races unresolved. Local listeners cannot establish packet containment for system DNS/DoH, STUN/WebRTC, UDP/QUIC or telemetry. The revised path still requires protected Windows testing, independent assessment and a live public onion rendering check. No installer generated.

## 2026-12-21 ? Managed worker deployment and socket ownership

Windows 10 x64 build 19045. Added a page deployment record, inventory check and WFP read-back. Managed pages now use a host-owned exclusive relay separate from Tor's ephemeral listener. The relay checks the connecting process image and job membership and checks the established upstream socket against the monitored daemon PID before forwarding. One deployment supports one simultaneous page relay.

Passed x64 .NET host compilation, tests/fixtures/TorRelayOwnership.cs (approved transfer, duplicate bind denial, replacement listener received zero bytes, same executable outside the job rejected), PowerShell syntax validation, 83-file payload inventory comparison, missing deployment refusal, targeted review-gate unit test, TypeScript build, typecheck and lint. No desktop/rendering tests repeated. No system settings, driver or WFP changes.

No active deployment. PowerShell reports Restricted, the staging script is unsigned, and the machine has no Npcap capture DLL. The socket tests do not prove prevention of arbitrary descendant egress before job polling, full protected worker behavior, host-crash handling or packet-level containment. SECURITY.md under Native Tor network experiment requires independent review for live development navigation. Public sites remain untested and locked.

## Personal Tor 0.3.0 preflight

Windows 10 x64, Node 24.20.0. Added a separate personal packaging configuration, profile root, native consent prompt and four-slot worker protocol. The personal configuration omits public handler registration and the public update channel. Standard packaging configuration and npm.cmd start were left unchanged.

Passed lint, typecheck, Electron TypeScript emit, x64 C# policy compilation, three personal protocol/containment tests and four worker-channel tests. The personal preflight verified the Tor bundle then rejected the empty protected deployment directory. No current verifier can establish inherited child network protection. All six v1 rules target one application image and job monitoring is periodic. The personal preflight rejects this design. The common worker review lock remains intact. No GUI or rendering tests, no public navigation, no installer and no system changes.

## Personal-only child containment | Windows 10 Pro 19045

Prepared the offline Windows Sandbox deployment in .runtime/tor-personal-offline-mMDLHW. Verified staged worker inventory, compiled both x64 C# entry points, linted the new staging script, parsed the generated configuration and checked its one read-only share and disabled network/redirections. The guest supervisor refused execution on the host. No prior successful rendering or WFP trials repeated. No guest, Windows feature installation, network policy change, review signoff or installer. Firmware virtualization is off and no hypervisor is active. See PERSONAL_TOR_CONTAINMENT.md for technical and review requirements.

## Personal navigation reassessment
Windows 10 x64. Clarified personal-only consent and warning text and documented the current policy distinction. Focused ESLint and npm.cmd run typecheck passed. No protected deployment was present. The existing process polling and executable-specific WFP rules do not enforce a pre-execution boundary for other images. No desktop, network or packaging runs. Live browsing remains locked.

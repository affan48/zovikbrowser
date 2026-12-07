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

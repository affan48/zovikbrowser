
# ZOVIK Browser architecture

The Electron main process owns one custom-framed Windows browser window. Its local React chrome loads built Vite assets in a dedicated in-memory session. The chrome has a sandboxed preload for validated commands and state updates. Each website tab has its own sandboxed native `WebContentsView` with no preload. Only the selected website view is attached to the window. The main process calculates view bounds for the toolbar, sidebar, browser panels and fullscreen.

- `src/main/window.ts` coordinates the chrome, command dispatch, native layout and keyboard events.
- `src/main/tab.ts` manages one website view, Chromium navigation history, metadata, loading and errors. Duplicate and reopen restore eligible URL history without serializing form state. Reopen history is bounded and lives in memory within its original workspace.
- `src/main/workspace.ts` manages the persistent normal session and a temporary private workspace. A private workspace uses a unique in-memory partition and shares it only across its own tabs. Its last tab waits for native view destruction before session cleanup.
- `src/main/commands.ts` validates operation names and payloads. `security.ts` owns network request filtering, popup and download policy. `permissions.ts` stores exact-origin, workspace-scoped permission choices.
- `src/main/preferences.ts` validates and atomically writes the theme, sidebar state, preset search engine and shortcuts. No private activity or permission choices are included in this file.
- `src/preload` exposes the shell bridge. `src/shared` defines its TypeScript contracts. `src/renderer` contains the original ZOVIK chrome, homepage, settings and site controls.
- `tests` checks deterministic policy and layout logic. The desktop smoke runner also drives actual Chromium views with a loopback fixture. A separate public smoke runner checks public HTTPS pages.

Project-local runtime profiles support source development. Packaged builds use Electron's per-user data location. Durable browsing history, SQLite-backed bookmarks, restart restoration, download quarantine and scanning, Tor workspace orchestration, update verification, and ZOVIK Shield remain planned work.

See the [Electron security guide](https://www.electronjs.org/docs/latest/tutorial/security), [WebContentsView API](https://www.electronjs.org/docs/latest/api/web-contents-view), [session API](https://www.electronjs.org/docs/latest/api/session), and [navigation history API](https://www.electronjs.org/docs/latest/api/navigation-history).

## ZOVIK Search service

The omnibox resolves addresses before dispatching search text. Independent ZOVIK Search is the default. Saved Google choices from before preference schema v4 migrate to ZOVIK Search because earlier profiles did not distinguish the default from an explicit choice. Direct provider queries are URL-encoded and rendered by an ordinary website WebContentsView. Bing, Brave Search, DuckDuckGo and manually operated ZOVIK Search remain selectable. Legacy ZOVIK preferences used the same value for default and explicit selections, so all pre-v3 ZOVIK selections migrate to Google. Users can reselect the local development provider in Settings.

- `search/zovik_search/crawler.py` schedules bounded internal, external, canonical and sitemap requests through Scrapy. Its custom handler delegates to the pinned HTTP transport in `transport.py`. The transport validates DNS answers and rechecks redirect and robots policy before each target is requested.
- `extract.py` produces plain text and metadata from HTML and parses announced sitemaps. The SQLite repository deduplicates content and transactionally maintains FTS5. Weighted BM25 boosts title and keywords, and the API paginates results with snippets.
- `jobs.py` stores seed schedules, queue leases and crawl reports. A separate worker process runs bounded crawls, while `api.py` serves queries and authenticates administrative operations.
- `search/ui` is a separate React and TypeScript frontend for the results and administration pages. `search/compose.yaml` defines the API and worker deployment with a shared local SQLite volume.

The document contract, index protocol and JSONL export establish the OpenSearch migration boundary. The migration plan and operational runbook are in [search/README.md](search/README.md).

## Phase 3A performance boundaries

A new tab is metadata until a native renderer is required. Tab suspension releases its renderer and stores eligible Chromium navigation entries in memory. Activation restores those entries in the original workspace. The main process coalesces chrome state messages and samples resource metrics for the lazy-loaded Performance Manager. A periodic safeguard checks the normal HTTP cache size. It leaves GPU acceleration, sandboxing and certificate verification enabled.

Electron main starts the local search-serving process on the exclusive `127.0.0.1:8742` listener and checks FastAPI and frontend readiness before local search navigation. It reuses a compatible running service, waits for a conflicting listener to clear, and caps automatic restart attempts. The owned process shuts down when its parent closes the inherited input pipe. Recovered search tabs reload their pending request, and an already loaded local search page retries interrupted queries with backoff. A configured HTTPS search origin remains available. Windows installer resources include the frozen serving runtime and separate search frontend. The user database stays outside the installer, and the crawler and import processes remain operator-started.

The worker persists its queue, reserved network budget and controls in SQLite. The index batches changes and preserves unchanged rows. The opt-in Common Crawl module streams bounded WARC ranges and maintains separate per-member checkpoints. See [SEARCH_SCALABILITY.md](SEARCH_SCALABILITY.md) and [DEPLOYMENT_PLAN.md](DEPLOYMENT_PLAN.md).

## Branded Search

The trusted React shell hosts the lazy-loaded ZOVIK Search page. Main routes search text to it when the configured provider is selected, and the existing address classifier still handles direct website navigation. The adapter interface exposes web results and optional suggestions. The Brave implementation calls the official Web Search and Autosuggest endpoints, and the existing sandboxed preload exposes only tab-scoped search and suggestion operations. The independent service and its data stay outside this path. See [Branded Search](BRANDED_SEARCH.md).

## Phase 5 local profiles and browser data

Normal browser profiles have per-root SQLite for browsing and Search history, bookmarks and folders, and normal window tab snapshots. Choose a named profile with npm start -- --profile=work. Electron preferences, Chromium storage and extension snapshots resolve within that directory. The main process uses bounded persisted records and lazy tab recovery. Library and Extensions are lazy shell panels. The memory maintenance pass skips process sampling when no background native renderer exists.

The extension manager uses Electron's persistent normal session. It reviews bounded unpacked content-script manifests and copies accepted files into the profile. Private sessions, the shell session and Tor have no extensions. See [account and sync configuration](ACCOUNT_SYNC.md) for the separate FastAPI gateway and Supabase schema.

## Phase 6 download and Shield boundaries

Normal download links are initiated from the trusted main-process context menu after explicit approval. The normal-session gate matches the pending item to the source tab, the source page URL and download URL chain. Shell and private sessions retain default denial. Download history is part of the existing profile SQLite database. Quarantine files live outside the renderer and third-party extensions do not get a ZOVIK download bridge. Scanning and export are separate, explicit actions.

Shield observes Chromium certificate decisions without overriding them. Its profiles change the download gate only. Site-data clearing is confirmed independently from history or bookmark deletion. Tab groups are bounded labels stored with normal window snapshots. See [Shield tests](SHIELD_TEST_REPORT.md) and [Tor security report](TOR_SECURITY_REPORT.md).

## Native Tor development workspace

The React shell exposes a separate Tor tab in development. The main process owns the signed Tor Expert Bundle pin, the authenticated control connection, SOCKS routing and session teardown. A separate sandboxed WebContentsView uses an in-memory session and strict request, permission and download policy. Normal browsing stays independent of the daemon and Tor session. Native public navigation remains locked while OS egress isolation is unverified, and packaged builds hide the experiment. ZMAIL and cloud synchronization are outside the active roadmap. The staged sync source remains archival. [Tor security report](TOR_SECURITY_REPORT.md)


## Internal Windows evaluation, 2026-12-21

Windows packaging generates a separate SQLite directory using search/build_starter.py. The packaging hook stages only the starter and checks the serving runtime and UI. ManagedSearch publishes the initial copy through an exclusive hard link in the user search directory. This needs a filesystem supporting hard links. Existing databases take precedence. Cold-start suggestions wait for readiness and recheck the current workspace and provider.

## Windows 0.2.0

Each shell registers handlers on its own WebContents IPC object. Normal windows share profile permissions, preferences and download routing. A private window has no BrowserData handle and uses a temporary partition. The installer provisions a separate 1,000-entry starter on first launch. Earlier four-entry build notes are historical.

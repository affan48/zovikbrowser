
# ZOVIK Browser architecture

The Electron main process owns one custom-framed Windows browser window. Its local React chrome loads built Vite assets in a dedicated in-memory session. The chrome has a sandboxed preload for validated commands and state updates. Each website tab has its own sandboxed native `WebContentsView` with no preload. Only the selected website view is attached to the window. The main process calculates view bounds for the toolbar, sidebar, browser panels and fullscreen.

- `src/main/window.ts` coordinates the chrome, command dispatch, native layout and keyboard events.
- `src/main/tab.ts` manages one website view, Chromium navigation history, metadata, loading and errors. Duplicate and reopen restore eligible URL history without serializing form state. Reopen history is bounded and lives in memory within its original workspace.
- `src/main/workspace.ts` manages the persistent normal session and a temporary private workspace. A private workspace uses a unique in-memory partition and shares it only across its own tabs. Its last tab waits for native view destruction before session cleanup.
- `src/main/commands.ts` validates operation names and payloads. `security.ts` owns network request filtering, popup and download policy. `permissions.ts` stores exact-origin, workspace-scoped permission choices.
- `src/main/preferences.ts` validates and atomically writes the theme, sidebar state, preset search engine and shortcuts. No private activity or permission choices are included in this file.
- `src/preload` exposes the shell bridge. `src/shared` defines its TypeScript contracts. `src/renderer` contains the original ZOVIK chrome, homepage, settings and site controls.
- `tests` checks deterministic policy and layout logic. The desktop smoke runner also drives actual Chromium views with a loopback fixture. A separate public smoke runner checks public HTTPS pages.

Project-local runtime profiles support source development. A Windows installer must move runtime data to the appropriate per-user location before release. Durable browsing history, SQLite-backed bookmarks, restart restoration, download quarantine and scanning, Tor workspace orchestration, update verification, and ZOVIK Shield remain planned work.

See the [Electron security guide](https://www.electronjs.org/docs/latest/tutorial/security), [WebContentsView API](https://www.electronjs.org/docs/latest/api/web-contents-view), [session API](https://www.electronjs.org/docs/latest/api/session), and [navigation history API](https://www.electronjs.org/docs/latest/api/navigation-history).

## ZOVIK Search service

The browser routes ordinary search text to ZOVIK Search by default. It navigates to the configured service in an ordinary website `WebContentsView`. The local endpoint is `http://127.0.0.1:8742/search`, and hosted instances use a configured HTTPS origin. Search text stays in the page fragment and the React client sends it in a same-origin API request body. A browser setting allows explicit opt-in to other engines.

- `search/zovik_search/crawler.py` schedules bounded internal, external, canonical and sitemap requests through Scrapy. Its custom handler delegates to the pinned HTTP transport in `transport.py`. The transport validates DNS answers and rechecks redirect and robots policy before each target is requested.
- `extract.py` produces plain text and metadata from HTML and parses announced sitemaps. The SQLite repository deduplicates content and transactionally maintains FTS5. Weighted BM25 boosts title and keywords, and the API paginates results with snippets.
- `jobs.py` stores seed schedules, queue leases and crawl reports. A separate worker process runs bounded crawls, while `api.py` serves queries and authenticates administrative operations.
- `search/ui` is a separate React and TypeScript frontend for the results and administration pages. `search/compose.yaml` defines the API and worker deployment with a shared local SQLite volume.

The document contract, index protocol and JSONL export establish the OpenSearch migration boundary. The migration plan and operational runbook are in [search/README.md](search/README.md).

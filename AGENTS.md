# ZOVIK Browser development rules

- Work in this project folder. Target Windows 10 and 11. Use Electron and Chromium, React, TypeScript, Vite, Tailwind CSS and Node.js. SQLite and Electron Builder enter scope when persistence and packaging are implemented.
- Keep main-process policy, the local React shell, the narrow preload bridge and remote WebContentsView instances separate. Use native views for websites.
- Require renderer sandboxing, context isolation, web security and disabled Node integration. Remote views must have no privileged preload or exposed APIs. Validate the IPC sender, top-level frame, exact origin or document URL, argument count and payload.
- Deny website permissions by default. Mediate navigation, popups, downloads and external protocol handling in main. Preserve certificate errors. Never automatically execute downloads.
- Use separate normal, private and Tor workspaces. Private storage must be ephemeral. Integrate official Tor Browser through an isolated workspace. Tor networking must fail closed, with no direct fallback or telemetry from Tor sessions.
- Require signed Windows distribution and verified signed updates. Keep signing secrets out of the project and reject invalid signatures and rollback attempts.
- Use official upstream documentation and compatible stable dependencies. Commit dependency lockfile changes with dependency updates. Do not bypass security protections to fix build or runtime errors.
- Run lint, type checking, unit tests and desktop tests before marking a change verified. Record the actual checks, results and environment in PROGRESS.md. Never present an unimplemented or untested security feature as working. Use functional controls and evidence-backed security indicators.


## ZOVIK Search

- Keep the search service modular under `search/`. Use Scrapy, FastAPI, SQLite FTS5, and the separate React and TypeScript frontend. Keep a replaceable index boundary for OpenSearch migration.
- ZOVIK Search is the browser default. Alternative providers require an explicit choice. Never forward failed searches or fabricate results.
- Limit ZOVIKBot to anonymous public HTTP and HTTPS. Revalidate discovered URLs and every redirect, verify DNS answers, and pin the socket to an approved numeric address. Keep TLS verification enabled. Deny private, special-purpose and onion destinations, credentials and nonstandard ports.
- Apply fail-closed robots handling, noindex, rate limits, crawl budgets and time and response-size limits. Do not execute received content. Index text and render snippets as text. Keep query logging off by default and protect administration with a locally configured secret.
- Verify crawl and indexing statistics from the persisted database. Use a small permitted public crawl and local fixtures for testing before increasing crawl scope. Keep runtime indexes, secrets, virtual environments and caches out of Git.

# ZOVIK Browser current state audit

December 14, 2026. The existing Git checkpoint is `daac7ad`. The working tree already contained browser, crawler, search UI and resource-management changes. The audit preserved that work. Git metadata is read-only in this session.

The desktop uses a trusted React shell with a narrow preload and sandboxed native Chromium views for websites. Standard settings persist, and private sessions are ephemeral. The working tree includes demand-start of the local Search API, lazy native views, tab suspension and a Performance Manager. The benchmark documents describe the previous run. This audit did not collect a new performance baseline. The environment exposes four logical processors. The operating-system memory query was denied.

The independent FastAPI service uses SQLite FTS5 at `.runtime/search/index.sqlite3` by default. Scrapy crawls through a bounded operator-managed worker. The browser's managed startup runs only the local API. The historical demonstration index had limited documentation coverage. The current index includes Dropteez and survives SQLite reopen. Both structural integrity and FTS5 synchronization passed. The index contains 48 documents across 18 distinct normalized hostnames.

| Query | Matches |
| --- | ---: |
| dropteez | 1 |
| dropteez.store | 1 |
| Python | 18 |
| software engineering | 4 |
| cyber security | 3 |
| JavaScript | 5 |
| online shopping | 2 |
| web development | 15 |
| network security | 5 |
| "online shopping" | 1 |
| javasc* | 5 |

Counts came directly from the persisted index via the search repository. Explicit quoted phrases now require adjacent tokens in order. A trailing asterisk enables prefix matching for terms of three or more characters. The new `verify-index` CLI command checks both SQLite storage and FTS5 postings.

Release work remains for the next UI pass, durable browsing data, permission expansion, download quarantine and scanner integration, Shield, verified official Tor Browser isolation, regional routing and signed Windows packaging and updates. The persisted corpus remains small.

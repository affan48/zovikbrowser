
# ZOVIK Search

ZOVIKBot indexes anonymous public HTML independently. FastAPI serves the React search page and queries the local SQLite FTS5 index. An index with no matches returns an empty result set. The service has no third-party search fallback.

### Start Search with ZOVIK Browser

Run `npm.cmd start` from the repository root after installing development dependencies. The browser starts FastAPI itself, using the repository's `.runtime/search-python` environment when present, and serves the existing `.runtime/search/index.sqlite3`. It waits for the local service before opening results, retries a crashed child with backoff, and reconnects pending Search tabs when the service returns. A healthy compatible local service can already be running. A different process on port 8742 is left alone. Electron starts only the serving API and does not run crawl jobs. Administrator access still uses `ZOVIK_ADMIN_TOKEN` or the local `admin-token.txt` saved beside the database.

For Windows installer builds on x64, install `search/requirements-package.txt` into the build environment and run `npm.cmd run build:windows-assets`. The Electron Builder resource manifest includes `search-backend/ZovikSearch.exe` and its runtime files, plus `search-ui`. The installed browser runs the executable without a Python installation or a console window. It uses the `search/index.sqlite3` data file under its application data directory. Runtime indexes are provisioned separately from the signed installer and survive installer updates. [PyInstaller packaging](https://pyinstaller.org/en/stable/operating-mode.html)

## Develop or operate the search service separately on Windows

Use Python 3.12, Node 24 and Windows PowerShell from the repository root. Build the search frontend independently of Electron.

```powershell
python -m venv .runtime\search-python
$zovikPython = '.runtime\search-python\Scripts\python.exe'
& $zovikPython -m pip install --cache-dir .runtime\pip-cache -r search\requirements-test.txt
$env:PYTHONPATH = Join-Path (Get-Location) 'search'
$env:PYTHONDONTWRITEBYTECODE = '1'
npm.cmd ci --cache .npm-cache
npm.cmd run build:search
& $zovikPython -m zovik_search.cli seed-demo
& $zovikPython -m zovik_search.cli queue
& $zovikPython -m zovik_search.cli worker --once --budget 42 --frontier 48
& $zovikPython -m zovik_search.cli stats
& $zovikPython -m zovik_search.cli serve
```

Open [ZOVIK Search](http://127.0.0.1:8742/) or use the browser omnibox. The API supports `POST /api/search` with JSON fields `q`, `page`, and `size`, and the corresponding `GET /api/search` query parameters. Search results include a title, URL and plain-text snippet. The browser and results UI use URL fragments and a request body so query text stays out of the page and API request URLs sent to the server.

Run a separate `python -m zovik_search.cli worker` process to handle explicitly queued jobs. Pass `--schedule` to that worker to opt in to recrawling due seeds. Set `ZOVIK_ADMIN_TOKEN` to a random secret of at least 24 characters before starting the HTTP service, then enter it at the [administration dashboard](http://127.0.0.1:8742/admin). Without a token the admin endpoints are disabled. The local verification server uses a development token in the ignored `.runtime/search/admin-token.txt` file. For a hosted deployment set the service's allowed host with `ZOVIK_SEARCH_ALLOWED_HOSTS` and set Electron's `ZOVIK_SEARCH_ORIGIN` to the corresponding HTTPS origin before launch.

### ZOVIK Search Console

At `/admin`, submit one URL or up to 200 URLs on separate lines. Web page submissions can discover internal links, while sitemap submissions accept XML URL sets, sitemap indexes, and bounded gzip-compressed sitemap files. Confirm that the submitted scope is permitted before queuing. The worker checks robots.txt, redirect destinations, DNS, and page indexing directives on each crawl. Submitted jobs stay within their approved origins, and optional page and sitemap prefix settings narrow that scope further.

The console shows real request counts, processed URLs, indexed writes, pages per minute, and recent failures. Retry failed URLs creates a new queued job for transient failures or requests deferred by crawl limits. Robots denials and certificate verification failures are excluded. The crawler honors Retry-After between jobs.

```powershell
& $zovikPython -m zovik_search.cli submit https://sqlite.org/fts5.html
& $zovikPython -m zovik_search.cli submit --file approved-urls.txt --discover
& $zovikPython -m zovik_search.cli submit --sitemap https://developer.mozilla.org/sitemap.xml
& $zovikPython -m zovik_search.cli worker --once --budget 100 --frontier 160
& $zovikPython -m zovik_search.cli retry 1
```

Set `ZOVIK_ADDITIVE_CRAWL=1` for an index expansion that preserves existing rows even when a new page duplicates a previously indexed canonical or a previously indexed URL becomes unavailable. Ordinary scheduled recrawls apply the existing update and removal policy. The crawler uses at most two concurrent requests, throttles within each host, and pauses under memory pressure. The default index limits are 1,000 documents, a 128 MiB SQLite main-file budget, and a 200 MB combined storage ceiling with headroom reserved for WAL and SQLite metadata.

```powershell
& $zovikPython -m unittest discover -s search/tests -v
npm.cmd run build
npm.cmd run test:search-browser
```

The browser search smoke test expects the demonstration index and running local service. Set `ZOVIK_ADMIN_TOKEN` in the test shell to exercise the dashboard login against the running service.

## Docker

From the repository root, set the administrator token in the invoking shell and build the two-service deployment.

```powershell
docker compose -f search/compose.yaml up --build -d
docker compose -f search/compose.yaml exec worker python -m zovik_search.cli seed-demo
docker compose -f search/compose.yaml exec worker python -m zovik_search.cli stats
```

The API binds to host loopback. Use docker compose --profile crawl to start the separate worker for explicitly queued jobs. Both services run as a non-root user and share a local named volume. Keep the SQLite volume on a filesystem that supports local WAL locking. Use a TLS reverse proxy for any externally accessible API, set explicit allowed hosts, restrict access to administrative endpoints, and disable proxy request logging for search. Enforce an independent network egress boundary for the worker before hosting it in a network that can route to sensitive services.

## OpenSearch migration

`Document` and `SearchIndex` define the storage boundary. A future adapter should keep SQLite in charge of seeds, crawl jobs and the prototype export, while serving search from a versioned OpenSearch index through an alias. Map normalized URL as a keyword and stable document ID. Store the title, keywords, description and body as analyzed text. Use OpenSearch BM25 with title and keyword boosts corresponding to the SQLite weights, and return the existing search response shape. Keep canonical and removal policy in the crawl layer. Apply upserts and deletions idempotently.

For an initial migration, pause the worker, stream `python -m zovik_search.cli export` into a bulk indexing job, compare counts and reference queries, then switch the read alias and resume indexing through the selected adapter. Use a durable change feed or outbox before any live dual-write migration. Keep document snippets as text at the API boundary. The prototype runs on SQLite and includes JSONL export. An OpenSearch cluster and production adapter are future work. [SQLite FTS5](https://sqlite.org/fts5.html)

## Phase 3A resource controls

Use the administration dashboard to pause, resume, or cancel a crawl. The worker remains a separate operator process. Run `seed-coverage` to enable the supplied coverage seeds, or use `queue --seed URL` to scope a job to an enabled seed. Read [the resource limits and Common Crawl importer instructions](../SEARCH_SCALABILITY.md) for bounded imports and deployment settings.

Use `python -m zovik_search.cli verify-index` with the search environment above to check SQLite and the FTS5 postings against the saved documents. It reports document and distinct normalized hostname counts. Quote words for exact phrase matching, or append an asterisk to a term of at least three characters for prefix matching.

Use `python -m zovik_search.cli seed-group development` to enable the development seeds without starting the worker. Other groups are `education`, `security`, and `commerce`. Set `--interval-hours` to change their recrawl interval. A subsequent job for the identical seed set prioritizes persisted URLs deferred by the previous job's request cap. The new job still applies the existing frontier and network limits and rechecks robots and destination policy before fetching.

Zero-result searches can offer an indexed spelling suggestion for a single ASCII brand or hostname. Suggestions are bounded to 4,096 distinct candidates and require a close match. The results page measures elapsed time from the search request through response parsing.

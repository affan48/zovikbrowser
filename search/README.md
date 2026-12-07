
# ZOVIK Search

ZOVIKBot indexes anonymous public HTML independently. FastAPI serves the React search page and queries the local SQLite FTS5 index. An index with no matches returns an empty result set. The service has no third-party search fallback.

## Run on Windows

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

Run a separate `python -m zovik_search.cli worker` process to handle queued jobs and due seeds. Set `ZOVIK_ADMIN_TOKEN` to a random secret of at least 24 characters before starting the HTTP service, then enter it at the [administration dashboard](http://127.0.0.1:8742/admin). Without a token the admin endpoints are disabled. The local verification server uses a development token in the ignored `.runtime/search/admin-token.txt` file. For a hosted deployment set the service's allowed host with `ZOVIK_SEARCH_ALLOWED_HOSTS` and set Electron's `ZOVIK_SEARCH_ORIGIN` to the corresponding HTTPS origin before launch.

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

The worker schedules enabled seeds and the API binds to host loopback. Both services run as a non-root user and share a local named volume. Keep the SQLite volume on a filesystem that supports local WAL locking. Use a TLS reverse proxy for any externally accessible API, set explicit allowed hosts, restrict access to administrative endpoints, and disable proxy request logging for search. Enforce an independent network egress boundary for the worker before hosting it in a network that can route to sensitive services.

## OpenSearch migration

`Document` and `SearchIndex` define the storage boundary. A future adapter should keep SQLite in charge of seeds, crawl jobs and the prototype export, while serving search from a versioned OpenSearch index through an alias. Map normalized URL as a keyword and stable document ID. Store the title, keywords, description and body as analyzed text. Use OpenSearch BM25 with title and keyword boosts corresponding to the SQLite weights, and return the existing search response shape. Keep canonical and removal policy in the crawl layer. Apply upserts and deletions idempotently.

For an initial migration, pause the worker, stream `python -m zovik_search.cli export` into a bulk indexing job, compare counts and reference queries, then switch the read alias and resume indexing through the selected adapter. Use a durable change feed or outbox before any live dual-write migration. Keep document snippets as text at the API boundary. The prototype runs on SQLite and includes JSONL export. An OpenSearch cluster and production adapter are future work. [SQLite FTS5](https://sqlite.org/fts5.html)

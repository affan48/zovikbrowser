
# Phase 3A search scalability

ZOVIK Search remains the default provider and SQLite FTS5 remains the only required index. The native browser launches the local web/API service on demand in a development checkout, or opens the configured HTTPS origin. The API process does not crawl. Crawling and optional archive imports run as separate operator commands.

## Resource boundaries

| Setting | Default |
| --- | ---: |
| Indexed documents | 10,000 |
| SQLite main database budget | 128 MiB |
| Crawler concurrency | 2 |
| Worker network budget | 48 requests per job |
| Worker queued URLs | 64 per job |
| Per-host scheduled URLs | 14 per job |
| Per-host network requests | 30 per job |
| Minimum interval per host | 1 second, increased by robots or Retry-After |
| Request deadline | 12 seconds |
| Decoded crawler response limit | 1.5 MB |
| Indexed body text limit | 140,000 characters |
| Archive verification batch | 3 members by default, at most 24 per invocation |
| Archive member size | 2 MiB compressed, 3 MiB expanded |

Crawl capacity is configurable via `ZOVIK_CRAWL_CONCURRENCY` (2–4), `ZOVIK_HOST_FRONTIER`, `ZOVIK_HOST_REQUESTS`, `ZOVIK_REQUEST_SECONDS`, `ZOVIK_RESPONSE_BYTES`, and the worker's `--budget` and `--frontier` arguments. Index writes honor `ZOVIK_MAX_DOCUMENTS`, `ZOVIK_INDEX_STORAGE_MIB`, and `ZOVIK_DOCUMENT_CHARS`. Main-database limits and passive WAL checkpoints constrain index growth. WAL bytes may temporarily exceed the main-file budget when long readers hold snapshots. Transfer limits are application payload limits.

Per-host serialization preserves crawl pacing when different hosts are fetched concurrently. The worker waits between requests under CPU or memory pressure, then pauses the persisted job if pressure persists. Archive import checks resource pressure between records. The crawler's database deduplicates content, batches writes, skips unchanged index rows, and resumes pending URLs from durable job checkpoints. Transient network errors have a limited retry. Policy and certificate failures are terminal for that attempt. Pause and cancellation take effect at request boundaries. Scheduled recrawls use existing seed intervals and intentionally keep a small crawl frontier. They fetch public documents again rather than using conditional HTTP validators.

Exact normalized domain and brand matches are ranked first for matching indexed documents. Other matches use FTS5 BM25 with title and keyword weighting. Pagination uses stable URL tie-breaks and bounded inputs. The service keeps at most 64 opt-in result entries for eight seconds. Private workspace requests cannot opt in. The UI aborts requests on navigation and times them out after ten seconds. An empty result, inaccessible seed, prohibited seed and unavailable service have distinct states when an applicable diagnostic exists.

## Controlled Common Crawl imports

The importer is disabled unless `ZOVIK_ENABLE_CC_IMPORT=1`. It uses the official CDX catalog and HTTPS WARC member ranges for the selected archive, domain and optional exact URL and topic. It validates archive paths, range and expanded sizes, checks live robots for ZOVIKBot and CCBot, rejects archived noindex or authenticated content, and indexes sanitized HTML through the normal deduplication path. The operator must explicitly confirm rights and policy. It records per-member outcomes for resuming and supports operator pause, resume and cancel commands against the same archive, domain, URL and topic selection.

```powershell
$env:ZOVIK_ENABLE_CC_IMPORT = '1'
& $zovikPython -m zovik_search.commoncrawl discover
& $zovikPython -m zovik_search.commoncrawl import --archive CC-MAIN-2026-47 --domain sqlite.org --records 1 --confirm-rights
```

Use the `pause`, `resume` or `cancel` subcommand with the same filters to control the import. Resume then rerun `import` to continue the selected CDX slice. WET is outside the prototype because it omits original HTTP indexing directives and HTML metadata. This importer is for bounded, operator-selected samples. [Common Crawl catalog and data formats](https://commoncrawl.org/get-started)

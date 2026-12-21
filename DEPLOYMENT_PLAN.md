
# Phase 3A deployment plan

## Desktop

Ship the Electron browser independently. Use the trusted settings panel or `ZOVIK_SEARCH_ORIGIN` to configure the HTTPS ZOVIK Search origin. The browser uses the existing website renderer and opens an offline error with a retry action when its local service is unavailable. Development may use `127.0.0.1:8742` and optionally launch the local Python API when opening search. A packaged build should ship neither Python nor the crawler, archive tooling, or indexes. Keep Google and other alternatives opt-in.

## Search API and worker

Run the API and crawler on separate process roles. The existing Compose configuration supports a prototype colocated deployment with a local SQLite volume. Use a dedicated host or container boundary for outbound crawling, network egress restrictions, and a trusted DNS resolver. Set a browser-facing HTTPS origin and explicit allowed hosts. Keep query and request-body logging disabled by default. The public endpoint requires no account. Restrict administration to a protected network or gateway and inject the administrator secret outside source control.

Run one crawl worker per SQLite job store and use quotas for scheduled crawling, import and indexing. Back up the database consistently with SQLite's backup mechanism or after checkpointing and stopping writers. Review pressure pauses, robots decisions, queue exhaustion and query latency before granting more resources. Keep SQLite on a local filesystem that supports WAL locks. For independently scaled API nodes, replicate a consistent read-only snapshot or move search reads to a dedicated index service.

## Distributed migration

Keep seeds, controls and crawl checkpoints on the indexing side. Export the SQLite corpus to versioned indexes with stable normalized URL IDs. Compare document counts, no-result behavior, exact brand/domain rankings, snippets and relevance on reference queries. Introduce a durable feed for upserts and removals before moving writes. Switch a read alias after validation, retain the prior alias for rollback, and preserve the public API and the same privacy rules. OpenSearch remains an optional future deployment target. No cloud infrastructure was purchased or deployed for Phase 3A. [Existing Search migration boundary](search/README.md)

## Desktop packaging allowlist

The Windows Electron Builder configuration stages the compiled desktop UI and main process. The packaged application uses Electron's per-user data directory. The independent Search UI, crawler source, Python environment and SQLite data are outside the payload allowlist. The configuration requires Windows code signing. Building and verifying a signed installer and securing automatic updates remain release work.


## Internal Windows evaluation, 2026-12-21

The internal x64 installer uses a four-entry directory independent of the operator database. No centralized service or update host was deployed. Review [installation](INSTALLATION_GUIDE.md) and [update requirements](UPDATE_GUIDE.md) before staging.

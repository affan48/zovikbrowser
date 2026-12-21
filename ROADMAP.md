
# ZOVIK Browser roadmap

Commercial release target is December 23, 2026, subject to release verification on Windows 10 and 11.

1. Establish a single-view normal browser with secure process configuration, URL navigation and repeatable verification. Accepted at checkpoint `0a037f9`.
2. Build the production-oriented browser chrome with multiple native tabs, per-tab navigation history and reopen, a configurable omnibox, private sessions, homepage shortcuts, settings, and permission controls. Phase 2 implementation and verification are recorded in PROGRESS.md.
3. Add durable bookmarks, browsing history and session restoration using SQLite. Implement downloads with quarantine and malware scanning, security controls and ZOVIK Shield with evidence-backed status.
4. Integrate the official Tor Expert Bundle with native ZOVIK tabs. Keep the workspace experimental until Windows egress isolation, failure and leak testing, and independent review are complete.
5. Build the Windows installer with Electron Builder, sign release artifacts, verify signed updates, and run installation, upgrade and regression checks across supported Windows versions.

## Search requirement update

Independent ZOVIK Search is the browser default and runs as a separately started service. The working prototype uses its own public crawler, SQLite FTS5 index, search API, results interface and crawl administration. Use the bounded prototype to validate retrieval and operations before broadening coverage.

Later search work includes production egress controls, index retention and freshness policies, relevance evaluation on a larger test corpus, and an OpenSearch deployment with an independently verified migration. See [search/README.md](search/README.md).

## Phase 3A

Phase 3A optimizes tab lifetime, introduces the Performance Manager, and separates the desktop from manually operated local or configured HTTPS search. SQLite remains the local index. Crawl checkpoints, resource limits, and bounded Common Crawl imports support development-scale coverage. Windows 11, representative low-memory workloads, production egress controls and hosted deployment still require release validation. The next phase remains outside this implementation.

## Scope

ZMAIL and cloud synchronization are outside active development.


## Internal Windows evaluation, 2026-12-21

Next release gates include repeated cold-start tests, independent window and profile management, trusted signing and update delivery, disaster recovery, scanner integration and clean Windows installation testing. See the [release checklist](RELEASE_CHECKLIST.md).


# ZOVIK Browser roadmap

Commercial release target is December 23, 2026, subject to release verification on Windows 10 and 11.

1. Establish a single-view normal browser with secure process configuration, URL navigation and repeatable verification. Accepted at checkpoint `0a037f9`.
2. Build the production-oriented browser chrome with multiple native tabs, per-tab navigation history and reopen, a configurable omnibox, private sessions, homepage shortcuts, settings, and permission controls. Phase 2 implementation and verification are recorded in PROGRESS.md.
3. Add durable bookmarks, browsing history and session restoration using SQLite. Implement downloads with quarantine and malware scanning, security controls and ZOVIK Shield with evidence-backed status.
4. Integrate official Tor Browser in an isolated workspace with onion support, fail-closed network routing and zero workspace telemetry. Verify failure paths and leakage boundaries.
5. Build the Windows installer with Electron Builder, sign release artifacts, verify signed updates, and run installation, upgrade and regression checks across supported Windows versions.

## Search requirement update

ZOVIK Search is a release dependency and the browser's default provider. The working prototype uses its own public crawler, SQLite FTS5 index, search API, results interface and crawl administration. Use the bounded prototype to validate retrieval and operations before broadening coverage.

Later search work includes production egress controls, index retention and freshness policies, relevance evaluation on a larger test corpus, and an OpenSearch deployment with an independently verified migration. See [search/README.md](search/README.md).

# 0.3.0 starter

754 text records include 285 existing Creative Commons records, 195 Python documentation records, 195 PostgreSQL documentation records and 79 selected SQLite documentation records. 246 remaining links use URL-derived entries. Python and PostgreSQL notices are packaged in resources/search-licenses. Sources include [Python terms](https://docs.python.org/3/license.html), [PostgreSQL documentation notice](https://www.postgresql.org/docs/current/legalnotice.html) and [SQLite dedication](https://sqlite.org/copyright.html). The operator index remains unchanged. Pre-existing user indexes retain their previous contents.

---

# 0.2.0 starter

The development index at .runtime/search/index.sqlite3 stayed unchanged with SHA-256 846970A0C12EBAA3A17DB0D7B72F54B52E7C595369A75B6758AC7BF765A705A4. The separate starter is 4,415,488 bytes. It uses 285 texts with recorded Creative Commons attribution and 715 directory entries derived only from public HTTPS URLs. No operator tables, jobs or secrets were copied. Redistribution review is still required before public release. The original 1,000 full records remain in the development database.

---

﻿# ZOVIK Search indexing report

December 14, 2026. The starting local index held 48 documents and 18 distinct normalized hostnames. The final SQLite and FTS5 checks returned 84 documents across 23 hostnames. The main database file measured 2,678,784 bytes.

| Crawl | Network requests | Pages fetched | Sitemap responses | Documents after crawl |
| --- | ---: | ---: | ---: | ---: |
| Sandbox attempt | 6 | 0 | 0 | 48 |
| Public crawl 5 | 60 | 30 | 2 | 65 |
| Public crawl 6 | 60 | 40 | 1 | 84 |

The public jobs used MDN, Python.org and Wikipedia's computer security article as seeds. They followed internal and external links and announced sitemaps under the existing crawler checks. Crawl 6 carried forward 48 URLs deferred by crawl 5. Robots denials, HTTP errors and ineligible pages were recorded. Crawl 6 reached its request cap with 45 requests deferred. The database count includes deduplication and removals. It measures persisted documents independently of write events.

| Query | Matches |
| --- | ---: |
| dropteez | 1 |
| dropteez.store | 1 |
| dropteezx | 0, suggested dropteez |
| Python | 30 |
| software engineering | 8 |
| cyber security | 4 |
| JavaScript | 7 |
| online shopping | 2 |
| web development | 21 |
| network security | 6 |

SQLite FTS5 remains the local backend. The default document cap is configurable through ZOVIK_MAX_DOCUMENTS and defaults to 10,000. This run exercised the local corpus at 84 documents. The 1,000-document coverage target and a 10,000-document load test remain open. Existing optional Common Crawl support was left intact and no archive was imported in this run.

## December 15 restoration and Common Crawl attempt

The persisted database passed SQLite and FTS5 integrity checks with **84 documents across 23 normalized hostnames**. The database measured **2,678,784 bytes** after reopen. It retained the existing Dropteez match. Thirty loopback search requests against the separately running API had a 30.99 ms median and 51.38 ms p95.

The Common Crawl catalog identified CC-MAIN-2026-47 as the latest collection. Three Wikimedia domain queries and three exact URL retries timed out in the collection's CDX index endpoint before returning records. A final instrumented exact Pakistan article lookup timed out in 10.016 seconds with peak working set 52.28 MiB. It processed zero records, downloaded zero WARC bytes and added zero documents. Wikimedia candidates were restricted to article URLs carrying an archived CC BY-SA 4.0 link, with live robots checks and result attribution. No records from the other candidates were imported. Their per-record rights and availability were not established in this run. [Common Crawl catalog](https://index.commoncrawl.org/collinfo.json) [Wikimedia terms](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use)

| Typed prefix | Actual suggestion or outcome | Loopback request |
| --- | --- | ---: |
| drop | dropteez | 57 ms |
| pyth | python | 9 ms |
| cyber | Cybersecurity and privacy | 9 ms |
| soft | Python Software Foundation | 9 ms |
| shop | Online shopping | 23 ms |
| face | No indexed suggestion | 9 ms |
| you | Customize Copilot for your project | 9 ms |

The writer caps the index at 1,000 documents and the crawler uses two concurrent requests. The importer checks free disk and process working set between records, bounds successful WARC bytes to 32 MiB per invocation, and keeps the existing download and expansion limits per record. This run did not reach 1,000 documents, qualify the other requested sources, or exercise sustained indexing under load. WET ingestion, language detection, browsing history suggestions, result domain diversification and full import dashboard controls remain open.

## Phase 5 retry

The authorized CC-MAIN-2026-47 Wikimedia retry included seven exact article lookups and three bounded article-prefix attempts. One exact lookup fetched a 479,829-byte WARC range and its record failed validation. HTTP 404 or read timeouts blocked the other lookups. No records were accepted. Peak measured importer working set was 56.88 MiB. The verified persisted index remains 84 documents across 23 hostnames and 2,678,784 bytes.

## Phase 6 archive diagnosis and scoped crawl

The previous Pakistan WARC member had a recorded generic validation exception and its bytes were not retained. This phase did not refetch that rejected member. Archive diagnostics now distinguish invalid range headers, expanded WARC and decoded HTML size failures, and transport failures. Metadata timeouts receive one bounded retry. Rejected archive members do not receive a retry. A new exact Data_structure lookup in CC-MAIN-2026-47 timed out on both metadata attempts, took 20.56 seconds, peaked at 52.06 MiB, and downloaded no WARC bytes.

Two manually started ZOVIKBot jobs crawled SQLite public-domain documentation using explicit page scope, two-request concurrency and the existing robots and transport controls. Job 7 fetched three pages in four requests and indexed one. Job 8 fetched 14 pages in 16 requests and indexed 13. The persisted index passed SQLite and FTS5 integrity with **98 documents across 23 normalized hostnames** and a **3,313,664-byte** main database. The 1,000-document target remains open. [SQLite public-domain policy](https://sqlite.org/copyright.html)

## December 16 live index expansion

The working database is `.runtime\search\index.sqlite3`. The starting corpus contained 98 documents across 23 hostnames. A consistent SQLite backup captured the starting rows. Expansion used additive writes, so a new duplicate, canonical hint, or unavailable URL could not replace a previously indexed row.

Jobs included a manually submitted SQLite documentation seed with internal discovery, batches of exact public documentation URLs, and MDN's XML sitemap index and gzip-compressed English sitemap. Job 9 added 31 SQLite documents in 39 requests. The successful sitemap job added 37 documents in 40 requests and recorded four URLs deferred by the request budget. The initial sitemap fetch rejected a compressed HTTP response before support for bounded sitemap gzip decoding was applied. One early bulk job exited with a callback error after committing 121 pages. Later jobs continued from the durable queue. [SQLite copyright policy](https://sqlite.org/copyright.html) · [MDN robots policy](https://developer.mozilla.org/robots.txt) · [MDN licensing](https://developer.mozilla.org/en-US/docs/MDN/Writing_guidelines/Attrib_copyright_license)

The indexed additions include technology documentation, educational and scientific research by Pakistani institutions, and general information about Pakistan from the OpenStreetMap Wiki. Four licensed journal landing pages from NUST, IoBM and the University of Central Punjab passed the per-page Creative Commons and author checks. The crawl used the public HTML landing pages and did not fetch the papers' PDFs. [NUST publication policies](https://njns.nust.edu.pk/index.php/njns/njns-policies) · [IoBM open access policy](https://journals.iobm.edu.pk/index.php/pjets/open-access-policy) · [UCP publication license](https://ojs.ucp.edu.pk/index.php/ucpjst/Lic) · [OpenStreetMap Wiki license](https://wiki.openstreetmap.org/wiki/Wiki_content_license)

The ZOVIK Search Console uses the existing bearer-token gate. It submits individual or bulk URLs, imports sitemaps, retries eligible failures, and shows persisted crawl progress, recent pages, indexed hostnames, database storage, and indexing speed. Scheduled seed recrawls still require an operator-started worker with `--schedule`. Search and autocomplete continue to use the local SQLite FTS5 index and require no search-provider API.

The deferred sitemap retry processed all four URLs in five requests. Each already matched an indexed page from earlier bulk jobs, so the retry added no duplicate documents. The separate business submission indexed the FTC's online-selling guidance. The SBA candidate could not be reached from the crawler because DNS resolution failed. Django documentation requests failed certificate verification and were excluded. [FTC website policy](https://www.ftc.gov/policy-notices/website-policy) · [FTC online-selling guidance](https://www.ftc.gov/business-guidance/resources/selling-internet-prompt-delivery-rules)

The Electron Search Console smoke verified the login screen, actual counts after authentication, recent pages, the URL submission form and crawl progress. The separate ZOVIK Browser smoke verified the independent default, live omnibox suggestions, and the retained Dropteez result. The Python suite passed 30 tests, including the persistent submission and retry queue, gzip sitemap bounds, additive writes, robots rules, DNS pinning and SQLite integrity. The search frontend build, type checking and linting passed.

### Verified final index

| Metric | Result |
| --- | ---: |
| Persisted documents | 1,000 |
| New public web pages | 902 |
| Original rows unchanged in a full row comparison | 98 of 98 |
| Distinct normalized hostnames | 30 |
| SQLite storage after shutdown and integrity check | 22,654,976 bytes |
| Largest reported crawler peak working set | 97.98 MiB |
| Uncached loopback search median, 60 requests | 12.18 ms |
| Uncached loopback search p95, 60 requests | 80.04 ms |

SQLite and FTS5 integrity checks passed after reopening the database. The crawler stopped at 1,000. Jobs 15 through 17 remain in the durable queue, and the expansion worker exited. The final batch added 62 pages, reached the document cap, and did not fetch its remaining deferred URLs. The largest observed working set above comes from a completed worker's actual peak counter. No WAL or SHM file remained after the final idle verification.

| Added source | New pages |
| --- | ---: |
| MDN | 279 |
| SQLite | 225 |
| Python documentation | 195 |
| PostgreSQL documentation | 195 |
| NUST Journal of Natural Sciences | 2 |
| OpenStreetMap Wiki | 2 |
| IoBM, UCP, FTC Consumer Advice, and FTC Business Guidance | 1 each |

Live HTTP search found the new PostgreSQL page for `external projects` and the new NUST page for `Peshawar Zoo mugger`. Live autocomplete returned those titles for `external projects` and `winter ambient`. The original `dropteez` result and `drop` suggestion still worked. A separate scheduled-worker test indexed an official SQLite documentation page in a disposable database, fetched the same page when its seed became due, recorded it as unchanged, and advanced the next due time by the configured 24 hours.


## Internal Windows evaluation, 2026-12-21

SQLite integrity and FTS5 consistency checks returned 1,000 documents and 30 distinct hosts. Development index SHA-256 was 846970A0C12EBAA3A17DB0D7B72F54B52E7C595369A75B6758AC7BF765A705A4. No crawl or import was requested by the build. The internal package uses four original directory entries. A disposable packaged-service check verified the document count and a Python documentation result.

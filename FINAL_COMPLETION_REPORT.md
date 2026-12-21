# ZOVIK Browser 0.3.0 | Internal Windows evaluation

[Unsigned x64 installer](release/0.3.0/ZOVIK-Internal-Unsigned-0.3.0-x64.exe) | 143,324,173 bytes

SHA-256 29ED52086BF5F420AB9B861372D6BFD5B2D25DD0D33FCD260DFB7DFCD4CFE8CA

Use Settings for profile management and Windows Default Apps. Use Shield on an HTTPS website for manually saved credentials and explicit fill. Public onion navigation remains disabled. [Checks](PROGRESS.md) | [Limitations](KNOWN_LIMITATIONS.md)

---

# ZOVIK 0.2.0 | Windows 10 x64 | 2026-12-21

**Unsigned internal build.** [Installer](./release/0.2.0/ZOVIK-Internal-Unsigned-0.2.0-x64.exe) | 139,336,960 bytes | SHA-256 DDC39B274F25BC675AD2A3B88A1993F855BEE74ACB497031575D2B5A9D5FA273

Normal and private windows, window-specific IPC, temporary sessions, independent private preferences, search readiness and suggestions, Shield policies and update controls were changed. Ctrl+N opens a new window. Ctrl+Shift+N opens a private window. Ctrl+P opens printing. Ctrl+Shift+R bypasses cache. F12 targets normal website content only. The first normal window owns persisted session state.

[Verification](PROGRESS.md) | [Limits](KNOWN_LIMITATIONS.md) | [Tor evidence](TOR_SECURITY_REPORT.md) | [Updates](UPDATE_GUIDE.md)

The packaged executable was launched from win-unpacked with fresh user data. Search started and exposed 1,000 entries. Clean NSIS installation, uninstallation and upgrades remain untested.

---

﻿# Windows evaluation report, 2026-12-21

**Internal testing only. Production release blocked.** See the [module checklist](RELEASE_CHECKLIST.md) and [limitations](KNOWN_LIMITATIONS.md). The review covered repository inventory, marker scans and selected implementation paths. A comprehensive line-by-line audit and full feature implementation remain incomplete.

## Artifact

Use only the candidate at `release\candidate\ZOVIK-Internal-Unsigned-0.1.0-x64.exe`. The file directly under release is an earlier build. The unsigned candidate measures 137,468,704 bytes. SHA-256 is `9106B84A06C4353CA0FC413528A8AE1160F32B02781FED07D0FA305AD8FF1312`.

Electron Builder 26.18.0 staged the installed Electron 45.6.1 Windows distribution. The packaging process received EPERM reading the starter. The workspace ran the same afterPack hook successfully, moved the unused Electron default application out of staging and checked the packaged Search runtime. NSIS completed with `npm.cmd run package:internal -- --prepackaged release/candidate/win-unpacked --config.directories.output=release/candidate`. The candidate uses the existing packaged serving runtime. A fresh build from a clean checkout remains unverified. Later smoke harness timing and screenshot changes are source-only.

## Test evidence

Windows 10 x64 build 19045, Node 24.20.0, npm 11.19.0, Python 3.12.10. Logs are local under .runtime.

| Check | Result |
| --- | --- |
| npm.cmd run lint, npm.cmd run typecheck | Passed |
| npm.cmd test | 18 passed including first-run database preservation |
| Python unittest discovery with PYTHONPATH set to search | 30 passed. The first invocation lacked the module path |
| npm.cmd run build and build:search | Passed with Lucide use-client bundling warnings |
| Development and unpacked candidate desktop smoke | Passed tab lifecycle, isolation, cleanup, resize, fullscreen, navigation, suspension and restoration checks |
| Browser data, branded search and Shield desktop tests | Passed fixture checks for persistence, extensions, private isolation and quarantine with a mocked scanner |
| Public HTTPS | Example, Wikipedia and Google rendered |
| npm.cmd start -- --zovik-search-smoke --zovik-search-lifecycle | Passed on repeat with four live queries and recovery after two owned process crashes. Earlier runs timed out |
| Visible omnibox automation | Failed intermittently waiting for Dropteez suggestions. Separate native results and private workspace captures passed. Cold-start readiness handling was changed but reliability remains unresolved |
| node scripts/test-packaged-search.mjs release/candidate/win-unpacked/resources | Passed with a temporary directory, four starter entries and a live Python result |
| Existing index | SQLite and FTS5 passed for 1,000 documents across 30 hosts. SHA-256 unchanged. See [index report](SEARCH_INDEXING_REPORT.md) |

The developer launcher remains `npm.cmd start`. Clear ELECTRON_RUN_AS_NODE when running Electron directly. Development screenshots are [new tab](.runtime/smoke/phase-two-preview.png), [private workspace](.runtime/private-workspace.png) and [Python results](.runtime/python-results.png). The results show the development database.

Windows 11, clean installation and removal, upgrade testing, signed updates, elevated Tor checks, real scanner validation, full performance benchmarks and broader website and Console workflows were not verified. No production release was published.

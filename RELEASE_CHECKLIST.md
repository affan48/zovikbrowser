# 0.3.0

Hold public release. Review [remaining gates](KNOWN_LIMITATIONS.md) and [verification](PROGRESS.md). Entries below refer to earlier versions.

---

# 0.2.0 release status

Internal evaluation only. See the [current checks](PROGRESS.md) and [unresolved items](KNOWN_LIMITATIONS.md). The following checklist is historical.

---

# Release checklist for 0.1.0

A checked item describes only the listed test. Open rows block claims of completion.

| Area | Evidence or next check | Status |
| --- | --- | --- |
| Source review | Project inventory, marker scan, focused review of startup, packaging, Search, workspace and test paths. Complete file-by-file and dependency review remains | Partial |
| Normal browsing | Local navigation, metadata, tab lifecycle and HTTPS smoke on Example, Wikipedia and Google | Partial |
| Multiwindow and groups | Implement and exercise multiple windows, groups and drag ordering | Open |
| Private | Storage cleanup and separation passed. Test private windows, restart and logins | Partial |
| Search | Live development queries and two recoveries passed. Recheck on installed build | Partial |
| Console | Python fixtures and local index integrity. Exercise live submission, scheduling, cancellation and resource limits end to end | Partial |
| New tab | Fresh screenshot. Check customization, keyboard access, themes and scaling | Partial |
| Profiles and Library | Persistence, folders, pinning and recovery tested. Verify multiple profiles and all import, export and destructive operations | Partial |
| Credentials | Keep disabled pending a reviewed implementation | Open |
| Downloads | Quarantine, hash, pause, resume, cancellation and simulated scanner passed. Test Defender and interrupted transfers | Partial |
| Extensions | Fixture execution and private isolation passed. Verify lifecycle, reviews, popups and supported APIs | Partial |
| Shield | Site data and connection smoke passed. Verify permissions and policy combinations | Partial |
| Tor | Public onion access remains gated. No elevated testing | Paused |
| Settings and UI | Verify every exposed action and accessibility at multiple DPI settings | Open |
| Performance | Suspension smoke passed. Repeat full baseline matrix | Partial |
| Signing and updates | Require trusted publisher, HTTPS staging feed and verified upgrade and rollback rejection | Open |
| Installer | Test fresh install, shortcuts, bundled service, restart and uninstall on clean Windows 10 and 11 | Open |
| Data safety | Test interrupted writes, recovery from corrupt databases and upgrades with populated profiles | Open |
| Release decision | Hold public distribution | Blocked |

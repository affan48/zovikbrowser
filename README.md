# ZOVIK Browser

Windows x64 internal evaluation build. Review [release evidence](FINAL_COMPLETION_REPORT.md) and [limitations](KNOWN_LIMITATIONS.md) before testing.

Use Node 24, npm.cmd ci and the [Search setup](search/README.md) to provision .runtime/search-python. Launch with `npm.cmd start`. The launcher builds stale assets and supervises loopback Search. Use `npm.cmd start -- --profile=lab` for a separate development profile. Ctrl+N opens a normal window. Ctrl+Shift+N opens a separate private window.

See the [installation guide](INSTALLATION_GUIDE.md), [architecture](ARCHITECTURE.md), [security policy](SECURITY.md), [release checklist](RELEASE_CHECKLIST.md) and [update guide](UPDATE_GUIDE.md).
# zovikbrowser

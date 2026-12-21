# 0.3.0 release limitations

- Unsigned internal build. No hosted or signed update test. Windows 11, clean setup, upgrade, uninstall, default-app selection and a live OS link handoff remain unverified.
- Public onion browsing stays disabled. The protected worker rendered a fixed local page only. See [evidence](TOR_SECURITY_REPORT.md).
- Profile switching restarts the browser. Archive keeps data on disk. Only the primary window has session restoration. A guest window uses private browsing.
- Login storage requires Windows protected storage. No independent Windows Hello prompt, unattended capture, automatic submission, address filling or cross-origin iframe filling. Website scripts can read credentials once filled. Use only on trusted pages.
- The starter uses 754 attributed texts and 246 URL-derived entries. Existing user indexes are never replaced. The 1,000-row operator limit still applies. Redistribution review remains required before public release.
- The local Search service does not authenticate a pre-existing listener. Full interface, media, real account, scanner and performance coverage is incomplete.

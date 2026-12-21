# 0.3.0 signed-channel requirements

Use a dedicated HTTPS directory ending in a slash. The publisher DN and signing keys must come from the release environment. Only a stable, newer ZOVIK-Setup-VERSION-x64.exe with a SHA-512 digest is eligible. Digest, signature, certificate subject and signed product version are checked before restart. The unsigned build has no feed. Two negative-path tests used a simulated updater. A trusted hosted release and real two-version upgrade test are still outstanding.

---

# Signed Windows release configuration

The 0.2.0 unsigned build has no automatic feed. Settings displays that state. Do not distribute it as an update.

For a separate production build, supply ZOVIK_UPDATE_FEED as a dedicated HTTPS base URL and ZOVIK_PUBLISHER_DN as the full certificate subject starting with CN=. Provision Windows signing credentials outside the project. Run npm.cmd run package:signed after building the assets. The signed configuration requires code signing. Publishing is manual. Host latest.yml, the matching x64 NSIS EXE and block map on the same origin.

The signed path uses electron-updater 6.8.11, checks after startup and every six hours, disables prereleases and downgrades and requires manual download and restart. It checks SHA-512, expected publisher, Authenticode status and product version before installation. Verify the exact publisher and product-version format in staging. No credentials or real feed were supplied. End-to-end verification, tamper tests, interrupted transfer recovery and profile retention remain required.

# 0.3.0 Windows x64 internal test

[Installer](release/0.3.0/ZOVIK-Internal-Unsigned-0.3.0-x64.exe) | [Verify checksum](FINAL_COMPLETION_REPORT.md)

Use a disposable test account and respect local unsigned software policy. Back up the closed application userData directory before upgrades. The installer registers HTTP and HTTPS capabilities for the current user. Choose the browser in Windows Default Apps. The installer never sets UserChoice. A fresh install provisions a 1,000-entry starter. Existing indexes remain intact.

Development startup remains npm.cmd start. To build from a prepared checkout use npm.cmd run build:windows-assets followed by npm.cmd run package:internal -- --config.directories.output=release/0.3.0 --config.electronDist=node_modules/electron/dist. The build requires the selected development checkpoint and Search packaging environment. End users do not need those development tools.

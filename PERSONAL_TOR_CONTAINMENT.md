# Personal Tor worker containment

## Personal use and release policy

The personal experiment aims to render onion pages through the managed Tor daemon. It makes no anonymity claim. Explicit consent covers uncertainty about leak testing and fingerprinting. It cannot authorize a direct connection, a certificate exception or a reduction in Chromium sandboxing.

The technical requirement is to prevent a worker or descendant from opening a direct connection even before the first process inspection and during proxy loss. The existing executable filters and relay do not establish that guarantee for a different child image. No particular virtualization product or packet capture driver is a requirement of this policy. The offline guest experiment below is on hold.

Independent review is a project condition for the current shared live navigation path. The personal consent branch currently stops at preflight and does not start the daemon. No change to the standard release or its review gate is implied.

## Windows boundary

The existing WFP deployment filters the worker image. A differently named executable can run between job inspections. The host relay checks the owning process before forwarding SOCKS data, but cannot stop traffic from an unrelated image on another socket. Keep that deployment ineligible for personal navigation.

The personal offline deployment uses Windows Sandbox with networking disabled at guest creation. Containment must already exist when the first guest thread runs. Guest interface checks and child probes are diagnostics, never the enforcement mechanism. No direct host launch is permitted as a fallback.

The staged configuration disables networking, clipboard, printer, audio input, video input and vGPU. Its only share is the read-only payload. It does not mount ZOVIK profiles, the project, the search index, Tor credentials or a writable return directory. The supervisor checks the expected guest identity and location, drops administrator rights where needed, copies the payload into guest temporary storage, and runs a distinct child image before starting Electron. That child attempts IPv4 and IPv6 UDP socket association without sending datagrams, followed by a loopback control. A successful association to either external test address fails the check. The supervisor permits only worker authentication and shutdown. Chromium sandboxing stays enabled.

## Technical requirements still open

1. Enable processor virtualization in firmware and boot Windows. Windows 10 Pro build 19045 reported no hypervisor, firmware virtualization off, SLAT present, four cores and about 8 GB RAM. The Sandbox executable was absent. Do not change boot configuration or PowerShell policy.
2. After confirming firmware support and receiving approval, run the following once in administrator Windows PowerShell. It enables Windows Sandbox and required dependencies without forcing a restart.

   ```powershell
   Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All -NoRestart
   ```

   Restart manually if requested. No Npcap, firewall exceptions, Defender exclusions or global policy changes are needed for staging.
3. Use the current compiled worker files and run `node scripts/stage-tor-offline.mjs` from the project only when a fresh stage is needed. Open the resulting custom .wsb file as a standard user. Never launch Sandbox with the default networking configuration. Verify the supervisor, distinct child, worker startup and guest disposal. If any check fails, stop. Treat guest output as diagnostic only.
4. No live bridge has been deployed. A guest-local 127.0.0.1 endpoint cannot reach host Tor. A future non-IP transport must be authenticated, limited to the managed Tor route and browser commands, and bound to the specific guest and daemon lifetimes. Do not expose a generic host socket proxy, writable folder or virtual NIC. Retain the existing browser IPC, daemon ownership checks, temporary sessions, sandbox and emergency stop. Validate loss of either endpoint, proxy loss, alternate child images and actual DNS, UDP, STUN and telemetry egress with positive controls. Revisit the same-application presentation requirement before shipping. This guest deployment does not yet provide an integrated live browser window.

## Review and packaging

A guest launch, an inventory match or a consent prompt is not independent review. SECURITY.md under Native Tor network experiment and the shared worker review gate currently require independent review for live navigation. The personal technical checks and the project review decision are separate. Neither requirement has been satisfied. No installer or public onion traffic is authorized by this test.

## References

- [Microsoft Windows Sandbox installation and prerequisites](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-install)
- [Microsoft Windows Sandbox configuration](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file)
- [Windows debug-chain limitations](https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags)


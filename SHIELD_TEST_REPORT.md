# ZOVIK Shield test report

## Download protection

An unapproved attachment request is cancelled by default. A normal-tab user can right-click a website link and approve downloading it into the profile quarantine. Chromium supplies transfer progress, bytes per second, pausing, supported resume and cancellation. The main process caps the file transfer at 100 MiB, admits one active transfer, and checks the quarantine against the 200 MB working storage budget before starting. The quarantine filename is independent from the displayed filename.

Completed files are hashed with SHA-256. Export requires a reported clean scan, an allowed file type, an integrity check, and explicit selection of a new destination. An existing destination is never overwritten. On Windows, the output carries Internet-zone metadata. The browser never launches downloaded files. An unscanned, blocked, failed, timed-out, changed or disallowed-type file remains quarantined until discarded. The test fixture supplies a deterministic scanner verdict only to exercise the export boundary.

The Microsoft Defender command-line provider separately scanned a benign local text file on this workstation. It reported no threat. This verifies that the provider could invoke the scanner. It does not establish malware detection coverage. Exit code 2 is reported as detection or failure, since the documented code covers both. Defender's machine-managed cloud policy is outside the browser. ZOVIK performs no scan upload. [Microsoft Defender command-line reference](https://learn.microsoft.com/en-us/defender-endpoint/command-line-arguments-microsoft-defender-antivirus)

## Connection and policy

Shield reports whether a committed page uses HTTP or HTTPS. When Chromium issues a certificate verification request, the normal-session observer records the issuer, expiry and Chromium result, and returns -3 to preserve the Chromium decision. Cached or unavailable details are not synthesized. Existing exact-origin permission controls remain in force. Media access, website popups and unsupported external protocol navigation remain denied. [Electron session API](https://www.electronjs.org/docs/latest/api/session)

Standard permits explicitly approved HTTP and HTTPS link downloads. Enhanced permits HTTPS download chains only. Maximum blocks new downloads. All three leave sandboxing, navigation rules and certificate validation enabled. Shield exposes confirmed per-site or all-normal-profile site-data clearing, along with normal-window session termination. Scanner integration, certificate display and download history are separated from private browsing. Tracker blocking, JavaScript policy switches, persisted security activity and other scanner providers are not implemented.

## Desktop run

The final Shield fixture passed against a local HTTP server. It exercised unsolicited-download denial, an approved attachment, progress, pause and resume, cancellation, SHA-256, profile history reopen, and a controlled export with a checked digest and Internet-zone marker. It checked the Enhanced HTTP gate, Maximum blocking, private download denial and normal site-data clearing. The first export test failed because Chromium's existing Internet-zone stream was copied by Windows. The final code normalizes the marker on the newly created copy. The fixture then passed.

The normal Electron regression suite passed with its untrusted HTTPS certificate fixture and existing sandbox, permissions, popup, onion and private-workspace checks. Public HTTPS loads also passed with Shield reporting the connection scheme. The test environment reported the Windows Defender service running. The benign Defender scan returned no threat reported. No malware sample was used and detection or test-signature handling was not live-tested.

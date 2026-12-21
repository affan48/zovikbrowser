
# ZOVIK security model

Treat websites and browser input as untrusted. Both the local chrome and website renderers use sandboxing, context isolation, disabled Node integration and web security. Remote views have no preload. The trusted local shell has a restrictive CSP and a purpose-built IPC bridge. Main verifies the exact shell document, sender, top-level frame, command arity and payload before dispatch.

Website permissions are denied by default. Users may explicitly allow or block notifications and location for the committed top-level origin of the active tab. Choices apply only within that workspace and are kept in memory. Only HTTPS and loopback origins are eligible. Permission checks from subframes, unknown requesters and unsupported permission categories are denied. Location permission controls access to the API. A location result requires a provider and is platform-dependent. Permissions already used by a page may require a reload for its displayed state to refresh.

Website-initiated new windows and downloads are denied. Normal and private tabs accept HTTP and HTTPS. Bare addresses default to HTTPS, and search text is sent to the configured provider. Unsupported schemes and onion destinations are blocked as destinations, including redirects to onion sites. Chromium's certificate checks remain enabled. The chrome displays a detailed error and offers no certificate bypass. Same-origin favicons are fetched and decoded in the website's sandbox, then passed to the chrome as bounded PNGs. Sites with unsupported, unavailable or cross-origin icons use a local globe.

Private tabs share only their workspace's randomized, non-persistent session. Closing the last private tab drops its reopen history and permission choices, closes native views, clears session storage and caches, and closes network connections. Reopening private browsing starts a fresh partition. Switching to normal tabs keeps any still-open private workspace alive. Private browsing does not hide activity from websites, network operators or the configured search provider.

Phase 2 filters Chromium requests at the session level. Product-wide fail-closed network protection, Tor Browser integration and Tor telemetry guarantees, malware scanning, signed update verification, and ZOVIK Shield remain release work. Establish and test process, DNS and network boundaries before enabling Tor browsing. Treat release signing and update verification as independent controls.

## Search service security

ZOVIKBot uses anonymous GET requests to standard HTTP/HTTPS ports. It sends no credentials or cookies, accepts no query-string crawl URLs, applies a response type allowlist, verifies TLS, validates every redirect and fails closed when a robots policy cannot be obtained except for a missing robots file. It blocks private and special-use IPs, onion hosts and mixed public/private DNS answers. Sockets dial the validated numeric address directly while TLS uses the original hostname. The worker enforces robots crawl delay and request rates, respects Retry-After, persists host cooldowns across jobs, and uses absolute network deadlines, response-size limits and bounded scheduling. HTML and XML are parsed as data. Sitemaps reject DTDs and external entities. Noindex and password forms are excluded from the index.

The service indexes and renders plain text. Canonical hints can replace a duplicate only after a same-origin canonical page is fetched and yields equivalent content. Search queries are neither stored nor logged by the service by default. The UI sends them in POST bodies and uses fragments for history and pagination. The ordinary browser tab can still retain the submitted address during its workspace lifetime. Explicitly selected third-party providers have their own data policies.

The default HTTP service binds to loopback, validates the Host header and gates administration with a bearer secret. The UI keeps its token in memory. Keep a network-level egress boundary for hosted crawlers, configure authoritative DNS, restrict production admin access, and disable request and body logging on any proxy. The prototype cannot infer that a globally addressed network is organizationally private. ZOVIK Search runs as ordinary web content under the existing Electron security policy.

## Phase 3A safeguards

Suspended views are recreated with the existing sandbox, isolated context and disabled Node integration. Automatic eligibility is conservative around scripts, interaction, forms, media and embedded content. Website exclusions and the current active tab take priority over memory pressure. Download blocking remains in force. No certificate bypass or unsafe Chromium flag is used.

The trusted main process controls resource and provider settings through validated IPC. Normal browser search may opt into the bounded in-memory result cache for the configured ZOVIK endpoint. Private requests have the cache opt-in header removed and are served uncached. Main supervises only the serving API on the exclusive loopback listener. Readiness checks use bounded HTTP requests with redirects blocked. A conflicting listener remains outside browser process control. The owned service receives shutdown through its inherited input pipe. The crawler, importer and indexing jobs remain operator-started. Submitted ordinary queries go to the chosen provider. Google autocomplete is available on Google's page, while the omnibox uses local shortcuts and Chromium spelling suggestions. Unsubmitted address text is not sent to a suggestion endpoint. Onion addresses are blocked during URL classification and in mixed search text. Tor remains disabled pending isolation verification. The branded provider is a main-process adapter available only to the active Search page in a normal workspace. Provider credentials never cross the preload bridge. Branded queries and their transient results are not written to disk by the adapter. Results are plain text, and the renderer can load only provider icons that main has fetched and bounded.

Crawler concurrency preserves per-host serialization, robots checks and pinned public sockets. Archive requests use the allowlisted Common Crawl hosts, bounded ranges and expansion limits. Imported HTML remains data and archived indexing directives and live robots policy still apply.

## Phase 5 browser data, extensions and sync

Only normal workspaces write profile history and recovery snapshots. History and recovery URLs omit query strings and fragments. Independent search terms have their own normal-profile history. Bookmark URLs are saved through an explicit action. Private tabs are excluded from these data structures. The Browser Library exposes removal and a confirmed history clear. It does not clear Chromium cookies, site data or downloaded files.

The extension manager requires an explicit folder selection and host review. It accepts bounded unpacked Manifest V3 content scripts with explicit HTTP(S) host patterns and optional storage. It rejects native messaging, background code, broad host patterns and unsupported manifest fields. It loads a verified profile snapshot with file access disabled, and leaves the existing renderer sandbox, certificate checks and permission policy in place. It does not load extensions into private or shell sessions. This is a limited Electron-compatible subset.

The optional sync gateway accepts a Supabase user access token and a publishable project key. The staged SQL migration enables per-user RLS and consent gating. The browser does not start the gateway, call it or synchronize records. Live project policies and OAuth remain unverified.

## Phase 6 verified boundaries

Unsolicited and private downloads remain blocked. Approved normal downloads go to fixed profile quarantine paths and require an explicit scan and a hash-verified export. A failed or unavailable scanner never authorizes export. No provider exposes an execution or open-file action to the renderer. Window and workspace controls continue through validated sender, top-level frame, document URL and command payload checks.

Shield's certificate observer preserves Chromium's result. Trust labels describe the connection scheme or observed certificate verification and do not certify that a website is harmless. Tor routing remains disabled. No proxy, onion DNS resolver, Tor launcher or leak-protection claim was enabled.

## Native Tor network experiment

The development workspace starts the verified official Tor Expert Bundle on explicit request. It exposes circuit bootstrap state, disconnect and emergency stop. The native view has an ephemeral partition and strict Shield defaults including denial of scripts, permissions, downloads and popups. The main-process navigation gate stays closed until a reviewed Windows isolation boundary, packet-level leak testing and independent security review are complete. Packaged builds hide the experiment. ZMAIL and cloud synchronization are outside active development. [Tor security report](TOR_SECURITY_REPORT.md)


## Internal Windows evaluation, 2026-12-21

Private tabs selecting a normal branded provider now display and use independent Search. This change does not authenticate an existing loopback service. The unsigned internal configuration is for isolated testing only. The default configuration still requires signing. See [update policy](UPDATE_GUIDE.md).

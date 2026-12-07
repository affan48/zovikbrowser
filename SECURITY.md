# ZOVIK security model

Treat websites and browser input as untrusted. Phase 1 uses a sandboxed, context-isolated remote renderer with Node integration disabled, a separate session and no preload. The trusted local shell has a restrictive CSP and a purpose-built IPC bridge. Main verifies the shell document, sender and frame before processing each IPC invocation.

Website permissions, new windows and downloads are denied. Normal browsing accepts HTTP and HTTPS addresses. Bare addresses default to HTTPS. Onion destinations are rejected in the normal partition, including redirects. Chromium's certificate checks remain enabled. Permission and request handlers cover the policies exercised in PROGRESS.md.

The Phase 1 request policy is Chromium session-level filtering. Product-wide fail-closed network protection, private browsing, official Tor Browser integration, malware scanning, telemetry guarantees for a future Tor workspace, and signed update verification remain release work. Establish and test process, DNS and network boundaries before enabling Tor browsing. Treat release signing and update verification as independent controls.


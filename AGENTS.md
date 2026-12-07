# ZOVIK Browser development rules

- Work in this project folder. Target Windows 10 and 11. Use Electron and Chromium, React, TypeScript, Vite, Tailwind CSS and Node.js. SQLite and Electron Builder enter scope when persistence and packaging are implemented.
- Keep main-process policy, the local React shell, the narrow preload bridge and remote WebContentsView instances separate. Use native views for websites.
- Require renderer sandboxing, context isolation, web security and disabled Node integration. Remote views must have no privileged preload or exposed APIs. Validate the IPC sender, top-level frame, exact origin or document URL, argument count and payload.
- Deny website permissions by default. Mediate navigation, popups, downloads and external protocol handling in main. Preserve certificate errors. Never automatically execute downloads.
- Use separate normal, private and Tor workspaces. Private storage must be ephemeral. Integrate official Tor Browser through an isolated workspace. Tor networking must fail closed, with no direct fallback or telemetry from Tor sessions.
- Require signed Windows distribution and verified signed updates. Keep signing secrets out of the project and reject invalid signatures and rollback attempts.
- Use official upstream documentation and compatible stable dependencies. Commit dependency lockfile changes with dependency updates. Do not bypass security protections to fix build or runtime errors.
- Run lint, type checking, unit tests and desktop tests before marking a change verified. Record the actual checks, results and environment in PROGRESS.md. Never present an unimplemented or untested security feature as working. Use functional controls and evidence-backed security indicators.


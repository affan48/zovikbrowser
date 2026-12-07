# ZOVIK Browser architecture

The Electron main process owns a BrowserWindow for the local React chrome and attaches a native WebContentsView for websites. The chrome loads built Vite assets and exposes only address navigation, reload and state through a sandboxed preload. The remote view has its own persistent normal-browsing partition and no preload. Main owns navigation policy, permission callbacks and view lifetime. Tailwind CSS and local styles implement the chrome.

- `src/main` contains runtime setup, window lifecycle, session policy and URL validation.
- `src/preload` contains the local chrome bridge.
- `src/shared` contains TypeScript contracts.
- `src/renderer` contains the React shell.
- `tests` and the explicit desktop smoke entry point exercise policy and runtime behavior.

Project-local runtime profiles are for source development. A Windows installer must move runtime data to the appropriate per-user location before release. Planned modules include a tab controller, session registry, SQLite persistence, download quarantine and scanner integration, Tor workspace orchestration, update verification and ZOVIK Shield.

See the [Electron security guide](https://www.electronjs.org/docs/latest/tutorial/security), [WebContentsView API](https://www.electronjs.org/docs/latest/api/web-contents-view), and [Vite guide](https://vite.dev/guide/).


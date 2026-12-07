# ZOVIK Browser progress

## Phase 1

Verified December 8, 2026 on Windows 10 x64 (build 19045) with Node.js 24.20.0 and npm 11.19.0. The dependency lockfile resolves Electron 45.6.1, React 19.3.1, TypeScript 6.0.3, Vite 8.4.1 and Tailwind CSS 4.3.5.

Run from Windows PowerShell:

```powershell
$env:npm_config_cache = Join-Path (Get-Location) '.npm-cache'
$env:electron_config_cache = Join-Path (Get-Location) '.electron-cache'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
npm.cmd run test:desktop
npm.cmd start
```

- Dependency installation succeeded. The install-time npm audit reported zero findings.
- ESLint and TypeScript checks passed. The final production build passed without the initial Vite config warning.
- All three URL policy tests passed.
- The desktop smoke test passed with a local HTTP fixture. It exercised address-form submission, native site rendering, malformed IPC payload rejection, OS-level renderer sandboxing, distinct sessions, absence of Node globals and the remote bridge, permission denial, popup denial, download cancellation, and onion address and redirect rejection.
- The normal application launch opened a visible window titled ZOVIK Browser.
- The desktop runner logged the deliberately rejected IPC call and Chromium GPU messages during shutdown. The desktop verification exited with code 0.

The workstation inherited Electron's Node-only environment flag, which prevented the first desktop run. Clearing it in the launch shell restored Electron desktop mode. Windows 11 and public-site compatibility were outside this verification run.


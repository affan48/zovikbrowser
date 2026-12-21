# ZOVIK account and sync setup

Phase 5 provides independent local profiles. A separate FastAPI gateway and Supabase schema are staged. Google account sign-in and the desktop sync client remain pending. The SQL migration is staged for a dedicated Supabase test project and has not been applied to a live project.

## Local profiles

Run `npm.cmd start -- --profile=work` or choose another lowercase identifier. The argument selects a distinct Electron data root before Chromium starts. SQLite, Chromium website storage, preferences and managed extensions are separate per root. With no argument the browser opens the existing default profile. A profile name is a local label.

## Cloud prerequisites

1. In Google Auth Platform, configure Branding, Audience and test users, then create a **Desktop app** OAuth client under Clients. Use only OpenID identity scopes initially. The future desktop flow opens the system browser and uses a temporary loopback callback with PKCE S256, random state and a nonce. Bind only to 127.0.0.1. Exchange the code in Electron main and validate the issuer, audience, expiry and nonce before binding an account to a local profile. [Google OAuth for Desktop Apps](https://developers.google.com/identity/protocols/oauth2/native-app)
2. Create a dedicated Supabase project. Record its HTTPS project URL and publishable key for the gateway. Apply [the staged migration](sync/schema.sql) using the SQL editor. Create two separate test identities and verify that each can access only its own data. Verify that deleting consent cascades to that identity's synchronized records. Keep service-role secrets in infrastructure only. The gateway forwards the user JWT so row-level security is enforced. [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security)
3. Before enabling sync, implement and test explicit per-collection consent, strict payload schemas, server-side quotas, synchronization and conflict handling. Use Electron safeStorage with Windows protection for refresh tokens, and leave sign-in unavailable if encryption is unavailable. Tokens stay in Electron main. A desktop OAuth client identifier is public metadata. [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)

The proposed sync boundary exports only consented normal profile records in allowlisted collections. Cookies, passwords, extension installation files, OAuth credentials, downloads and private or Tor records are excluded. Password synchronization requires a separately verified end-to-end encryption design.


## Run the gateway locally

Set `ZOVIK_SYNC_SUPABASE_URL` to the project's HTTPS Supabase URL and `ZOVIK_SYNC_SUPABASE_KEY` to its `sb_publishable_` key. From the repository root, run the following using the existing development Python environment.

```powershell
& .runtime/search-python/Scripts/python.exe -m uvicorn sync.gateway:app --host 127.0.0.1 --port 8762 --no-access-log
```

With an authenticated Supabase test user's access token, send `POST /v1/consent` with `{"enabled":true}` before uploading. Use `GET` and `PUT /v1/devices/{device UUID}/{collection}` for a device collection, then revoke with `DELETE /v1/consent`. Validate with separate user accounts before deployment. The desktop has no route that calls this gateway yet. Cross-device merge, project quotas and live RLS verification remain release requirements.

Run `python -m unittest sync.test_gateway` for the local gateway checks.

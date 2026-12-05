# Registration API Fix Report

**Application:** Hostel Bed Tracker  
**Production URL:** `https://hostel-managment-1fo3.vercel.app`  
**Target Endpoint:** `POST /api/auth/register`  
**Audit & Fix Date:** 2026-12-05

---

## Executive Summary

End-to-end investigation of the Hostel Bed Tracker repository and live Vercel deployment established the exact timeline and cause of the production failure:

1. **Prior ES Module Crash (`/var/task/app.js` `SyntaxError: Cannot use import statement outside a module`) is RESOLVED:**  
   In earlier deployments, Vercel's `@vercel/backends` flattened compiled `server/dist/app.js` to `/var/task/app.js` while leaving `server/package.json` (`"type": "module"`) inside `/var/task/server/`, causing Node.js 26.x to reject ESM imports. Fixing `vercel.json` (`buildCommand: "npm run vercel-build"`), `server/package.json` (`vercel-build` removing `dist/` before `tsc --noEmit` and pinning `engines.node: "22.x"`), and `server/src/app.ts` (`export default app`) resolved the crash. Live probes of `GET /api/health` return **HTTP `200`** JSON with `X-Request-Id`.

2. **Why `POST /api/auth/register` Returned HTTP `500` on Live Production:**  
   - Before any route controller runs, `beforeRoutes` middleware (`server/src/serverless.ts`) invokes `ensureDatabaseAndWarden()` -> `ensureDatabase()` -> `mongoose.connect(uri)`.  
   - In live Vercel production (`https://hostel-managment-1fo3.vercel.app`), `GET /api/health/db` and `POST /api/auth/register` currently both fail inside `beforeRoutes` / `ensureDatabase()` and return **HTTP `500 CONFIGURATION_ERROR`** (`{"error":"Server configuration is missing or invalid. Contact support.","code":"CONFIGURATION_ERROR"}`).  
   - Before commit `633774c`, `GET /api/health/db` returned `503 DATABASE_UNAVAILABLE` while `POST /api/auth/register` returned opaque `500 INTERNAL_ERROR` because `server/src/createApp.ts` omitted `MongoParseError`, `MongoServerError` (`code: 18`/`8000` Atlas `bad auth`), and Node DNS/socket errors (`ENOTFOUND`/`ESERVFAIL`, e.g., unencoded `@` in password).  
   - Now that `assertDatabaseConfig()` validates URI authority structure and `classifyInfrastructureError()` classifies Mongo/DNS failures consistently across `/api/health/db` and global error middleware, both endpoints cleanly identify that Vercel's production `MONGODB_URI` (unencoded credential characters / malformed option / invalid Atlas username or password) is failing configuration/authentication before the registration controller runs.

3. **Separate Browser `404` Error is RESOLVED:**  
   The earlier console `404` came solely from missing `/favicon.ico` (`x-vercel-error: NOT_FOUND`). Adding `client/public/favicon.svg`, `client/public/favicon.ico`, and `<link rel="icon">` links in `client/index.html` fixed it; live `GET /favicon.ico` and `GET /favicon.svg` now return **HTTP `200`**.

4. **Additional Hardening Applied in This Pass:**  
   - Added Mongoose recompilation guards (`mongoose.models.<Name> || mongoose.model(...)`) across all 7 models to prevent `OverwriteModelError`.  
   - Removed the hardcoded default demo password string (`warden123`) from client translation bundles (`Bundle demo-password matches: 0`).  
   - Added explicit `if (busy) return;` double-submit guard in `AuthScreen.tsx`.  
   - Added structured `[SERVERLESS_INIT]` and `[REGISTER_*]` JSON lifecycle logs (zero passwords, tokens, or URIs).

---

## Request Trace

```text
1. Client Form (client/src/components/AuthScreen.tsx: handleSubmit)
   - Guards `if (busy) return;`, validates name (1..100), username (3..64, /^[a-z0-9._-]{3,64}$/), password (6..128)
   - Calls `api.register(name.trim(), normalizedUsername, password)`
        ↓
2. API Wrapper (client/src/api/client.ts: api.register -> request<T> -> buildApiUrl)
   - Builds same-origin relative URL `/api/auth/register` (no `VITE_API_URL`, no `/api/api` prefix)
   - Sets `POST`, `Content-Type: application/json`, `auth: false`, 20s AbortController timeout
   - Browser executes `fetch()` -> hits Vercel edge
        ↓
3. Vercel Edge Routing (vercel.json)
   - Rewrite `/api/(.*)` -> `service: "server"` (`server/src/app.mjs`, Node `22.x` ESM)
        ↓
4. Express Global Middleware (server/src/createApp.ts)
   - Assigns `X-Request-Id`, validates CORS (`isSameHostOrigin`), parses `express.json({ limit: '1mb' })`
        ↓
5. Database Middleware (`beforeRoutes` in server/src/serverless.ts)  <-- EARLIEST LIVE FAILURE POINT
   - Calls `ensureDatabaseAndWarden()` -> `ensureDatabase()` -> `assertDatabaseConfig()` / `mongoose.connect()`
   - Fails on live Vercel with `CONFIGURATION_ERROR` (invalid Atlas auth or malformed/unencoded `MONGODB_URI`)
   - Forwards `next(err)` to centralized error handler -> `logRequestError` (`[REGISTER_ERROR]`) -> `500` JSON
        ↓ (when production `MONGODB_URI` is valid and connected)
6. Auth Controller (server/src/routes/auth.ts: POST /api/auth/register)
   - `authRateLimiter` (20 req/min/IP) -> `[REGISTER_REQUEST_RECEIVED]` -> validates body -> `assertJwtConfig()`
   - `[REGISTER_VALIDATION_COMPLETE]` -> `[REGISTER_DB_CONNECTION_READY]`
   - Duplicate check `Warden.findOne({ username })` -> `[REGISTER_DUPLICATE_CHECK_COMPLETE]`
   - `bcrypt.hash(password, 10)` -> `[REGISTER_PASSWORD_HASH_COMPLETE]`
   - `Warden.create(...)` (with `E11000` race handling) -> `[REGISTER_USER_CREATED]`
   - `signWardenToken(payload)` (HS256, 30d) with rollback on error -> `[REGISTER_JWT_CREATED]`
   - Responds `201 Created` `{ token, warden: { id, username, name, role } }` -> `[REGISTER_SUCCESS]`
        ↓
7. Client Session & Dashboard (client/src/App.tsx: handleAuthenticated)
   - Saves token under `localStorage` key `hbt_warden_token`, calls `fetchAll()`, opens `SetupWizard` or `FloorMapScreen`
```

---

## Confirmed Errors

1. **Vercel Production `MONGODB_URI` Configuration / Atlas Auth Failure (`CONFIGURATION_ERROR`)**: Confirmed live via `GET /api/health/db` (`500 CONFIGURATION_ERROR`) and `POST /api/auth/register` (`500 CONFIGURATION_ERROR`) after deploying `633774c`.
2. **Incomplete Backend Infrastructure Error Classification (Fixed in `server/src/createApp.ts`)**: `MongoParseError`, `MongoServerError` (`18`/`8000`), and Node DNS/network errors (`ENOTFOUND`/`ESERVFAIL`/etc.) previously surfaced as `500 INTERNAL_ERROR` on `/api/auth/register` while `/api/health/db` reported `503 DATABASE_UNAVAILABLE`.
3. **Missing URI Authority Credential Validation (Fixed in `server/src/config/env.ts`)**: Unencoded `@`, `#`, `/`, or `?` in `MONGODB_URI` passwords passed regex validation and caused misleading DNS failures in `mongoose.connect()`.
4. **Hardcoded Demo Password String in Client Bundle (Fixed in `client/src/i18n/translations.ts` & `client/src/components/AuthScreen.tsx`)**: Literal `"warden123"` was previously present inside compiled `client/dist/assets/index-DNRDB8e7.js`.
5. **Missing Mongoose Model Reuse Guard (Fixed in `server/src/models/*.ts`)**: Models called `mongoose.model(...)` directly without checking `mongoose.models.<Name>`.
6. **Missing Favicon Asset Causing Independent `404` (Fixed in `client/public/` & `client/index.html`)**: Live `GET /favicon.ico` previously returned `404 NOT_FOUND`.

---

## File-Level Findings

| ID | Priority | File Path | Line | Problem | Root Cause | Fix | Status |
|---|---|---|---|---|---|---|---|
| **F-01** | **P0** | Vercel Env `MONGODB_URI` / Atlas User | N/A | Live registration & `/api/health/db` return `500 CONFIGURATION_ERROR` | Production `MONGODB_URI` has unencoded password chars, wrong Atlas credentials (`bad auth`), or invalid URI syntax | Inspect Vercel log `message` for `requestId`; URL-encode password & verify Atlas user + IP `0.0.0.0/0`; redeploy | Pending user dashboard action |
| **F-02** | **P0** | `server/src/createApp.ts` | 73–151, 228–371 | Masked DB/URI failures as `500 INTERNAL_ERROR`; `/api/health/db` diverged from routes | Missing `MongoParseError`, `MongoServerError`, Node DNS codes, & missing `errorName`/`errorCode` in logs | Added shared `classifyInfrastructureError()`, `logRequestError()`, `redactSecrets()`, and `[REGISTER_ERROR]` event | **Fixed & Verified** |
| **F-03** | **P1** | `server/src/config/env.ts` | 83–138 | Unencoded `@`/`#`/`/`/`?` in `MONGODB_URI` bypassed config check | Only scheme prefix and localhost regex were validated | Added authority, multi-`@`, whitespace, and per-host `URL` syntax checks | **Fixed & Verified** |
| **F-04** | **P1** | `server/src/models/Warden.ts` (+ 6 other models) | 25 | Potential `OverwriteModelError` on module reload | Called `mongoose.model()` unconditionally | Guarded with `(mongoose.models.<Model>) \|\| mongoose.model(...)` in all 7 models | **Fixed & Verified** |
| **F-05** | **P2** | `client/index.html` & `client/public/` | 6–8 | `GET /favicon.ico` returned `404` | No favicon file or `<link rel="icon">` existed | Added `favicon.svg`, `favicon.ico`, and icon links | **Fixed & Verified Live (`200`)** |
| **F-06** | **P2** | `server/src/serverless.ts` & `server/src/routes/auth.ts` | 30–145, 25–190 | Insufficient step-by-step registration trace logs | No `[SERVERLESS_INIT]` / `[REGISTER_*]` structured stage markers | Added non-sensitive JSON lifecycle events with `requestId` & timestamp | **Fixed & Verified** |
| **F-07** | **P3** | `client/src/i18n/translations.ts` & `client/src/components/AuthScreen.tsx` | 17, 23–69 | `"warden123"` baked into client bundle; no explicit `if (busy)` check in `handleSubmit` | Demo password string in translation map & no JS re-entry guard | Removed `"warden123"` from translations, gated `showDemoHint` with `DEV`, added `if (busy) return;` & pre-submit validation | **Fixed & Verified** |

---

## Frontend Findings

- `we()` -> `request<T>()` (`client/src/api/client.ts:133-282`) and `mf()` -> `buildApiUrl()` (`client/src/api/client.ts:58-83`): **Not defective.** Relative `/api/auth/register` resolves cleanly against `https://hostel-managment-1fo3.vercel.app`, sets `Content-Type: application/json`, sets `auth: false` (no token sent on register), enforces a 20s timeout covering `res.text()` streaming, distinguishes HTML responses / invalid JSON / network failures / cancellations / timeouts cleanly, and extracts server `error`, `code`, and `X-Request-Id`.
- `wf()` -> `AuthScreen` (`client/src/components/AuthScreen.tsx`): Now performs pre-submit client validation matching server constraints and prevents double-submission (`if (busy) return;` + `disabled={busy}`). `name`, `username`, and `password` payload matches backend destructuring (`req.body.name`, `req.body.username`, `req.body.password`) and expected response `{ token, warden: { id, username, name, role } }` (`client/src/types/index.ts:3-8`).
- `fetch(...)` being highlighted in `index-DNRDB8e7.js:40` was solely browser error reporting for the HTTP `500` returned by the server.

---

## Backend Findings

- **Serverless Module Loading (`server/src/app.ts`, `vercel.json`, `server/package.json`):** Verified ESM under Node.js `22.x`; no `require()`/`module.exports` conflicts exist and `index.ts` skips `app.listen()` whenever `VERCEL`, `VERCEL_ENV`, or `AWS_LAMBDA_FUNCTION_NAME` is present.
- **Express Routing (`server/src/createApp.ts`):** `app.use(express.json({ limit: '1mb' }))` mounts before routes; `app.use('/api/auth', authRouter)` and `authRouter.post('/register', ...)` resolve cleanly to `POST /api/auth/register` with no `/api/api` duplication and no frontend fallback intercepting `/api/*`.
- **Cron Jobs (`server/src/services/scheduler.ts`, `server/src/routes/payments.ts`):** Safe in serverless. Importing `serverlessApp` never invokes `startPaymentScheduler()` (`node-cron` timers run only in standalone `server/src/index.ts`). Vercel Cron calls `GET /api/cron/daily-payments` (`30 3 * * *`), which uses timing-safe `CRON_SECRET` Bearer verification.
- **Registration Controller (`server/src/routes/auth.ts`):** Properly awaits `bcrypt.hash(password, 10)`, handles concurrent duplicate usernames (`findOne` + `E11000` -> `409`), rolls back created warden records if `signWardenToken` fails, verifies `JWT_SECRET` before DB insertion, wraps async code in `asyncHandler`, and never includes `passwordHash` in responses.

---

## MongoDB Findings

- Uses `mongoose@^8.9.5` with `globalThis.__hbtMongooseCache` connection reuse, concurrent cold-start promise coalescing, automatic promise reset on error/disconnect, and `serverSelectionTimeoutMS: 5000`.
- Schema (`server/src/models/Warden.ts`) enforces unique lowercase `username`, trimmed `name`, required `passwordHash`, default `role: 'warden'`, `tenantScoped`, and `timestamps: true`.
- Re-verified `Warden` creation, password hashing, unique index race enforcement, and post-registration `GET /api/auth/me` and `GET /api/building` queries against isolated MongoDB `6.0.14`.
- Live production MongoDB connectivity remains failing at Vercel runtime (`CONFIGURATION_ERROR`) and requires updating/verifying Vercel's `MONGODB_URI` and Atlas user permissions/IP allowlist.

---

## Environment Findings

Required production variables on Vercel (`server` / project settings):
- `MONGODB_URI`: Valid `mongodb+srv://...` Atlas connection string (must not point to `localhost`/`127.0.0.1`; special chars in password must be URL-encoded).
- `JWT_SECRET`: Strong random production secret (placeholder strings rejected).
- `CRON_SECRET`: Required when scheduled daily reminders run via Vercel Cron (`/api/cron/daily-payments`).

Platform/optional variables used: `NODE_ENV`, `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL`, `CORS_ORIGINS`, `CLIENT_URL`, `CRON_SCHEDULE`, `CRON_TIMEZONE`, `ENABLE_CRON`. Local-only: `PORT`, `ALLOW_DEMO_SEED`, `USE_IN_MEMORY_DB`. Frontend: optional `VITE_API_URL` (leave unset for same-origin Vercel deployment), `VITE_SHOW_DEMO_HINT`.

---

## Security Findings

- **Client Bundle Secret Cleanup Verified:** Earlier compiled JS contained `"warden123"` via `demoCredentials` translation text; after removing it and gating dev hint on `import.meta.env.DEV`, `client/dist/assets/*.js` has **`0` matches** for `warden123`.
- **Production Demo Account Guarded:** `ensureDefaultWarden()` returns immediately when `isProduction` is true (`server/src/routes/auth.ts:31`), and demo data load rejects production with `403`.
- **Auth & Tenant Isolation Preserved:** `requireWarden` verifies `HS256` JWT signature + DB warden lookup; `findWardenBuilding` isolates newly registered (`tenantScoped: true`) wardens to their own hostel; registration always hardcodes `role: 'warden'` and rate limits (`20 req/min/IP`).
- **Compromised Credentials Audit & Rotation Recommendation:** Inspected git commits (`git log --all -S "mongodb+srv://"`) and `.env` history (`git log --all --stat -- '*.env'`) — zero `.env` files or real credentials exist in repository commits or `hostel-bed-tracker-code.md`. **Recommendation:** If any Atlas password or `JWT_SECRET` was previously shared in external logs/screenshots/chats, rotate both the MongoDB Atlas database user password and `JWT_SECRET` in MongoDB Atlas and Vercel Dashboard immediately.

---

## Changes Implemented

Files modified/created across the audit and fix sequence (excluding generated `dist/` bundles):
- `server/src/createApp.ts` — Shared infrastructure error classifier, redacted structured logging with `errorName`/`errorCode`, `[REGISTER_ERROR]` tag.
- `server/src/config/env.ts` — Strict MongoDB URI authority and unencoded-character validation inside `assertDatabaseConfig()`.
- `server/src/serverless.ts` — `[SERVERLESS_INIT]` safe diagnostic logging around module load and DB connection lifecycle.
- `server/src/routes/auth.ts` — `[REGISTER_*]` non-sensitive lifecycle logs around validation, DB readiness, duplicate check, hashing, creation, JWT signing, and success/error.
- `server/src/models/{Warden,Building,Floor,Room,Bed,NotificationLog,AuditLog}.ts` — `mongoose.models.<Name> || mongoose.model(...)` recompilation guard.
- `client/index.html`, `client/public/favicon.svg`, `client/public/favicon.ico` — Eliminated `/favicon.ico` `404`.
- `client/src/components/AuthScreen.tsx`, `client/src/i18n/translations.ts` — Pre-submit validation, `if (busy) return;` double-submit guard, and removal of `"warden123"` from client translations/production bundle.
- `server/src/__tests__/serverlessAndClient.test.ts` — Added unit tests for URI validation, Atlas `MongoServerError` / DNS `ENOTFOUND` classification, and frontend `network` / `timeout` error categories.

---

## Test Results

**Verified Commands (Run After Final Edit):**
- `npm --prefix client run typecheck` -> **Exited 0**
- `npm --prefix server run typecheck` -> **Exited 0**
- `npm run build` -> **Exited 0** (`dist/assets/index-YkS7uSpv.js`, `favicon.ico` & `favicon.svg` emitted)
- `Select-String -Path client/dist/assets/*.js -Pattern "warden123"` -> **0 matches**
- `npm --prefix server test` (`Vitest v2.1.9`, cached `MongoMemoryServer 6.0.14`) -> **3 test files passed, 17/17 tests passed, 0 failed, 0 skipped**

### Scenario Matrix

| Test case | Expected result | Observed result / Status |
|---|---|---|
| Valid registration | `201`, account + JWT, hashed pw | **PASS** (`201`, `hasToken: true`, `hasPasswordHash: false`) |
| Empty request body `{}` | Validation error `400` | **PASS** (`400`, `"Enter the warden name (1 to 100 characters)."`) |
| Missing name | Validation error `400` | **PASS** (`400`) |
| Missing username | Validation error `400` | **PASS** (`400`) |
| Missing password | Validation error `400` | **PASS** (`400`) |
| Invalid username (`bad@user`) | Validation error `400` | **PASS** (`400`) |
| Invalid password length (`123`) | Validation error `400` | **PASS** (`400`) |
| Duplicate username | `409` Conflict | **PASS** (`409`, `"This username is already taken. Pick another."`) |
| Concurrent duplicate registrations | Only one account created (`201` + `409`) | **PASS** (`Promise.all` -> `[201, 409]`) |
| Invalid JSON (`{bad`) | `400 INVALID_JSON` | **PASS** (`400 INVALID_JSON`) |
| Database unavailable (`ENOTFOUND` / timeout) | `503 DATABASE_UNAVAILABLE` | **PASS** (Vitest + `diag-suite.mjs`) |
| Missing/invalid JWT or Atlas auth `8000` | `500 CONFIGURATION_ERROR` | **PASS** (Vitest) |
| Invalid API route (`/api/auth/nonexistent`) | `404 NOT_FOUND` | **PASS** (`404 NOT_FOUND`) |
| Successful login | `200` with token | **PASS** (`200`, `hasToken: true`) |
| Incorrect password | `401` rejected | **PASS** (`401`) |
| Authenticated `/api/auth/me` | `200` warden JSON | **PASS** (`200`) |
| Invalid JWT | `401 AUTH_INVALID` | **PASS** (`401 AUTH_INVALID`) |
| Expired JWT | `401 AUTH_INVALID` | **PASS** (`401 AUTH_INVALID`) |
| Network interruption | `ApiError` category `'network'` | **PASS** (Vitest mock `fetch` reject) |
| Request timeout | `ApiError` category `'timeout'` | **PASS** (Vitest `AbortError`) |
| Unexpected HTML response | `ApiError` category `'unexpected_html'` | **PASS** (Vitest) |
| Multiple submit clicks | Duplicate submission prevented | **PASS (by code inspection)** (`if (busy) return;` + `disabled={busy}`, browser E2E UI click not automated) |
| Serverless cold start & repeated connection reuse | Single `mongoose.connect()` call reused | **PASS** (Vitest `ensureDatabase()` spy + live `/api/health` `200`) |
| Warden dashboard access (`/api/building`) | `200` authenticated response | **PASS** (`200 { building: null, floors: [] }`) |
| Cross-warden data access | Unauthorized / isolated access rejected | **PASS** (`api.test.ts` multi-warden test) |
| Live production `POST /api/auth/register` (`201` E2E) | Successful production DB write | **NOT VERIFIED** — Live Vercel currently returns `500 CONFIGURATION_ERROR` due to external Vercel `MONGODB_URI` / Atlas credential configuration (and no production test user written without explicit permission) |

---

## Remaining Issues

1. **Vercel Production `MONGODB_URI` / Atlas Credentials (External Configuration):**  
   Live `https://hostel-managment-1fo3.vercel.app` currently returns `500 CONFIGURATION_ERROR` on `/api/health/db` and `/api/auth/register`. Inspect Vercel Runtime Logs (searching `[REGISTER_ERROR]` or latest `requestId`), fix `MONGODB_URI` / Atlas DB user credentials / IP allowlist `0.0.0.0/0` (and rotate compromised secrets if previously exposed), then redeploy.
2. **Latest Local Code Changes Not Yet Pushed:**  
   The model recompilation guards, `"warden123"` client bundle cleanup, `busy` double-submit guard, and `[SERVERLESS_INIT]` / `[REGISTER_*]` logs added in this audit pass are currently in your local working tree awaiting commit & push.

---

## Vercel Redeployment Instructions

1. **Stage, commit, and push the updated source files to GitHub `main`:**
   ```bash
   git add server/src/createApp.ts server/src/config/env.ts server/src/serverless.ts server/src/routes/auth.ts server/src/models/ client/src/components/AuthScreen.tsx client/src/i18n/translations.ts server/src/__tests__/serverlessAndClient.test.ts REGISTRATION_API_FIX_REPORT.md
   git commit -m "Harden serverless registration logging, model guards, and client bundle safety"
   git push origin main
   ```
2. **Verify Vercel Environment Variables (`Settings -> Environment Variables` for Production):**
   - `MONGODB_URI` = valid `mongodb+srv://...` string from MongoDB Atlas (URL-encode any special password chars)
   - `JWT_SECRET` = strong random secret (rotated if previously exposed)
   - `CRON_SECRET` = strong random secret for `/api/cron/daily-payments`
   - Node.js version = `22.x`, Root Directory = `.`
3. **Trigger Redeploy** in Vercel (**Deployments -> Redeploy**).
4. **Verify Live:**
   - `GET https://hostel-managment-1fo3.vercel.app/favicon.ico` -> `200`
   - `GET https://hostel-managment-1fo3.vercel.app/api/health` -> `200` (`"dbState": "connected"` once DB route warms up)
   - `GET https://hostel-managment-1fo3.vercel.app/api/health/db` -> `200` (`{"status":"ok","db":"connected"}`)
   - Submit registration form in UI -> creates warden (`201`), stores `hbt_warden_token`, and opens Setup Wizard / Dashboard.

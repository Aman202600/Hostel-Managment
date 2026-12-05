# Registration API Diagnostic Report

**Target Deployment:** `https://hostel-managment-1fo3.vercel.app`  
**Failing Endpoint:** `POST /api/auth/register`  
**Repository:** Hostel Bed Tracker (`c:\Users\amanm\Desktop\Intershala\Hostel Management`)  
**Audit Date:** 2026-12-05 (against commit `aab660e` deployed state)  
**Scope:** Investigation and diagnostic report only — **no source code was modified during this audit**.

---

## 1. Executive Summary

Live probing of `https://hostel-managment-1fo3.vercel.app` proves two critical facts:

1. **The previous ESM / CommonJS boot crash (`/var/task/app.js` `SyntaxError: Cannot use import statement outside a module`) is no longer occurring in live production.**  
   `GET https://hostel-managment-1fo3.vercel.app/api/health` now returns **HTTP `200`** JSON (`{"status":"ok","service":"hostel-bed-tracker-server","dbState":"disconnected",...}`) with an `X-Request-Id` header, proving that Vercel Services boots the Express application and routes `/api/*` requests into Express cleanly.

2. **Registration (`POST /api/auth/register`) is still blocked in live production by a database connection failure combined with an incomplete global error-handler classification:**
   - `GET /api/health/db` returns **HTTP `503`** JSON: `{"status":"error","db":"disconnected","error":"Database connection unavailable.","code":"DATABASE_UNAVAILABLE"}`.
   - `POST /api/auth/register` (even with an empty body `{}`) returns **HTTP `500`** JSON: `{"error":"Something went wrong on our side. Please try again.","code":"INTERNAL_ERROR"}`.
   - **Why both responses happen together:** Before any `/api/auth/register` validation or controller code executes, `beforeRoutes` middleware (`server/src/serverless.ts:102-110`) awaits `ensureDatabaseAndWarden()`. `ensureDatabase()` (`server/src/serverless.ts:47-82`) passes `assertDatabaseConfig()` and `assertJwtConfigValue()` (proving `MONGODB_URI` and `JWT_SECRET` are present in Vercel production), then fails inside `mongoose.connect()`. Because `server/src/createApp.ts:278-285` only classifies 7 explicit error names (`MongoServerSelectionError`, `MongooseServerSelectionError`, `MongoNetworkError`, `MongoNetworkTimeoutError`, `MongoWaitQueueTimeoutError`, `MongoAPIError`, `MongooseError`) as `503 DATABASE_UNAVAILABLE`, non-listed connection errors — including **`MongoServerError`** (Atlas authentication failures), **`MongoParseError`** (invalid URI options), and **Node DNS/socket `Error`s** (`querySrv ENOTFOUND` / `ESERVFAIL`, e.g., unencoded `@` in password or invalid/paused cluster host) — return **`503 DATABASE_UNAVAILABLE`** on `/api/health/db` (which treats every non-`ConfigError` as `503`) while falling through to generic **`500 INTERNAL_ERROR`** on `/api/auth/register`.

3. **The `404` browser console error is independent:** `GET https://hostel-managment-1fo3.vercel.app/favicon.ico` returns HTTP `404 NOT_FOUND` (`x-vercel-error: NOT_FOUND`) because `client/index.html` defines no icon and `client/public/favicon.ico` does not exist.

---

## 2. Project Architecture & Frontend-to-Backend Map

```text
Root (package.json, vercel.json)
 ├── client/  (React 18 + TypeScript + Vite 6 + Tailwind CSS, Framework: "vite")
 │     ├── index.html                        (SPA shell — no favicon link/file)
 │     ├── src/components/AuthScreen.tsx     (Login & Register UI form)
 │     ├── src/api/client.ts                 (buildApiUrl + request<T> + ApiError)
 │     └── src/App.tsx                       (Session check /api/auth/me + Auth state)
 │
 └── server/  (Express 4 + Mongoose 8.9.5 + TypeScript ESM, Framework: "express")
       ├── src/app.ts                        (Vercel Express service entrypoint)
       ├── src/serverless.ts                 (Cached Mongoose init + createApp hooks)
       ├── src/index.ts                      (Local Node server entry + cron scheduler)
       ├── src/createApp.ts                  (CORS, JSON parser, health routes, router mounts, error handler)
       ├── src/config/env.ts                 (Env parsing, ConfigError validation)
       ├── src/middleware/rateLimit.ts       (In-memory per-IP rate limiter)
       ├── src/middleware/asyncHandler.ts    (Async promise rejection forwarder)
       ├── src/middleware/auth.ts            (JWT sign/verify + requireWarden guard)
       ├── src/routes/auth.ts                (/login, /register, /me, ensureDefaultWarden)
       └── src/models/Warden.ts              (Mongoose Warden schema & unique username index)
```

### Communication Path (Production on Vercel Services)
1. Browser loads `/` -> served by Vercel `client` static service (`client/dist/index.html` + `client/dist/assets/index-*.js`).
2. `VITE_API_URL` is unset in `client` (`client/.env.example`), so `buildApiUrl('/api/auth/register')` produces relative URL `/api/auth/register`.
3. `vercel.json` rewrites `/api/(.*)` to `destination: { "service": "server" }`, which invokes the Node.js `22.x` serverless function anchored at `server/src/app.mjs` (compiled from `server/src/app.ts` via `@vercel/backends`).

---

## 3. Confirmed Root Causes

| ID | Summary | Evidence |
|---|---|---|
| **RC-1 (Active)** | **Database connection fails in Vercel production during `ensureDatabase()` before `/api/auth/register` executes** | Live `GET /api/health` returned `200` with `"dbState":"disconnected"`; live `GET /api/health/db` returned `503` with `"code":"DATABASE_UNAVAILABLE"`; `POST /api/auth/register` with `{}` returned `500` instead of `400` validation error (`Enter the warden name...`). |
| **RC-2 (Active)** | **Global error middleware misses MongoDB driver / DNS connection error types and masks them as `500 INTERNAL_ERROR`** | `server/src/createApp.ts:278-285` omits `MongoServerError`, `MongoParseError`, `BSONError`, and Node `Error` objects carrying DNS/network codes (`ENOTFOUND`, `ESERVFAIL`, `EAI_AGAIN`, `ECONNREFUSED`, `ETIMEDOUT`, `ETIMEOUT`), whereas `/api/health/db` (`createApp.ts:167-169`) maps all non-`ConfigError` failures to `503 DATABASE_UNAVAILABLE`. Reproduced locally: both `querySrv ENOTFOUND` (e.g., unencoded `@` in password or non-existent SRV host) and `MongoParseError` produced **`503` on `/api/health/db` and `500 INTERNAL_ERROR` on `/api/auth/register`**. |
| **RC-3 (Active, Independent)** | **Missing favicon causes `404` on page load** | Live `GET /favicon.ico` returned `404 NOT_FOUND` (`x-vercel-error: NOT_FOUND`). `client/index.html` has no `<link rel="icon">` and no `client/public/favicon.ico` exists. |
| **RC-4 (Resolved)** | **Prior ESM crash in `/var/task/app.js` (`SyntaxError: Cannot use import statement outside a module`)** | Fixed in commit `aab660e` (`vercel.json` `buildCommand`, `server/package.json` `vercel-build` + `engines.node: "22.x"`, `server/src/app.ts` type export). Verified live: `/api/health` responds HTTP `200` JSON with `X-Request-Id`. |

---

## 4. Potential Root Causes (Pending Vercel Log / Dashboard Confirmation)

Because Vercel runtime logs and MongoDB Atlas account settings are outside local repository access, the exact underlying MongoDB failure causing RC-1/RC-2 cannot be read directly without inspecting Vercel Function Logs (`requestId: 17deb094-e519-4c24-8630-3e1b02b6` / `310ccf68-5c27-4fc2-8d49-0405f5fa90f8`). Based on the reproduced `< 2.5s` `503`/`500` mismatch (distinct from a 5s `MongoServerSelectionError` timeout which already returns `503`), the most probable causes are:

1. **P-A — Atlas authentication failure (`MongoServerError` / `bad auth : authentication failed`)**: Invalid database username/password in `MONGODB_URI`, or database user lacks read/write role on target DB. Throws `name: 'MongoServerError'` -> `/api/health/db` returns `503`, `/api/auth/register` returns `500 INTERNAL_ERROR`.
2. **P-B — Unescaped special characters in `MONGODB_URI` password**: Unencoded `@`, `:`, `/`, `?`, `#`, `[`, `]`, or `%` inside `MONGODB_URI` splits the URI authority after `@`, producing `querySrv ENOTFOUND _mongodb._tcp.<fragment>` (~2s, `err.name === 'Error'`, `err.code === 'ENOTFOUND'`). Passes `env.ts` regex validation, fails `/api/health/db` with `503`, and fails `/api/auth/register` with `500 INTERNAL_ERROR`.
3. **P-C — Incorrect Atlas hostname, deleted/paused cluster, or malformed URI option (`MongoParseError`)**: Throws `ENOTFOUND`/`ESERVFAIL` or `MongoParseError` -> matches `503` on `/api/health/db` and `500 INTERNAL_ERROR` on `/api/auth/register`.
4. **P-D — Missing `err.name` and `err.code` in structured error logs**: `createApp.ts:291-301` logs `err.message`, `status`, and `errorCategory` without `errorName` or `errorCode`, slowing log-based triage.

---

## 5. File-Level Error Report

| Error ID | Severity | Exact File Path | Line Number | Error Description | Supporting Evidence | Recommended Fix | Verification Status |
|---|---|---|---|---|---|---|---|
| **ERR-01** | **P0 (Critical)** | `server/src/createApp.ts` | 261–289 | Global error handler omits `MongoParseError`, `MongoServerError`, `MongoRuntimeError`, `BSONError`, and Node DNS/network errors (`ENOTFOUND`, `ESERVFAIL`, `EAI_AGAIN`, `ECONNREFUSED`, `ETIMEDOUT`, `ETIMEOUT`), returning opaque `500 INTERNAL_ERROR` instead of `500 CONFIGURATION_ERROR` or `503 DATABASE_UNAVAILABLE`. | Live `GET /api/health/db` returns `503 DATABASE_UNAVAILABLE` while `POST /api/auth/register` returns `500 INTERNAL_ERROR`. Reproduced locally in `diag-suite.mjs` with `MongoParseError` and `ENOTFOUND` SRV URIs. | Classify `MongoParseError` and `MongoServerError` (`code: 18`/`8000` auth errors) cleanly (and map remaining `Mongo*Error` + Node DNS/network `err.code` values to `503 DATABASE_UNAVAILABLE`) so `/api/health/db` and `/api/auth/register` classify identically without exposing credentials. | Verified locally by reproduction; fix awaiting approval. |
| **ERR-02** | **P0 (Critical — Env/Infra)** | Vercel Dashboard `MONGODB_URI` & Atlas Config | N/A | Live `mongoose.connect()` fails in Vercel production despite `MONGODB_URI` passing regex validation (`assertDatabaseConfig()`). | Live `GET /api/health` shows `dbState: "disconnected"`, live `GET /api/health/db` returns `503 DATABASE_UNAVAILABLE` (`bom1::iad1`), live `POST /api/auth/register` returns `500`. | Inspect Vercel Runtime Logs for `requestId`s, verify Atlas credentials, URL-encode special characters in `MONGODB_URI` password, confirm cluster active & Network Access allows `0.0.0.0/0`, redeploy. | Verified failing on live URL; external config requires user action. |
| **ERR-03** | **P1 (High)** | `server/src/createApp.ts` | 166–190 | `/api/health/db` maps *all* non-`ConfigError` connection failures (including `MongoParseError` and Atlas `bad auth` configuration mistakes) to `503 DATABASE_UNAVAILABLE`, masking credential/URI errors as transient downtime and diverging from lines 278–285. | Lines 167–169 check only `err instanceof ConfigError \|\| err.name === 'ConfigError'` and hardcode `503 DATABASE_UNAVAILABLE` for everything else. | Share one error classification helper between `/api/health/db` and global error middleware so URI/auth misconfigurations report `500 CONFIGURATION_ERROR` (safely) and network/cluster outages report `503 DATABASE_UNAVAILABLE`. | Verified by inspection + reproduction; fix awaiting approval. |
| **ERR-04** | **P2 (Medium)** | `server/src/createApp.ts` | 291–301 | Error logger omits `errorName` (`err.name`) and `errorCode` (`err.code`), making it harder to tell `MongoServerError` vs `ENOTFOUND` vs unhandled app exception in Vercel logs. | Lines 292–300 log `level`, `requestId`, `method`, `path`, `status`, `errorCategory`, `message` only. | Include `errorName: err.name` and `...(err.code !== undefined ? { errorCode: err.code } : {})` in server-side `console.error` JSON only (never send to client). | Verified by inspection; fix awaiting approval. |
| **ERR-05** | **P2 (Medium — Independent)** | `client/index.html` & `client/public/` | 1–18 | Missing favicon produces an HTTP `404` on every browser load. | Live `GET /favicon.ico` returned `404 NOT_FOUND` (`x-vercel-error: NOT_FOUND`); `client/index.html` has no `<link rel="icon">` and no `favicon.ico` asset exists. | Add `client/public/favicon.svg` (or `.ico`) and `<link rel="icon" ...>` in `client/index.html`. | Verified on live deployment; fix awaiting approval. |
| **ERR-06** | **P3 (Low)** | `client/src/components/AuthScreen.tsx` | 65–126 | `<form noValidate>` skips client-side empty/length/username format checks before network submission, forcing an unnecessary `/api/auth/register` round-trip on typoed input. | `AuthScreen.tsx:65` uses `noValidate`; `username` allows `@` client-side while `auth.ts:23` enforces `/^[a-z0-9._-]{3,64}$/`. | Add client-side pre-submit validation matching server rules (using existing `translate` or clear error text). | Verified by inspection; fix awaiting approval. |
| **ERR-07** | **P3 (Low)** | `server/src/middleware/rateLimit.ts` | 23–65 | Auth rate limiter stores buckets in process-local memory (`Map`), so limits reset across Vercel serverless instances. | `rateLimit.ts:24` uses `new Map<string, Bucket>()`. | Document limitation; if distributed brute-force protection is required later, back with Redis/Upstash. Not causing current `500`. | Verified by inspection (non-blocking). |
| **ERR-08** | **P0 (Historical)** | `vercel.json`, `package.json`, `server/package.json`, `server/src/app.ts` | Various | Previous ESM `/var/task/app.js` crash on Node 26.x (`SyntaxError: Cannot use import statement outside a module`). | Fixed in commit `aab660e`; verified locally with `vercel build` + Node 22 and live via `GET /api/health` -> `200`. | None required (already applied). | **Verified Resolved**. |

---

## 6. Request Lifecycle Report (`POST /api/auth/register`)

| Stage | File & Function | Line(s) | Expected Behavior | Actual Live Behavior | Status |
|---|---|---|---|---|---|
| 1. Registration Form | `client/src/components/AuthScreen.tsx` (`AuthScreen` `<form>`) | 65–126 | User switches to `register` mode, enters `name`, `username`, `password`, submits form. | Works as expected (`noValidate` delegates validation to backend). | OK |
| 2. Submit Handler | `client/src/components/AuthScreen.tsx` (`handleSubmit`) | 27–42 | Calls `api.register(name, username, password)`. | Calls `api.register` and displays caught error message. | OK |
| 3. API Client | `client/src/api/client.ts` (`api.register` -> `request`) | 58–83, 133–282, 293–300 | `buildApiUrl('/api/auth/register')` -> `/api/auth/register` (since `VITE_API_URL` unset); sends `POST` JSON with `Content-Type: application/json`, parses JSON response. | Compiled `index-CNPpyZLK.js:40` invokes `fetch('/api/auth/register', ...)`. Receives HTTP `500` JSON. | OK |
| 4. Vercel Edge Routing | `vercel.json` (`rewrites`) | 15–21 | Matches `/api/(.*)` -> routes to `services.server`. | Correctly invokes `server` Lambda (`x-vercel-id: bom1::iad1::...`). No duplicate `/api/api`. | OK |
| 5. Serverless Entry | `server/src/app.ts` -> bundled `server/src/app.mjs` | 1–7 | Imports `serverlessApp` (`server/src/serverless.ts`) under ESM `"type": "module"` on Node `22.x`. | Succeeds (verified by `GET /api/health` -> `200`). | OK |
| 6. Global Middleware | `server/src/createApp.ts` (`createApp`) | 79–133 | Assigns `X-Request-Id`, checks CORS (`isSameHostOrigin`), parses `express.json`. | Succeeds (`X-Request-Id` header returned on live `500`). | OK |
| 7. **DB Init Hook (`beforeRoutes`)** | `server/src/serverless.ts` (`ensureDatabaseAndWarden` -> `ensureDatabase`) | 47–99, 101–110 | Validates `MONGODB_URI` & `JWT_SECRET` (`ConfigError` if bad), connects Mongoose, attaches listeners, proceeds to routes. | **FAILS HERE (earliest failure point).** `assertDatabaseConfig()` passes, then `mongoose.connect(uri)` rejects; `next(err)` aborts request before `authRouter`. | **FAILED** |
| 8. Global Error Middleware | `server/src/createApp.ts` (4-arg error middleware) | 234–309 | Should map DB connectivity errors to `503 DATABASE_UNAVAILABLE` and URI/auth config errors to `500 CONFIGURATION_ERROR`. | Error does not match `createApp.ts:278-285` allowlist -> returns **`500 INTERNAL_ERROR`**. | **MASKED** |
| 9. Rate Limiter / Router / Controller / Model | `server/src/middleware/rateLimit.ts`, `server/src/routes/auth.ts` (`authRouter.post('/register')`), `server/src/models/Warden.ts` | `auth.ts:92-160`, `Warden.ts:1-25` | Rate limit, validate `name`/`username`/`password`, hash via `bcryptjs`, create `Warden`, sign 30d HS256 JWT, return `201`. | **Never reached in live production.** Works correctly when DB is connected (verified locally with MongoDB `6.0.14`). | NOT REACHED LIVE / PASSES LOCALLY |

---

## 7. ES Module / CommonJS Investigation

- **Root `package.json`** (`c:\Users\amanm\Desktop\Intershala\Hostel Management\package.json:5-8`): `"type": "module"`, `"engines": { "node": "22.x" }`.
- **Server `server/package.json`** (`server/package.json:5-15`): `"type": "module"`, `"engines": { "node": "22.x" }`, `"vercel-build"` removes `server/dist` and runs `tsc --noEmit`.
- **Client `client/package.json`** (`client/package.json:5-8`): `"type": "module"`, `"engines": { "node": "22.x" }`.
- **TypeScript (`server/tsconfig.json:3-5`)**: `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`. All relative imports in `server/src/**/*.ts` consistently use explicit `.js` extensions (e.g., `import serverlessApp from './serverless.js';` in `server/src/app.ts:2`). No `require()` or `module.exports` exists anywhere in `server/src` or `client/src`.
- **Why the previous crash occurred & why it is resolved now:** Previously, `@vercel/backends` ran `npm run build` (`tsc`), discovered `server/dist/app.js`, and flattened `server/dist/**` to `/var/task/app.js` while leaving `server/package.json` inside `/var/task/server/`, stripping ESM scope from `/var/task/app.js`. Removing `dist` during `vercel-build` forces `@vercel/backends` into `rolldown` + `nodeFileTrace`, emitting `/var/task/server/src/app.mjs` alongside `/var/task/server/package.json` under `nodejs22.x`.
- **Verification on live production (`2026-12-05T08:00:41Z`):** `GET /api/health` returned HTTP `200` JSON, confirming no remaining ESM/CommonJS conflict in production.

---

## 8. Vercel Configuration Report

- **Root Directory:** Repository root (`.`) with multi-service `vercel.json` (`services.client` at `client/` with `vite`, `services.server` at `server/` with `express`, entrypoint `src/app.ts`).
- **Build & Runtime:** `services.server.buildCommand` runs `npm run vercel-build` -> cleans `dist` and runs `tsc --noEmit`; `.vc-config.json` resolves `"handler": "server/src/app.mjs"`, `"runtime": "nodejs22.x"`, `"framework": { "slug": "express" }`.
- **Rewrites & Prefix Handling:** `vercel.json:15-28` routes `/api/(.*)` to `server` and `/(.*)` to `client`. Frontend uses `/api/...` directly (`vite.config.ts` proxies `/api` locally, Vercel routes `/api/(.*)` in production) — zero `/api/api` duplication.
- **No `app.listen()` in Serverless:** `server/src/index.ts:64-68` checks `isServerlessRuntime = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME)` before running `main()`/`app.listen()`, and `vercel.json` points to `src/app.ts` (`serverless.ts`), which exports the Express `app` without listening or starting `node-cron`.
- **Local vs Production Difference:** Locally, `npm run build` uses `server/package.json` `build` (`tsc -p tsconfig.json` -> `dist/`), and Express serves static `client/dist` (`createApp.ts:213-222`). In Vercel, static assets are served by the `client` service (`resolveClientDist()` returns `null` when `process.env.VERCEL` is truthy), and Vercel Cron invokes `/api/cron/daily-payments` (`30 3 * * *`).

---

## 9. Environment Variable Report

Only variables actually referenced in `server/src` or `client/src` are required. (Generic variables from the prompt such as `DATABASE_URL`, `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `SMTP_*` are **not referenced** anywhere in this codebase.)

| Variable Name | File(s) Used | Purpose | Required in Prod? | Absence Breaks Registration? | Production Verification Status |
|---|---|---|---|---|---|
| `MONGODB_URI` | `server/src/config/env.ts:59,69,83-103` | MongoDB Atlas connection string (`mongodb+srv://...` or `mongodb://...`) | **Yes** | **Yes** (ConfigError / DB fail) | **Indirectly verified present & valid prefix/non-localhost** (live `/api/health/db` returned `503` instead of `500 CONFIGURATION_ERROR`), **but target connection fails at runtime** (exact URI/auth/cluster unreachable without logs). |
| `JWT_SECRET` | `server/src/config/env.ts:60,70,105-118`, `server/src/middleware/auth.ts:20,24,55` | HS256 JWT signing & verification key | **Yes** | **Yes** (`ensureDatabase()` & `register` assert it) | **Indirectly verified present & non-placeholder** (passes `assertJwtConfigValue()` in `ensureDatabase()`). |
| `NODE_ENV` | `server/src/config/env.ts:40` | Production mode detection | Set by Vercel | No (combined with `VERCEL`) | Set by Vercel (`production`). |
| `VERCEL` / `VERCEL_ENV` / `VERCEL_URL` / `VERCEL_BRANCH_URL` / `VERCEL_PROJECT_PRODUCTION_URL` / `AWS_LAMBDA_FUNCTION_NAME` | `server/src/config/env.ts:41-46`, `server/src/createApp.ts:22,44-46`, `server/src/index.ts:65` | Serverless detection, disable local static serve, auto-allow Vercel preview/prod CORS origins | Platform-injected | Only if absent on Vercel | Verified active (`X-Vercel-Id` & non-HTML backend responses present). |
| `CRON_SECRET` | `server/src/config/env.ts:63,73-74,120-133`, `server/src/routes/payments.ts` | Authorizes `/api/cron/daily-payments` (`ENABLE_CRON` optional) | If cron active | No (not asserted by `ensureDatabase()`) | Unverified externally (does not block `/api/auth/register`). |
| `CORS_ORIGINS` / `CLIENT_URL` | `server/src/config/env.ts:53-54,78-79`, `server/src/createApp.ts:30-54,229` | Additional allowed CORS origins | Optional on same-origin Vercel | No (same-origin `isSameHostOrigin` allows request) | Verified not blocking (`POST /api/auth/register` reached Express, not `403 CORS_DENIED`). |
| `PORT` | `server/src/config/env.ts:57-58`, `server/src/index.ts:58` | Local HTTP listen port (`4000` default) | No (unused on Vercel) | No | N/A in serverless. |
| `ALLOW_DEMO_SEED` / `USE_IN_MEMORY_DB` / `VITEST` / `CRON_SCHEDULE` / `CRON_TIMEZONE` | `server/src/config/env.ts:61-62,75-77`, `server/src/createApp.ts:88`, `server/src/middleware/rateLimit.ts:27` | Non-production seeding/testing/cron schedule | No (explicitly blocked in prod for seed/memory DB) | No | N/A (`isProduction` forces demo seed & memory DB off). |
| `VITE_API_URL` | `client/src/api/client.ts:60` | Optional split-origin API URL | Optional (leave unset) | Only if misconfigured with wrong host/path | Verified working in live build (`POST` targeted `/api/auth/register`). |
| `VITE_SHOW_DEMO_HINT` | `client/src/components/AuthScreen.tsx:21` | Show demo login hint in non-prod | Optional | No | N/A. |

---

## 10. Database Diagnostic Report

- **Technology & Driver:** MongoDB via `mongoose@^8.9.5`.
- **Connection Initialization & Pooling (`server/src/serverless.ts:11-99`):**
  - Uses `globalThis.__hbtMongooseCache` (`conn`, `promise`, `seededPromise`, `listenersAttached`) for safe Lambda warm reuse and concurrent cold-start coalescing.
  - Resets `cache.promise = null` and `cache.conn = null` on failure, `disconnected`, or `error` events.
  - Connects with `{ serverSelectionTimeoutMS: 5000, maxPoolSize: 10 }` (`serverless.ts:65-69`).
  - Awaits `ensureDatabaseAndWarden()` before executing any `/api/*` route handler except `/api/health` and `/api/health/db` (`createApp.ts:140-195`).
- **Schema Compatibility (`server/src/models/Warden.ts:13-23`):**
  - `username`: `{ type: String, required: true, unique: true, lowercase: true, trim: true }`
  - `name`: `{ type: String, required: true, trim: true }`
  - `passwordHash`: `{ type: String, required: true }`
  - `role`: `{ type: String, enum: ['warden'], default: 'warden', required: true }`
  - `buildingId`: `{ type: Schema.Types.ObjectId, ref: 'Building', default: null }`
  - `tenantScoped`: `{ type: Boolean, default: false }`
  - No missing required fields or migrations; `auth.ts:131-137` supplies all required fields (`username`, `name`, `passwordHash`, `role: 'warden'`, `tenantScoped: true`).
- **Confirmed Database Problem on Live Production:** `mongoose.connection.readyState` never reaches `1` (`connected`); `GET /api/health/db` fails with `503 DATABASE_UNAVAILABLE` within ~1.5–2.2 seconds rather than a 5.0-second timeout, strongly indicating an Atlas credential (`MongoServerError` bad auth), URL-encoding/DNS SRV (`ENOTFOUND`), or paused/missing cluster error rather than a pure TCP drop.

---

## 11. Registration Controller Line-by-Line Audit (`server/src/routes/auth.ts:92-160`)

- **Async Safety (`lines 92-95`):** Wrapped in `asyncHandler(...)` (`server/src/middleware/asyncHandler.ts:12-16`), guaranteeing rejected promises forward cleanly to Express error middleware.
- **Rate Limiting (`lines 16-21, 94`):** `authRateLimiter` (20 req/min/IP).
- **Body Extraction & Validation (`lines 96-117`):** Trims/lowercases `username`, trims `name`, reads `password`. Validates `name` (1–100 chars), `username` (3–64 chars matching `/^[a-z0-9._-]{3,64}$/`), `password` (6–128 chars). Note: `@` in `username` is rejected cleanly with `400` because `AuthScreen` uses a username login, not email.
- **JWT Pre-check (`line 120`):** Calls `assertJwtConfig()` before creating a DB document so missing JWT config never leaves an orphaned `Warden` row.
- **Duplicate Handling (`lines 122-144`):** Checks `Warden.findOne({ username })` (`409`) and catches Mongo `code === 11000` race conditions on `Warden.create()` (`409`), rethrowing all other errors.
- **Password Hashing (`line 128`):** `await bcrypt.hash(password, 10)` using `bcryptjs@^2.4.3` (pure JS, no native binary issue on Vercel Linux).
- **Token Signing & Rollback (`lines 146-158`):** Signs 30-day `HS256` token via `signWardenToken(payload)`, cleans up the created `Warden` on signing error, and responds once with `res.status(201).json({ token, warden: payload })`.
- **Verdict:** **No functional defect in `authRouter.post('/register')`**. Verified locally end-to-end across valid, invalid, duplicate, and concurrent cases.

---

## 12. Frontend Integration Report

- **Source Mapping of `index-CNPpyZLK.js:40`:** Inspected locally built `client/dist/assets/index-CNPpyZLK.js` (line 40, offset 60542): `E=await fetch(Y,{...P,headers:K,signal:O.signal}),U=await E.text()`, corresponding directly to **`client/src/api/client.ts:176-182`**. Browser DevTools highlights that line whenever any `fetch()` inside `request<T>()` fails with HTTP 4xx/5xx or a network error — it is not a `fetch` bug.
- **Payload & Headers Check (`AuthScreen.tsx:27-36`, `client.ts:144-147,293-300`):** Sends `POST /api/auth/register`, `Content-Type: application/json`, `auth: false` (no stale Bearer token attached), JSON `{ name, username, password }` — exact 1:1 match with `server/src/routes/auth.ts:96-98`.
- **No `/api/api` Duplication (`client.ts:58-83`):** Verified `buildApiUrl('/api/auth/register')` produces `/api/auth/register` cleanly when `VITE_API_URL` is unset or even if set with trailing `/api`.
- **Error Handling (`AuthScreen.tsx:37-39`, `client.ts:237-259`):** Correctly extracts server JSON `error` message (`Something went wrong on our side. Please try again.`) and preserves `status`, `requestId`, `category`, and `serverCode` on `ApiError`.

---

## 13. Prioritized Fix Plan (Awaiting Approval Before Implementation)

### P0 — Prevents Backend Startup / Accurate API Error Execution

#### Fix P0-1: Inspect and Repair Production `MONGODB_URI` & Atlas Access (Operational / Dashboard)
- **Where:** Vercel Project Settings (`hostel-managment-1fo3`) -> **Environment Variables** + **Logs** (`requestId: 310ccf68-5c27-4fc2-8d49-0405f5fa90f8` or latest `/api/health/db` log) + **MongoDB Atlas**.
- **Action:**
  1. Open Vercel Runtime Logs for `/api/health/db` or `/api/auth/register` to view the logged JSON `"message"` from `createApp.ts:299`.
  2. In MongoDB Atlas: ensure the cluster is active (not paused), Database User password matches, and Network Access includes `0.0.0.0/0` (plus `/` Vercel egress).
  3. URL-encode any reserved characters (`@` -> `%40`, `:` -> `%3A`, `/` -> `%2F`, `?` -> `%3F`, `#` -> `%23`, `%` -> `%25`) inside the password portion of `MONGODB_URI` in Vercel Production & Preview variables, without surrounding quotes.
  4. Trigger a Vercel redeploy so functions pick up updated env vars cleanly.
- **Expected Outcome:** `GET /api/health` transitions to `"dbState": "connected"`, `GET /api/health/db` returns HTTP `200`, and `POST /api/auth/register` reaches `authRouter` cleanly.

#### Fix P0-2: Classify All Mongo Driver, URI Parse, Auth, and DNS Errors Consistently
- **Exact File:** `server/src/createApp.ts` (Lines 166–190 and Lines 261–301)
- **Existing Code (`server/src/createApp.ts:277-301`):**
```ts
      } else if (
        err.name === 'MongoServerSelectionError' ||
        err.name === 'MongooseServerSelectionError' ||
        err.name === 'MongoNetworkError' ||
        err.name === 'MongoNetworkTimeoutError' ||
        err.name === 'MongoWaitQueueTimeoutError' ||
        err.name === 'MongoAPIError' ||
        err.name === 'MongooseError'
      ) {
        status = 503;
        errorCategory = 'DATABASE_UNAVAILABLE';
        clientMessage = 'Database connection unavailable. Please try again in a moment.';
      }

      console.error(
        JSON.stringify({
          level: 'error',
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          status,
          errorCategory,
          message: err.message,
        })
      );
```
- **Proposed Replacement Code (shared helper cleanly reused by both `/api/health/db` and global error middleware):**
```ts
function classifyInfrastructureError(
  err: Error & { code?: number | string }
): { status: number; code: string; message: string; healthMessage: string } | null {
  const isConfig =
    err instanceof ConfigError ||
    err.name === 'ConfigError' ||
    err.name === 'MongoParseError' ||
    (err.name === 'MongoServerError' && (err.code === 18 || err.code === 8000));

  if (isConfig) {
    return {
      status: 500,
      code: 'CONFIGURATION_ERROR',
      message: 'Server configuration is missing or invalid. Contact support.',
      healthMessage: 'Server environment configuration is invalid or missing.',
    };
  }

  const networkDnsCodes = new Set(['ENOTFOUND', 'ESERVFAIL', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT', 'ETIMEOUT']);
  const isDbUnavailable =
    err.name === 'MongoServerSelectionError' ||
    err.name === 'MongooseServerSelectionError' ||
    err.name === 'MongoNetworkError' ||
    err.name === 'MongoNetworkTimeoutError' ||
    err.name === 'MongoWaitQueueTimeoutError' ||
    err.name === 'MongoAPIError' ||
    err.name === 'MongoServerError' ||
    err.name === 'MongooseError' ||
    (typeof err.code === 'string' && networkDnsCodes.has(err.code));

  if (isDbUnavailable) {
    return {
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Database connection unavailable. Please try again in a moment.',
      healthMessage: 'Database connection unavailable.',
    };
  }

  return null;
}
```
And inside `console.error(...)` (`createApp.ts:291-301` & `170-180`), add safe diagnostic fields:
```ts
      errorName: err.name,
      ...(err.code !== undefined ? { errorCode: err.code } : {}),
```
- **Expected Outcome:** `/api/health/db` and `/api/auth/register` report identical status codes (`500 CONFIGURATION_ERROR` on invalid URI/Atlas auth errors; `503 DATABASE_UNAVAILABLE` on transient outages/DNS timeouts), and Vercel logs expose exact `errorName` + `errorCode` without leaking secrets or stack traces.

---

### P1 — Prevents Ambiguous Diagnostics / Config Mistakes Early

#### Fix P1-1: Validate URI Special Characters in `assertDatabaseConfig()`
- **Exact File:** `server/src/config/env.ts` (Lines 83–103)
- **Existing Code (`server/src/config/env.ts:91-93`):**
```ts
  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new ConfigError('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  }
```
- **Proposed Enhancement:** Add a safe parse check (after scheme validation) checking URL authority syntax via Node's `new URL(uri.replace(/^mongodb(\+srv)?:\/\//i, 'https://'))` (catching `ERR_INVALID_URL` caused by unencoded `@` / spaces / brackets in credentials without ever logging the URI).
- **Expected Outcome:** Unencoded special characters in `MONGODB_URI` fail deterministically with `ConfigError` (`500 CONFIGURATION_ERROR`) in `< 1ms` instead of throwing an unmapped DNS `ENOTFOUND` error against a password fragment.

---

### P2 — Causes Browser Console Error (`404`)

#### Fix P2-1: Add App Icon Asset to Eliminate `/favicon.ico` `404`
- **Exact Files:** `client/public/favicon.svg` (new) and `client/index.html` (Lines 6–13)
- **Existing Code (`client/index.html:4-7`):**
```html
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Hostel Bed Tracker</title>
```
- **Proposed Replacement:** Add `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />` plus minimal `client/public/favicon.svg` (and optionally redirect `/favicon.ico` or configure Vercel/Vite icon).
- **Expected Outcome:** Eliminates `Failed to load resource: 404` for the icon on page load.

---

### P3 — UX & Maintainability Improvements

#### Fix P3-1: Add Client-Side Pre-Validation in `AuthScreen.tsx`
- **Exact File:** `client/src/components/AuthScreen.tsx` (Lines 27–42)
- **Existing Code (`client/src/components/AuthScreen.tsx:27-36`):**
```ts
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
```
- **Proposed Improvement:** Before setting `busy = true` in `register` mode, validate `name.trim()`, `username.trim()` against `/^[a-z0-9._-]{3,64}$/` (case-insensitive), and `password.length >= 6` locally, avoiding unnecessary failing network calls on simple typos.
- **Expected Outcome:** Immediate user feedback without noisy network errors for client-side typos.

---

## 14. Testing Report

### Executed Commands & Observed Outcomes

1. **Non-destructive Live Production Probe (`2026-12-05T08:00:41Z`)** against `https://hostel-managment-1fo3.vercel.app`:
   - `GET /` -> **`200`** (`text/html`)
   - `GET /favicon.ico` -> **`404`** (`x-vercel-error: NOT_FOUND`)
   - `GET /api/health` -> **`200`** `{"status":"ok","service":"hostel-bed-tracker-server","dbState":"disconnected","timestamp":"2026-12-05T08:00:41.990Z"}`
   - `GET /api/health/db` -> **`503`** `{"status":"error","db":"disconnected","error":"Database connection unavailable.","code":"DATABASE_UNAVAILABLE","requestId":"17deb094-e519-4c24-8630-3e1b02b6"}`
   - `POST /api/auth/register` (body `{}`) -> **`500`** `{"error":"Something went wrong on our side. Please try again.","code":"INTERNAL_ERROR","requestId":"310ccf68-5c27-4fc2-8d49-0405f5fa90f8"}`

2. **Typechecks, Production Build, & Vitest Suite** (via `npm --prefix client run typecheck`, `npm --prefix server run typecheck`, `npm run build`, `npm --prefix server test` with cached `MongoMemoryServer 6.0.14`):
   - Typechecks & Vite + `tsc` builds exited `0`.
   - Vitest: **`3 test files passed, 16/16 tests passed (0 failed, 0 skipped)`**.

3. **Compiled `server/dist/app.js` 10-Scenario Diagnostic Reproduction (`diag-suite.mjs` + timeout/JSON check):**
   - **Scenario 1 (Valid registration):** `201` `{ token: <JWT>, warden: { id, username: "diagwarden", name: "Diag Warden", role: "warden" } }`
   - **Scenario 2 (Empty body `{}`):** `400` `{"error":"Enter the warden name (1 to 100 characters)."}`
   - **Scenario 3 (Missing `username`):** `400` `{"error":"Username must be between 3 and 64 characters."}`
   - **Scenario 4 (Email/invalid username `user@example.com`):** `400` `{"error":"Username may only use letters, numbers, dots, underscores, and hyphens."}`
   - **Scenario 5 (Short password `123`):** `400` `{"error":"Password must be between 6 and 128 characters."}`
   - **Scenario 6 (Duplicate username):** `409` `{"error":"This username is already taken. Pick another."}`
   - **Scenario 7 (Unreachable DB / `MongoServerSelectionError` 5s timeout):** `503` `{"error":"Database connection unavailable. Please try again in a moment.","code":"DATABASE_UNAVAILABLE"}`
   - **Scenario 8 (Missing `MONGODB_URI` in `VERCEL=1` prod):** `500` `{"error":"Server configuration is missing or invalid. Contact support.","code":"CONFIGURATION_ERROR"}`
   - **Scenario 9 (Duplicate prefix `/api/api/auth/register`):** `404` `{"error":"API route not found.","code":"NOT_FOUND"}`
   - **Scenario 10 (Unencoded `@` in URI / non-existent SRV domain):** Reproduced **`503 DATABASE_UNAVAILABLE` on `GET /api/health/db`** and **`500 INTERNAL_ERROR` on `POST /api/auth/register`** — matching live production behavior identically.
   - **Scenario 11 (Malformed JSON `{bad`):** `400` `{"error":"Invalid request body format.","code":"INVALID_JSON"}`
   - **Scenario 12 (Serverless Vercel `.func` bundle initialization):** `vercel build --yes` artifact (`server/src/app.mjs`, Node `22.x`) passed `/api/health`, `/api/auth/register`, and `/api/auth/login` end-to-end in `v22.12.0`.

### Remaining Unverified Conditions
- Exact Vercel production `MONGODB_URI` runtime error string (requires opening Vercel Runtime Logs for `hostel-managment-1fo3` or Atlas metrics).
- `CRON_SECRET` value in Vercel Dashboard (unrelated to `/api/auth/register`).

---

## 15. Final Root-Cause Conclusion

- **Confirmed Root Causes:**
  1. `ensureDatabase()` (`server/src/serverless.ts`) fails to connect to MongoDB Atlas in live Vercel production (`GET /api/health/db` returns `503 DATABASE_UNAVAILABLE`, `GET /api/health` shows `dbState: "disconnected"`).
  2. `server/src/createApp.ts` error-handling middleware omits `MongoServerError`, `MongoParseError`, and Node DNS/network errors (`ENOTFOUND`, `ESERVFAIL`, etc.) and omits `err.name`/`err.code` from logs, causing `POST /api/auth/register` to emit `500 INTERNAL_ERROR` instead of `500 CONFIGURATION_ERROR` or `503 DATABASE_UNAVAILABLE`.
  3. Prior ESM/CommonJS crash (`/var/task/app.js`) is **confirmed resolved** in the live deployment (`GET /api/health` -> `200`).
- **Likely Contributing Factors:** Atlas authentication failure (`MongoServerError`), unencoded special characters in `MONGODB_URI` password (`querySrv ENOTFOUND`), or paused/wrong Atlas hostname in Vercel environment settings.
- **Unrelated Errors:** Browser `404` comes solely from missing `/favicon.ico` (`client/index.html` / `client/public`), completely independent of `/api/auth/register`.
- **Unverified Hypotheses:** Which specific Mongo error (`MongoServerError` bad auth vs DNS `ENOTFOUND` vs `MongoParseError`) occurred inside Vercel's `bom1::iad1` lambda (`requestId: 310ccf68-5c27-4fc2-8d49-0405f5fa90f8`) cannot be confirmed locally without inspecting Vercel Function Logs or updating `createApp.ts` logging.

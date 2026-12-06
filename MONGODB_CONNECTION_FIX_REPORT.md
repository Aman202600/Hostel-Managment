# MongoDB Connection Fix Report

**Application:** Hostel Bed Tracker  
**Production URL:** `https://hostel-managment-1fo3.vercel.app`  
**Audit & Fix Date:** 2026-12-06

---

## Executive Summary

### 1. Why `GET /api/health` Reports `"dbState": "disconnected"`
- `GET /api/health` is intentionally a **lightweight liveness endpoint** mounted *before* `options.beforeRoutes` in `server/src/createApp.ts` (`app.get('/api/health', ...)`). It never calls `ensureDatabase()` (`mongoose.connect()`).
- On a cold-start serverless instance (where `mongoose.connection.readyState` starts at `0`), calling `/api/health` alone always reports `"dbState": "disconnected"` while returning HTTP `200`. Once any DB-dependent endpoint (`/api/health/db`, `/api/auth/login`, `/api/auth/register`, etc.) connects on that warm instance, subsequent calls to `/api/health` transition to `"dbState": "connected"`.

### 2. Whether MongoDB Caused the Registration HTTP `500`
- **Yes.** On live Vercel production (`2026-12-06T06:06:52Z` & `06:08:57Z`), **both** `GET /api/health/db` (`500`, `4783.32 ms`, `requestId: f7b89cb7-d4b1-4424-91cd-3e064cdaa1ac`) and `POST /api/auth/register` (`500`, `2420.76 ms`–`3360.3 ms`, `requestId: 8790fc30-e823-49e9-b31c-f357c581ffaf`) fail inside `beforeRoutes` -> `ensureDatabase()` **before** the registration controller or validation runs.

### 3. Actual Database Connection Exception & Comparison With Local `.env`
- **Local `server/.env` connectivity test (Phase 4, zero secrets printed):**
  - `hasMongoUri: true`, `hasJwtSecret: true`, `startsWithMongoScheme: true`, `isSrv: true`, single `@` in authority.
  - SRV DNS resolution: `ok: true`, `3` replica-set SRV records resolved in `64.97 ms`.
  - Atlas TLS connection & auth: `ok: true`, `readyState: 1`, `connectMs: 1465.35`, `db.admin().ping()` -> `pingOk: true` (`53.77 ms`).
- **Live Vercel production exception inference grounded in measured behavior:**
  - `GET /api/health/db` takes `2.4s–4.8s` (exceeding synchronous `<20 ms` `ConfigError` checks) and returns `500 CONFIGURATION_ERROR`. Prior to `633774c`, `/api/health/db` returned `503 DATABASE_UNAVAILABLE` while `POST /api/auth/register` returned `500 INTERNAL_ERROR`.
  - This behavior pinpoints a rejected `mongoose.connect()` call classified by `classifyInfrastructureError()` as `CONFIGURATION_ERROR` (`MongoServerError` `code: 8000` / `18` `bad auth : authentication failed` or `MongoParseError`) caused by **outdated/mismatched `MONGODB_URI` credentials in Vercel Environment Variables compared to the working local `server/.env`**. Exact production exception string requires reading Vercel Runtime Logs for `[DB_CONNECTION_FAILED]` / `requestId: 8790fc30-e823-49e9-b31c-f357c581ffaf`.

---

## Discovered Issues & Fixes Table

| Error ID | Severity | Exact file path | Line number | Root cause | Supporting evidence | Implemented fix | Test result |
|---|---|---|---|---|---|---|---|
| **MDB-01** | **P0** | Vercel Env `MONGODB_URI` (external dashboard) | N/A | Production `MONGODB_URI` on Vercel fails auth/parsing during `mongoose.connect()`, whereas local `server/.env` connects and pings Atlas cleanly (`1465.35 ms`). | Live `/api/health/db` (`500 CONFIGURATION_ERROR`, `4783 ms`) & `/api/auth/register` (`500 CONFIGURATION_ERROR`, `2420 ms`) vs local Phase 4 diagnostic `pingOk: true`. | Added `[DB_CONNECTION_FAILED]` + `requestId` correlation logs in `serverless.ts`; user must sync/rotate working `MONGODB_URI` in Vercel Dashboard & redeploy. | Verified locally (`pingOk: true`); live production requires dashboard update. |
| **MDB-02** | **P1** | `server/src/createApp.ts` | 233–275 | `/api/health/db` checked `mongoose.connection.readyState === 1` without executing a live MongoDB `ping` and returned `"status": "error"` on `503` without `"dbState"`. | Code inspection of `createApp.ts:234-269` vs readiness requirement in Phase 6. | Added real `await mongoose.connection.db.admin().ping()` (`ping: 'ok'`, `latencyMs`) and returned `dbState: 'connected'` / `'disconnected'` plus `status: 'unavailable'` on `503`. | **PASS** (Vitest 17/17 + `phase9-verify.mjs` `200 ping: ok` & `503 unavailable`). |
| **MDB-03** | **P1** | `server/src/serverless.ts` | 67–105 | `ensureDatabase()` only checked `cache.conn` before reading `readyState`, could miss reusing externally established active connections (`readyState === 1`), and lacked `[DB_CONNECTION_*]` timing/failure logs. | Code inspection of `serverless.ts:72-84` and Phase 5 & Phase 8 requirements. | Reordered reuse check to inspect `mongoose.connection.readyState === 1` first, populated `cache.conn`, forwarded `requestId`, and emitted `[SERVERLESS_INIT]`, `[DB_CONNECTION_STARTED]`, `[DB_CONNECTION_REUSED]`, `[DB_CONNECTION_SUCCESS]`, `[DB_CONNECTION_FAILED]`. | **PASS** (Vitest `ensureDatabase()` reuse spy + `phase9-verify.mjs` logs). |
| **MDB-04** | **P2** | `server/src/routes/auth.ts` | 139–193 | Event names (`[REGISTER_VALIDATION_COMPLETE]`, `[REGISTER_DB_CONNECTION_READY]`, `[REGISTER_JWT_CREATED]`) differed slightly from standardized Phase 8 diagnostic names. | Inspected `server/src/routes/auth.ts:139-195`. | Standardized to `[REGISTER_VALIDATION_SUCCESS]`, `[REGISTER_DB_READY]`, `[REGISTER_JWT_GENERATED]`. | **PASS** (`phase9-verify.mjs` verified ordered trace). |

---

## Database Architecture Map

- **Database Connection & Pooling (`server/src/serverless.ts`):** `ensureDatabase()`, `ensureDatabaseAndWarden()`, `globalThis.__hbtMongooseCache`, `mongoose.connect(..., { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 })`, `disconnected`/`error` listeners, `beforeRoutes` middleware, and `checkDatabase` hook.
- **Standalone Connection (`server/src/index.ts:13-43,63-75`):** `connectDatabase()` runs only when invoked directly (`isDirectRun && !isServerlessRuntime && !process.env.VITEST`). Serverless deployments (`VERCEL`, `VERCEL_ENV`, `AWS_LAMBDA_FUNCTION_NAME`) never start `app.listen()` or `node-cron`.
- **Environment Validation (`server/src/config/env.ts:83-150`):** `assertDatabaseConfig()`, `assertJwtConfigValue()`, `assertCronConfig()`.
- **App & Health Endpoints (`server/src/createApp.ts`):**
  - `GET /api/health` — non-DB liveness check.
  - `GET /api/health/db` — connects/reuses DB, runs `db.admin().ping()`, returns `200` (`dbState: 'connected'`, `ping: 'ok'`) or `500 CONFIGURATION_ERROR` / `503 DATABASE_UNAVAILABLE` (`status: 'unavailable'`, `dbState: 'disconnected'`).
  - `classifyInfrastructureError()`, `logRequestError()`.
- **Models & Routes (`server/src/models/*.ts`, `server/src/routes/auth.ts`, `server/src/services/scheduler.ts`, `vercel.json`):** `Warden` model uses `(mongoose.models.Warden) || mongoose.model(...)`; `authRouter` handles `/login`, `/register`, `/me`.

---

## Modified Files & Before/After Code

### 1. `server/src/serverless.ts`
- **Before:** Checked `if (cache.conn)` first, logged only `[SERVERLESS_INIT]` `module_loaded`/`db_connecting`/`db_connected`, did not accept `requestId`, and did not log `[DB_CONNECTION_FAILED]` duration or sanitized error.
- **After:**
  - Checks `if (mongoose.connection.readyState === 1)` first to reuse any healthy active connection (`[DB_CONNECTION_REUSED]`).
  - Clears `cache.promise` and `cache.conn` on failure and logs `[DB_CONNECTION_FAILED]` with `durationMs`, `errorName`, `errorCode`, and sanitized message (credentials & cluster host redacted).
  - Forwards `req.requestId` from `beforeRoutes` and `checkDatabase` into `ensureDatabase(requestId)`.

### 2. `server/src/createApp.ts`
- **Before:** `/api/health/db` returned `{ status: 'ok', db: 'connected' }` based only on `readyState === 1` without running an active MongoDB `ping()`, and returned `status: 'error'` without `dbState` on `503`.
- **After:**
  - `CreateAppOptions.checkDatabase` accepts `(requestId?: string) => Promise<void>`.
  - `GET /api/health/db` awaits `options.checkDatabase(req.requestId)`, checks `readyState === 1 && mongoose.connection.db`, executes `await mongoose.connection.db.admin().ping()`, and returns `{ status: 'ok', db: 'connected', dbState: 'connected', ping: 'ok', latencyMs }`.
  - On failure returns `status: infra.status === 503 ? 'unavailable' : 'error'`, `db: 'disconnected'`, `dbState: 'disconnected'`, `code`, `error`, `requestId`.

### 3. `server/src/routes/auth.ts`
- **Before/After:** Aligned stage log event tags cleanly to `[REGISTER_VALIDATION_SUCCESS]`, `[REGISTER_DB_READY]`, and `[REGISTER_JWT_GENERATED]`.

### 4. `server/src/__tests__/api.test.ts` & `server/src/__tests__/serverlessAndClient.test.ts`
- **Before/After:** Added assertions verifying `/api/health/db` returns `dbState: 'connected'` + `ping: 'ok'` on `200`, `status: 'unavailable'` + `dbState: 'disconnected'` on `503`, and `ensureDatabase()` reuses externally active `readyState === 1` without spawning extra `mongoose.connect()` calls.

---

## Test Results

All temporary diagnostic scripts (`phase4-mongo-diag.mjs`, `phase9-verify.mjs`) were removed after execution. Results observed after the final code edit:

1. **Local `.env` Connectivity & Isolated DB Read/Write (Phase 4):**
   - Local `.env` SRV DNS: **PASS** (`3` SRV records, `64.97 ms`)
   - Local `.env` Atlas connect & `ping`: **PASS** (`readyState: 1`, `pingOk: true`, `connectMs: 1465.35`, `pingMs: 53.77`)
   - Isolated MongoDB `6.0.14` `insertOne`/`findOne`/`deleteOne`: **PASS** (`readyState: 1`, `pingOk: true`)
2. **Typechecks & Workspace Production Build:**
   - `npm --prefix client run typecheck` -> **PASS** (exit `0`)
   - `npm --prefix server run typecheck` -> **PASS** (exit `0`)
   - `npm run build` (`tsc -p tsconfig.json` + `tsc -b && vite build`) -> **PASS** (exit `0`, `dist/assets/index-YkS7uSpv.js`)
3. **Vitest Integration Suite (`npm --prefix server test`):**
   - **PASS** — `3 test files passed (3), 17 tests passed (17), 0 failed, 0 skipped`
4. **Compiled `server/dist/app.js` Cold-Start -> Readiness Ping -> Registration -> Dashboard Trace (`phase9-verify.mjs`):**
   - `[SERVERLESS_INIT]` -> `GET /api/health` (`200`, `dbState: 'disconnected'`)
   - `GET /api/health/db` -> `[DB_CONNECTION_STARTED]` -> `[DB_CONNECTION_SUCCESS]` (`25.57 ms`) -> `200 { status: 'ok', db: 'connected', dbState: 'connected', ping: 'ok', latencyMs: 36.06 }`
   - Subsequent `GET /api/health` -> `200 { ..., dbState: 'connected' }`
   - Concurrent `POST /api/auth/register` -> `[DB_CONNECTION_REUSED]` -> `[REGISTER_REQUEST_RECEIVED]` -> `[REGISTER_VALIDATION_SUCCESS]` -> `[REGISTER_DB_READY]` -> `[REGISTER_USER_CREATED]` -> `[REGISTER_JWT_GENERATED]` -> `[REGISTER_SUCCESS]` -> `201` (`{ token, warden }`) & invalid payload `400`
   - Duplicate `POST /api/auth/register` -> `409`
   - `POST /api/auth/login` (`200`) -> `GET /api/auth/me` (`200`) -> `GET /api/building` (`200 { building: null, floors: [] }`)

---

## Vercel & MongoDB Atlas Requirements

### Vercel Project Settings (`hostel-managment-1fo3`)
- **Environment Variables (Production & Preview):**
  - `MONGODB_URI`: Copy the verified working `mongodb+srv://...` connection string (matching the active Atlas user; percent-encode any special password chars like `@` -> `%40`, `#` -> `%23`; no quotes).
  - `JWT_SECRET`: Fresh long random production secret (rotate if previously shared).
  - `CRON_SECRET`: Random secret for `/api/cron/daily-payments`.
- **General Settings:** Root Directory = `.`, Node.js Version = `22.x`.

### MongoDB Atlas Settings
- **Database Access:** Confirm DB user exists, password matches `MONGODB_URI`, and role includes `readWriteAnyDatabase` or read/write on `hostel_bed_tracker`. (Rotate any previously exposed password.)
- **Network Access:** Ensure `0.0.0.0/0` is active on the IP Access List for Vercel serverless egress.
- **Cluster Status:** Confirm the cluster is active (not paused).

---

## Remaining Manual Actions & Redeployment Instructions

1. **Commit and push the updated backend readiness/logging refinements:**
   ```bash
   git add server/src/serverless.ts server/src/createApp.ts server/src/routes/auth.ts server/src/__tests__/api.test.ts server/src/__tests__/serverlessAndClient.test.ts MONGODB_CONNECTION_FIX_REPORT.md
   git commit -m "Add DB ping readiness check, external readyState reuse, and structured DB lifecycle logs"
   git push origin main
   ```
2. **Sync `MONGODB_URI` in Vercel Environment Variables** (since local `server/.env` already connects cleanly to Atlas while Vercel currently returns `CONFIGURATION_ERROR`), and rotate Atlas/JWT secrets if needed.
3. **Trigger Redeploy in Vercel** (**Deployments -> Redeploy**).
4. **Verify Live Production:**
   - `GET https://hostel-managment-1fo3.vercel.app/api/health/db` -> must return **HTTP `200`** `{"status":"ok","db":"connected","dbState":"connected","ping":"ok",...}`
   - `POST https://hostel-managment-1fo3.vercel.app/api/auth/register` via the signup UI -> must return **HTTP `201`** and transition cleanly to Setup Wizard / Dashboard.

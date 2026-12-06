# Fetch vs. Axios Diagnostic Report

**Application:** Hostel Bed Tracker  
**Production URL:** `https://hostel-managment-1fo3.vercel.app`  
**Failing Endpoint:** `POST /api/auth/register`  
**Compiled Bundle Observed in Local Build:** `client/dist/assets/index-YkS7uSpv.js` (previously `index-DNRDB8e7.js`)  
**Audit Date:** 2026-12-06

---

## 1. Executive Summary

A controlled experiment comparing **Fetch** (`client/src/api/client.ts`) and **Axios** (`axios` in an isolated scratch harness) **disproves the hypothesis that Fetch is responsible for the `POST /api/auth/register` HTTP `500` error**:

- Against **live Vercel production (`https://hostel-managment-1fo3.vercel.app/api/auth/register`)**, **Fetch** and **Axios** both received identical **HTTP `500`** JSON responses (`{"error":"Server configuration is missing or invalid. Contact support.","code":"CONFIGURATION_ERROR"}`).
- Against an **isolated local compiled backend (`server/dist/app.js` + `MongoMemoryServer 6.0.14`)**, **Fetch** (`201 Created`, `694.47 ms`) and **Axios** (`201 Created`, `186.25 ms` warm) both registered independent wardens and returned valid `{ token, warden }` responses.

Following Decision Rule **CASE A** and **CASE C**, the existing Fetch-based API client (`client/src/api/client.ts`) is retained without migrating to Axios. The remaining production failure originates strictly inside Vercel's production `MONGODB_URI` / MongoDB Atlas credential configuration, which fails during `ensureDatabase()` in `server/src/serverless.ts` before the registration controller runs.

---

## 2. Actual Root Cause

1. **Prior ESM / CommonJS serverless boot crash (`/var/task/app.js`) is resolved in live production:**  
   Probing `https://hostel-managment-1fo3.vercel.app/api/health` returned **HTTP `200`** JSON (`{"status":"ok","service":"hostel-bed-tracker-server","dbState":"disconnected",...}`) with `X-Request-Id: e3e98afe-a4d1-4210-8594-fe88525553f4`.
2. **Active Production Root Cause (`CONFIGURATION_ERROR` on `/api/health/db` and `/api/auth/register`):**  
   Live probes of `GET /api/health/db` (`500`, `requestId: f7b89cb7-d4b1-4424-91cd-3e064cdaa1ac`, `4783.32 ms`) and `POST /api/auth/register` (`500`, `requestId: fd401871-b287-46a7-ba1a-eeec9661a21b`) both fail at the pre-route database initialization stage (`beforeRoutes` -> `ensureDatabase()` -> `assertDatabaseConfig()` / `mongoose.connect()`) with `"code": "CONFIGURATION_ERROR"`.  
   Noticeably, `/api/auth/register` completes before validation (`{}` returns `500 CONFIGURATION_ERROR`, not `400` validation error), confirming the registration controller is never reached in live production while Vercel's `MONGODB_URI` (or Atlas credentials / special-character encoding) is invalid.

---

## 3. Fetch vs. Axios Experiment Results

### Controlled Comparison Table

| Parameter | Fetch (Test A) | Axios (Test B) | Difference |
|---|---|---|---|
| **Request URL** | `https://hostel-managment-1fo3.vercel.app/api/auth/register` (live) / `http://127.0.0.1:<port>/api/auth/register` (local) | `https://hostel-managment-1fo3.vercel.app/api/auth/register` (live) / `http://127.0.0.1:<port>/api/auth/register` (local) | None |
| **HTTP method** | `POST` | `POST` | None |
| **Content-Type** | `application/json` (`Accept: application/json`) | `application/json` (`Accept: application/json`) | None |
| **Payload fields** | `{}` (live safe probe) / `{ name, username, password }` (local) | `{}` (live safe probe) / `{ name, username, password }` (local) | None |
| **Authentication** | None (`auth: false`) | None (`Authorization` header omitted) | None |
| **Response status (Live Vercel)** | `500` | `500` | **None** |
| **Response status (Local Connected DB)** | `201` (`fetch_warden`) | `201` (`axios_warden`) | **None** |
| **Response status (Local Missing Prod Env)** | `500` | `500` | **None** |
| **Response body (Live Vercel)** | `{"error":"Server configuration is missing or invalid. Contact support.","code":"CONFIGURATION_ERROR","requestId":"fd401871-b287-46a7-ba1a-eeec9661a21b"}` | `{"error":"Server configuration is missing or invalid. Contact support.","code":"CONFIGURATION_ERROR","requestId":"23968691-cc30-4283-9685-588dd1666ede"}` | Identical payload shape & `CONFIGURATION_ERROR` |
| **Response duration** | Live: `3360.3 ms` \| Local valid (first req): `694.47 ms` \| Local config err: `5.79 ms` | Live: `2450.51 ms` \| Local valid (warm req): `186.25 ms` \| Local config err: `5.14 ms` | Expected cold-vs-warm variance only |
| **Error classification** | HTTP 500 JSON parsed (`ApiError` category `'server'`, code `'CONFIGURATION_ERROR'`) | HTTP 500 JSON (`validateStatus: () => true` for test inspection; rejects as `AxiosError` by default) | Equivalent HTTP error handling |
| **Registration outcome** | Fails with backend `500` on Vercel; succeeds (`201`, `{ token, warden }`) locally | Fails with backend `500` on Vercel; succeeds (`201`, `{ token, warden }`) locally | **Identical outcome** |

### Test A Details (Fetch)
- **Live Vercel:** `status: 500`, `content-type: application/json; charset=utf-8`, `x-request-id: fd401871-b287-46a7-ba1a-eeec9661a21b`, `x-vercel-id: bom1::iad1::bnhms-1796537320071-55530bc3f214`, `durationMs: 3360.3`. Fetch does **not** throw a network exception — it cleanly receives and reads the Express `500` JSON response.
- **Local Isolated DB (`fetch_warden`):** `status: 201`, `requestId: f0c8102c-8a59-4c8b-8b66-c99de8c03ffe`, `durationMs: 694.47`, body `{ token: "<REDACTED_JWT>", warden: { id, username: "fetch_warden", name: "Fetch Warden", role: "warden" } }`.

### Test B Details (Axios)
- **Live Vercel:** `status: 500`, `content-type: application/json; charset=utf-8`, `x-request-id: 23968691-cc30-4283-9685-588dd1666ede`, `x-vercel-id: bom1::iad1::qzqh6-1796537323385-0cad96a53d1d`, `durationMs: 2450.51`.
- **Local Isolated DB (`axios_warden`):** `status: 201`, `requestId: 51790f2e-dc8b-403a-a82d-3febc01153f3`, `durationMs: 186.25`, body `{ token: "<REDACTED_JWT>", warden: { id, username: "axios_warden", name: "Axios Warden", role: "warden" } }`.

---

## 4. Direct API Test Results

Probed live production (`https://hostel-managment-1fo3.vercel.app`) directly via Node HTTP client (`2026-12-06T06:06:52Z`, non-destructive):

- `GET /` -> **`200`** (`text/html; charset=utf-8`, `x-vercel-id: bom1::pzgkg-1796537208647-3db829356957`, `1147.15 ms`)
- `GET /favicon.ico` -> **`200`** (`image/vnd.microsoft.icon`, `1131.58 ms`)
- `GET /api/health` -> **`200`** (`application/json; charset=utf-8`, `x-request-id: e3e98afe-a4d1-4210-8594-fe88525553f4`, `1998.89 ms`): `{"status":"ok","service":"hostel-bed-tracker-server","dbState":"disconnected",...}`
- `GET /api/health/db` -> **`500`** (`application/json; charset=utf-8`, `x-request-id: f7b89cb7-d4b1-4424-91cd-3e064cdaa1ac`, `4783.32 ms`): `{"status":"error","db":"disconnected","error":"Server environment configuration is invalid or missing.","code":"CONFIGURATION_ERROR",...}`
- `POST /api/auth/register` (`{}`) -> **`500`** (`application/json; charset=utf-8`, `x-request-id: 8790fc30-e823-49e9-b31c-f357c581ffaf`, `2420.76 ms`): `{"error":"Server configuration is missing or invalid. Contact support.","code":"CONFIGURATION_ERROR",...}`

---

## 5. Source Code Audit & Symbol Locations

- `client/src/api/client.ts:133-282` (`request<T>`, `We()` equivalent): builds URL via `buildApiUrl()` (`lines 58-83`), executes `fetch(url, { ...fetchOptions, headers, signal: controller.signal })` (`lines 176-182`) with `20000 ms` `AbortController` (`line 155`), distinguishes cancellation/timeout/network/HTML/JSON errors cleanly, and throws `ApiError` (`Ut`).
- `client/src/api/client.ts:293-300` (`api.register`): calls `/api/auth/register` with `method: 'POST'`, `auth: false`, `body: JSON.stringify({ name, username, password })`.
- `client/src/components/AuthScreen.tsx:29-79` (`handleSubmit`, `wf()` equivalent): prevents double submission (`if (busy) return;` + `disabled={busy}`), validates `name`, `username`, `password`, calls `api.register`, invokes `onAuthenticated(res.token, res.warden)`.
- `client/src/App.tsx:253-271` (`handleAuthenticated`): persists token under `hbt_warden_token` via `setStoredToken(token)`, sets `warden`, and loads building + notifications via `fetchAll()`.
- `server/src/app.ts:2-7`: `import serverlessApp from './serverless.js';`, `export default app;`.
- `server/src/serverless.ts`: cached Mongoose connection manager (`ensureDatabase()`, `ensureDatabaseAndWarden()`), `beforeRoutes` middleware gating `/api` routes cleanly, `[SERVERLESS_INIT]` safe lifecycle logging.
- `server/src/routes/auth.ts`: `authRouter.post('/register', ...)` validates fields, checks `assertJwtConfig()`, checks duplicates, hashes via `bcryptjs`, creates `Warden`, signs 30d HS256 JWT (`{ token, warden }`), logs `[REGISTER_REQUEST_RECEIVED]` through `[REGISTER_SUCCESS]`/`[REGISTER_ERROR]`.
- `server/src/config/env.ts:83-150`: validates `MONGODB_URI`, URI authority/special-character encoding, localhost ban in production, and `JWT_SECRET`.
- `server/src/createApp.ts`: mounts `express.json({ limit: '1mb' })`, `/api/health`, `/api/health/db`, `beforeRoutes`, `/api/auth` -> `authRouter`, 404 JSON fallback, and `classifyInfrastructureError()` / `logRequestError()`.

---

## 6. Frontend Findings

- Fetch (`client/src/api/client.ts:176-182`) is **not broken**:
  - Uses relative same-origin URL `/api/auth/register` (`VITE_API_URL` unset; `client/src/vite-env.d.ts:4`).
  - Sets `Content-Type: application/json`, preserves `POST`, avoids attaching auth headers (`auth: false`).
  - `AbortController` is freshly instantiated per call (`line 155`), timeout clears in `finally` (`line 202`), cancellation vs timeout flags are separate, `res.text()` runs once before JSON/HTML inspection, and `500` responses classify accurately as `'server'`, never `'network'`.
  - No `req.body` field mismatch: `{ name, username, password }` matches backend parsing and `{ token, warden: { id, username, name, role } }` matches `client/src/types/index.ts:3-8`.
  - Browser console highlighting `index-DNRDB8e7.js` (`await fetch(...)`) is simply Chrome DevTools reporting an HTTP `500` returned by Vercel.

---

## 7. Backend Findings

- **Initialization & Module System:** ESM (`"type": "module"`) is consistent across root `package.json`, `server/package.json`, `client/package.json`, `server/tsconfig.json` (`NodeNext`), and `.vc-config.json` (`server/src/app.mjs`, `nodejs22.x`). No `require()` or `module.exports` exists; previous `/var/task/app.js` ESM error does **not** occur on production.
- **Routing:** `vercel.json` routes `/api/(.*)` -> `server`; `createApp.ts` mounts `authRouter` at `/api/auth` and `auth.ts` mounts `/register`, yielding `POST /api/auth/register` with zero `/api/api` duplication and no frontend fallback hijacking `/api/*`. `index.ts` guards `app.listen()` and cron startup behind `!isServerlessRuntime`.
- **Registration Controller & Model:** `Warden.ts` and all 6 sibling models reuse existing compiled models cleanly (`mongoose.models.<Name> || mongoose.model(...)`). Password hashing runs once (`bcrypt.hash(password, 10)`), unique username constraint is enforced by MongoDB (`E11000`), and JWT signing errors roll back newly inserted `Warden` documents cleanly.
- **Structured Telemetry:** `[SERVERLESS_INIT]`, `[REGISTER_REQUEST_RECEIVED]`, `[REGISTER_VALIDATION_COMPLETE]`, `[REGISTER_DB_CONNECTION_READY]`, `[REGISTER_DUPLICATE_CHECK_COMPLETE]`, `[REGISTER_PASSWORD_HASH_COMPLETE]`, `[REGISTER_USER_CREATED]`, `[REGISTER_JWT_CREATED]`, `[REGISTER_SUCCESS]`, and `[REGISTER_ERROR]` verified emitting safe metadata + `requestId` in Experiment B.

---

## 8. Vercel Configuration Findings

- Root directory is `.` with Vercel Services (`client` Vite + `server` Express entrypoint `src/app.ts` + `buildCommand: "npm run vercel-build"`).
- `server/package.json` `vercel-build` deletes stale `dist/` and typechecks (`tsc --noEmit`), allowing `@vercel/backends` to emit ESM `.mjs` alongside `server/package.json` and pin `"engines": { "node": "22.x" }`.
- Missing favicon `404` previously observed alongside the `500` was fixed in commit `633774c` (`GET /favicon.ico` verified `200`).

---

## 9. MongoDB Findings

- Mongoose `^8.9.5` connects lazily per cold start using `globalThis.__hbtMongooseCache`, coalesces concurrent cold starts, and resets failed promises (`cache.promise = null`).
- Under an isolated MongoDB `6.0.14` instance, `Warden` creation, duplicate-key `E11000` race handling (`[201, 409]`), password hashing, and token verification succeed identically for Fetch and Axios.
- Live Vercel `MONGODB_URI` currently triggers `CONFIGURATION_ERROR` on both `/api/health/db` and `/api/auth/register`.

---

## 10. Environment Variable Findings

- Verified referenced backend variables: `MONGODB_URI`, `JWT_SECRET`, `CRON_SECRET`, `CRON_SCHEDULE`, `CRON_TIMEZONE`, `ENABLE_CRON`, `CORS_ORIGINS`, `CLIENT_URL`, `PORT` (local HTTP port only; ignored on Vercel), `NODE_ENV`, `VERCEL*`.
- Local `server/.env` is excluded by `.gitignore` and never committed in Git; no secrets are bundled into `client/dist/assets/index-YkS7uSpv.js` (`0` matches for `warden123`).
- Because live production `/api/health/db` and `/api/auth/register` return `CONFIGURATION_ERROR`, production Vercel env settings contain a rejected `MONGODB_URI` (e.g. unencoded `@`/`#`/`/`/`?` in password or `bad auth` Atlas credentials) or invalid `JWT_SECRET`.
- **Credential Rotation:** Treat any previously shared MongoDB password or `JWT_SECRET` as compromised and rotate both in MongoDB Atlas (**Database Access**) and Vercel Dashboard (**Environment Variables**).

---

## 11. Confirmed Errors vs. Unverified Potential Errors

### Confirmed Errors
1. **Production `MONGODB_URI` / Atlas credential configuration invalid (`CONFIGURATION_ERROR`)** — confirmed live on `GET /api/health/db` (`500`) and `POST /api/auth/register` (`500`).
2. *(Previously resolved in `aab660e`, `633774c`, `ae512e2`)*: ESM `/var/task/app.js` flattening bug, incomplete Mongoose/DNS error classification, missing favicon `404`, `"warden123"` string in client translations, and missing Mongoose model cache guards.

### Unverified Potential Errors (Require Vercel Dashboard / Log Access)
1. Exact live error string (`ConfigError` unencoded password vs `MongoServerError` `bad auth` `code: 8000` vs `MongoParseError`) inside Vercel Logs for `requestId` `fd401871-b287-46a7-ba1a-eeec9661a21b` / `8790fc30-e823-49e9-b31c-f357c581ffaf`.
2. MongoDB Atlas IP Access List (`0.0.0.0/0`) behavior after `MONGODB_URI` credentials are corrected (cannot be tested until `MONGODB_URI` passes auth).
3. Production `POST /api/auth/register` end-to-end DB write (`201`) and live Vercel Cron execution (`CRON_SECRET`).

---

## 12. All Modified Files & Code Changes

During this Fetch vs. Axios diagnostic session (`2026-12-06`), **no application source files or `package.json` files required modification**, and temporary scratch scripts in the external scratch directory (`axios-bench/`, `diag-suite.mjs`, `phase17-verify.mjs`, `smoke-all.mjs`, etc.) were removed after running verification tests. (Previously applied repository fixes from commits `aab660e`, `633774c`, and `ae512e2` remain intact and verified.)

---

## 13. Complete Testing Results

**Commands Verified After Experiment & Script Cleanup:**
- `npm --prefix client run typecheck` -> **PASS** (exit `0`)
- `npm --prefix server run typecheck` -> **PASS** (exit `0`)
- `npm run build` -> **PASS** (exit `0`, built `client/dist/assets/index-YkS7uSpv.js`)
- `npm --prefix server test` (`Vitest v2.1.9`, `MongoMemoryServer 6.0.14`) -> **PASS** (**3 test files passed, 17/17 tests passed, 0 failed, 0 skipped**)

### Acceptance Verification Status
- Backend initialization & ESM/Node `22.x` packaging: **PASS** (live `/api/health` -> `200`, Vitest & local compiled tests pass)
- Health endpoint `200` when DB healthy / pre-DB lightweight check: **PASS** (local `200`; live `/api/health` `200`, live `/api/health/db` `500` until Vercel `MONGODB_URI` fixed)
- Valid registration (`201`, hashed password, JWT, `{ token, warden }`), validation errors (`400`), duplicate & concurrent duplicate (`409` / `[201, 409]`), login (`200`/`401`), `/api/auth/me` (`200`/`401`), tenant isolation: **PASS** (Vitest 17/17 + Experiment B Fetch & Axios tests)
- Production registration (`201`) & live dashboard login on `https://hostel-managment-1fo3.vercel.app`: **NOT VERIFIED** (blocked externally by Vercel `MONGODB_URI` / Atlas credential configuration; no production user records modified)

---

## 14. Remaining Manual Actions & Vercel Redeployment Instructions

1. **Inspect exact log line in Vercel:** Open **Vercel Dashboard -> Logs**, search `[REGISTER_ERROR]` or `requestId` `8790fc30-e823-49e9-b31c-f357c581ffaf`, and check `errorName`, `errorCode`, and `message`.
2. **Fix & Rotate Credentials:**
   - In **MongoDB Atlas -> Security -> Database Access**, reset/rotate the DB user password (prefer alphanumeric characters or percent-encode special symbols such as `@` -> `%40`, `#` -> `%23`, `:` -> `%3A`).
   - In **MongoDB Atlas -> Security -> Network Access**, verify `0.0.0.0/0` is allowed.
   - In **Vercel -> Settings -> Environment Variables (Production)**, set:
     - `MONGODB_URI` = updated `mongodb+srv://...` URI (no surrounding quotes)
     - `JWT_SECRET` = freshly rotated long random string
     - `CRON_SECRET` = strong random secret
3. **Commit this report (optional) & Redeploy in Vercel:**
   ```bash
   git add FETCH_VS_AXIOS_DIAGNOSTIC_REPORT.md
   git commit -m "Add Fetch vs Axios diagnostic experiment report"
   git push origin main
   ```
   Then trigger **Deployments -> Redeploy** in Vercel if needed after saving Environment Variables.
4. **Verify Live:** Confirm `GET https://hostel-managment-1fo3.vercel.app/api/health/db` returns `200` (`"db": "connected"`) before testing warden signup in the UI.

---

## 15. Final Recommendation: Retain Fetch

**Recommendation: RETAIN `fetch` (`client/src/api/client.ts`); DO NOT migrate to Axios.**

Both Fetch and Axios produced identical HTTP `500 CONFIGURATION_ERROR` results against `https://hostel-managment-1fo3.vercel.app/api/auth/register` and identical HTTP `201 Created` results against the working backend. The existing centralized Fetch client already implements everything required cleanly (relative `/api` URL normalization, `AbortController` timeout covering body reads, structured `ApiError`, `X-Request-Id` extraction, and HTML/JSON guardrails) with zero extra bundle dependencies. Migrating to Axios will not resolve the server `CONFIGURATION_ERROR`; updating `MONGODB_URI` / Atlas credentials in Vercel will.

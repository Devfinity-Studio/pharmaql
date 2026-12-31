# Phase 53 Research: Neon CU-Hour & Vercel Hosting Budget Optimization

**Researched:** 2026-12-31
**Domain:** Neon Postgres Compute Usage (CU-hours), Vercel Edge Middleware & Serverless Function Invocations, Client Polling, Auth/Tenant Caching
**Status:** Complete

## User Intent & Architectural Target

> *"according to my calculation the neon should be active only once when the user types in the URL. rest is the legacy database accessed through the API."*

In the target architecture, Neon Postgres is only the **control plane** (tenant host resolution, notices, feature flags, runtime config, telemetry). Once a user loads the portal URL, ongoing ERP/medicine operations go through the tenant's legacy database API. Currently, however, background polling, short-TTL caches, per-request revocation DB reads, and disabled auto-suspend keep **both Vercel and Neon** continuously active.

---

## Root Causes Verified in Codebase & Infrastructure

### 1. Neon Project Configuration (`snowy-shape-72252084` / `pharmaql`)
- **`suspend_timeout_seconds: 0`**: Scale-to-zero is disabled. Neon compute stays running 24/7 even with zero queries, burning continuous CU-hours (~346 CU-hours logged).
- **`autoscaling_limit_max_cu: 2`**: Peak bursts can scale up to 2 CU (8x the 0.25 CU minimum).

### 2. Continuous Client Polling (Driving Both Vercel Invocations & Neon Queries)
Every open authenticated browser tab runs multiple unconditional polling intervals, regardless of tab visibility:
- **`src/components/dev/presence-beacon.tsx`**: Calls `sendPresenceHeartbeatAction()` every **30 seconds** (`HEARTBEAT_INTERVAL_MS = 30 * 1000`) and on every pathname change. Each call triggers:
  - Vercel Edge Middleware (`resolveTenantByHost`)
  - Vercel Serverless Function (`sendPresenceHeartbeatAction`)
  - `auth.api.getSession()` (which checks `checkIsSessionRevoked` + for MRs `evaluateMROverdueStatus` and `getMRInfo`)
  - `recordPresenceHeartbeat()` reading & writing the entire `active_sessions.json` JSONB row in Neon `tenant_runtime_config`.
- **`src/components/notification-center.tsx`**: Calls `loadNotifications()` every **30 seconds** (`setInterval(loadNotifications, 30000)`) and on every window `focus` event. Each call triggers Edge Middleware + Serverless Function + `getSession()` + Neon queries for notices/notifications.
- **`src/components/dev/dev-fleet-panel.tsx`**: Polls `getFleetAndReleasesAction()` every **15 seconds** while open.

### 3. Per-Request `getSession()` Defeating Stateless JWT (`src/server/auth.ts` & `src/lib/presence-store.ts`)
- `getSession()` verifies a stateless signed JWT cookie (`verifySessionToken`), **but immediately calls `checkIsSessionRevoked(user.id)`**.
- `checkIsSessionRevoked()` calls `readPresenceData()` -> `readServerJson("active_sessions.json")`, which queries Neon `tenant_runtime_config` on **every single authenticated page render, Server Action, and API route**.
- In-memory TTL caching (e.g., 60s–120s) for `revokedUserIds` (invalidated immediately on `revokeSession`/`unrevokeUser`) eliminates ~95%+ of these Neon reads while keeping revocation enforcement functional.

### 4. Cold-Start DDL Storm (`src/db/init.ts` & `src/lib/server-storage.ts`)
- `readServerJson()` and `writeServerJson()` call `await initControlPlaneRelationalSchema()` -> `initControlPlaneSchema()`.
- On every Vercel serverless cold start (`schemaInitialized === false`), `initControlPlaneSchema()` executes ~25 sequential DDL queries (`CREATE EXTENSION`, `CREATE TABLE IF NOT EXISTS`, and 20+ `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements) against Neon.
- Production tables already exist; runtime requests should not execute schema migrations on every cold start (only run behind an explicit opt-in or on-demand fallback when a table/column error occurs, or via migration script).

### 5. Short Edge Middleware Cache TTL (`src/lib/tenant-resolver.ts` & `src/middleware.ts`)
- `src/middleware.ts` runs `resolveTenantByHost()` on nearly all paths (excluding only static images/assets).
- `CACHE_TTL_MS = 15 * 1000` (15 seconds) in `src/lib/tenant-resolver.ts` expires almost immediately, causing frequent Neon `SELECT ... FROM tenants` queries across Edge isolates.
- Increasing `CACHE_TTL_MS` to 5–10 minutes (300s–600s) and/or caching resolved tenant metadata in an HMAC-signed or short-lived cookie / Edge cache dramatically cuts Neon queries after the initial URL load, while `invalidateTenantCache()` and tenant-update actions still allow explicit cache busting.

### 6. Short Overdue Policy Cache TTL (`src/modules/overdue/overduePolicy.ts`)
- `CACHE_TTL_MS = 10 * 1000` (10 seconds) causes repeated `readServerJson("overdue_policy.json")` Neon hits. Increasing to 5 minutes (with immediate invalidation on `updateOverduePolicy` saves) eliminates repetitive reads.

---

## Optimization Strategy (2-Plan Decomposition)

1. **Plan 53-01: Neon Control-Plane & Infrastructure Optimization**
   - Configure Neon project `snowy-shape-72252084` via Neon MCP (`update_project` / `update_branch` / endpoint settings) to enable scale-to-zero (`suspend_timeout_seconds: 300` or `60`) and cap max CU (`autoscaling_limit_max_cu: 0.5` or `1`).
   - Stop `initControlPlaneSchema()` from running 25+ DDL statements on every serverless cold start in `readServerJson()`/`writeServerJson()` (gate behind `AUTO_INIT_SCHEMA === "true"` or one-time explicit migration, with safe fallback).
   - Add in-memory TTL caching to `checkIsSessionRevoked()` in `src/lib/presence-store.ts` (e.g., 60s TTL, cleared on `revokeSession`/`unrevokeUser`) and increase `overduePolicy.ts` cache TTL from 10s to 5m (invalidated on write).
   - Increase `tenant-resolver.ts` `CACHE_TTL_MS` from 15s to 5m (300s) so Neon is hit once on initial URL load rather than every 15s.

2. **Plan 53-02: Vercel Function Invocation & Client Polling Optimization**
   - Eliminate/throttle `PresenceBeacon` 30s background polling in `src/components/dev/presence-beacon.tsx`: only send on initial mount / route change when tab is visible (`document.visibilityState === "visible"`), and increase heartbeat interval from 30s to 5 minutes (or disable background timer when hidden) + throttle `recordPresenceHeartbeat` writes.
   - Replace 30s background polling in `src/components/notification-center.tsx` with visibility-aware / much longer interval (e.g. 5 minutes, paused when `document.hidden`, and debounced `focus` refresh with a 60s cooldown) so idle tabs do not fire 2 Vercel invocations per minute.
   - Pause/throttle `dev-fleet-panel.tsx` (15s -> 60s, visibility-aware) and `dev-live-presence.tsx` when tab is hidden.
   - Verify unit tests pass and typecheck (`tsc --noEmit`) is clean.

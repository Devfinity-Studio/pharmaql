---
phase: 53-cu-hour-optimization
plan: 01
status: complete
completed: 2026-12-31
---

# Phase 53 Plan 01 Summary: Neon Control-Plane & Infrastructure Optimization

## What Was Done

1. **Neon Compute Cap (`snowy-shape-72252084`)**
   - Lowered `autoscaling_limit_max_cu` from `2` to `0.5` (with `autoscaling_limit_min_cu: 0.25`) on project defaults and both active endpoints (`ep-noisy-paper-az4mxs0z` and `ep-shy-wave-az2h2qcj`).
   - Confirmed Neon `free_v3` uses the platform default 5-minute auto-suspend (`[HTTP 412] modifying the suspend interval is not permitted on this account` when attempting to override `suspend_timeout_seconds` from `0` to `60`). Eliminating background polling allows Neon's 5-minute auto-suspend to engage cleanly.

2. **Eliminated Cold-Start DDL Storm (`src/lib/server-storage.ts`)**
   - Removed unconditional `await initControlPlaneRelationalSchema()` from `readServerJson()` and `writeServerJson()`.
   - Added `isSchemaMissingError(err)` (`42P01` / `42703`) fallback so schema initialization only runs on demand if a table or column is missing, instead of firing ~25 DDL queries on every serverless cold start.

3. **In-Memory Caching for Revocation, Tenant Resolution & Overdue Policy**
   - `src/lib/presence-store.ts`: Added `REVOCATION_CACHE_TTL_MS = 60 * 1000` (60s) in-memory cache to `checkIsSessionRevoked()`, invalidated immediately on `writePresenceData()` (`recordPresenceHeartbeat`, `revokeSession`, `unrevokeUser`).
   - `src/lib/tenant-resolver.ts`: Extended `CACHE_TTL_MS` from `15 * 1000` (15s) to `5 * 60 * 1000` (5m) and `NEGATIVE_CACHE_TTL_MS` to `5 * 1000`.
   - `src/modules/overdue/overduePolicy.ts`: Extended `CACHE_TTL_MS` from `10 * 1000` (10s) to `5 * 60 * 1000` (5m).

## Verification
- `npx tsc --noEmit` exited 0.
- `npx vitest run src/db/__tests__/drizzle.test.ts src/lib/__tests__/tenant-resolver.test.ts src/lib/__tests__/overduePolicy.test.ts`: **3 test files passed, 22 tests passed**.

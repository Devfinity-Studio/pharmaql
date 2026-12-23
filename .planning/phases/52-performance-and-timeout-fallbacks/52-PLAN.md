# Phase 52 Plan: Performance Optimization & Timeout Fallbacks

## Objective
Significantly reduce initial page, dashboard, and report loading times across PharmaQL, and eliminate unhandled application timeout errors by adding bounded server/API timeouts, stale-while-revalidate caching, Next.js App Router error boundaries with auto-refresh/redirect fallbacks, and resilient client navigation recovery.

---

## Execution Waves

### Wave 1: Fast-Path API Client, Bounded Timeouts & Stale-While-Revalidate
1. **Bounded Timeouts & SWR Fallback (`src/lib/api-client.ts`)**:
   - Reduce default `requestTimeoutMs` from `45000ms` / `15000ms` to Vercel-safe bounds (`9000ms` for standard calls, `18000ms` for report endpoints, overridable via `options.timeoutMs`) so upstream hangs fail gracefully before Vercel's serverless function timeout kills the process.
   - Add **Stale-While-Revalidate (SWR)** fallback in `serverCache`: if a live fetch fails or times out and a stale cached entry exists (within a `staleTtlSeconds` grace window, e.g., 15 minutes), return the stale cached response with `{ stale: true }` or trigger background revalidation instead of failing the page.
   - Ensure `apiGet` and `apiPost` share clean, bounded timeout & SWR behavior without duplicating logic.

2. **Non-Blocking / Fast-Path MR Session & Layout (`src/server/auth.ts`, `src/app/(mr)/layout.tsx`, `src/app/(mr)/dashboard/page.tsx`)**:
   - Bound `getCachedMrOverdueStatus` inside `getSession()` with a fast timeout (e.g., `Promise.race` with a 3500ms timeout fallback) so an MR's session check never blocks `/dashboard` or `/login` into an application timeout if the ERP bridge is slow.
   - Export `maxDuration = 60` on heavy dynamic routes (`/dashboard`, `/admin/dashboard`, `/admin/mrs/[id]`) where supported.
   - Parallelize `getLicenseStatus()`, `isUnderMaintenance()`, and `getActiveNotices()` in `MRLayout` and `MRDashboardPage` using `Promise.all` instead of sequential `await`s.

### Wave 2: Application Timeout Error Boundaries, Auto-Refresh & Redirect Fallbacks
1. **Global & Portal Error Boundaries (`src/app/global-error.tsx`, `src/app/error.tsx`, `src/app/(mr)/error.tsx`, `src/app/admin/error.tsx`)**:
   - Create Next.js App Router `error.tsx` and `global-error.tsx` boundaries that detect timeout / network / RSC / chunk-load errors (`TimeoutError`, `504`, `ChunkLoadError`, `Failed to fetch`, `Application error`).
   - Implement **automatic countdown auto-refresh** (with loop protection via `sessionStorage` retry counter so it retries up to 2 times, then offers manual retry or safe fallback redirect to `/login` or `/`).
   - Include a clear, branded fallback UI with immediate "Retry Now", "Reload Page", and "Return to Login / Home" actions.

2. **Enhanced Client `ErrorBoundary` (`src/components/error-boundary.tsx`)**:
   - Add optional auto-recovery / auto-refresh for transient chunk or network exceptions with `sessionStorage` loop guard, plus safe redirect fallback to `/dashboard` or `/login`.

3. **Prefetch / Navigation Timeout Guard (`src/components/layout/navigation-timeout-guard.tsx` or integrated in layout)**:
   - Ensure client-side route transitions or slow report tabs don't leave users stranded without recovery options.

### Wave 3: Verification, Testing & Deployment
1. **Unit & Integration Tests (`src/lib/__tests__/api-client.test.ts`, new timeout/fallback tests)**:
   - Test bounded timeout behavior and SWR stale-cache fallback on timeout/offline errors in `api-client.ts`.
   - Test MR session overdue-check timeout fallback in `auth.ts` / `overdueEngine`.
2. **Typecheck, Test Suite & Production Build**:
   - `pnpm exec tsc --noEmit` (0 errors).
   - `pnpm test` (all suites passing).
   - `pnpm build` (clean production build).
3. **Documentation**:
   - Create `.planning/phases/52-performance-and-timeout-fallbacks/52-UAT.md`.
   - Update `ROADMAP.md` and `STATE.md`.

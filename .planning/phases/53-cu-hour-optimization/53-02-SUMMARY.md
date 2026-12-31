---
phase: 53-cu-hour-optimization
plan: 02
status: complete
completed: 2026-12-31
---

# Phase 53 Plan 02 Summary: Vercel Function Invocation & Client Polling Optimization

## What Was Done

1. **Throttled `PresenceBeacon` (`src/components/dev/presence-beacon.tsx`)**
   - Increased `HEARTBEAT_INTERVAL_MS` from `30 * 1000` (30s) to `5 * 60 * 1000` (5 minutes).
   - Added `document.visibilityState === "visible"` check so background/hidden tabs do not send heartbeats.
   - Added `ROUTE_CHANGE_COOLDOWN_MS = 60 * 1000` (60s) so rapid client-side route transitions do not spam `sendPresenceHeartbeatAction`.

2. **Throttled `NotificationCenter` (`src/components/notification-center.tsx`)**
   - Increased polling interval from `30000` (30s) to `5 * 60 * 1000` (5 minutes).
   - Added `document.visibilityState === "visible"` guard to skip polling when tab is hidden.
   - Added a `60 * 1000` (60s) cooldown on window `focus` refreshes via `lastFocusLoadAtRef`.

3. **Visibility-Aware Dev Portal Panels**
   - `src/components/dev/dev-fleet-panel.tsx`: Increased polling interval from `15000` (15s) to `60000` (60s) and paused when tab is hidden.
   - `src/components/dev/dev-live-presence.tsx`: Paused `fetchPresence()` interval ticks when tab is hidden.

## Verification
- `npx tsc --noEmit` exited 0.
- `npx vitest run src/db/__tests__/drizzle.test.ts src/lib/__tests__/tenant-resolver.test.ts src/lib/__tests__/overduePolicy.test.ts`: **3 test files passed, 22 tests passed**.

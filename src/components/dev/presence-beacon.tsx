"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import { sendPresenceHeartbeatAction } from "@/server/actions/presenceActions";

const HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes (throttled to reduce Vercel/Neon load)
const ROUTE_CHANGE_COOLDOWN_MS = 60 * 1000; // 60 seconds minimum between route-change heartbeats
const SESSION_STORAGE_KEY = "pharmaql_presence_session_id";

export function PresenceBeacon() {
	const pathname = usePathname();
	const searchParams = useSearchParams();
	const router = useRouter();

	const sessionIdRef = useRef<string | null>(null);
	const isSendingRef = useRef(false);
	const lastSentUrlRef = useRef<string>("");
	const lastSentAtRef = useRef<number>(0);

	useEffect(() => {
		// Restore session ID from sessionStorage if existing in tab
		if (typeof window !== "undefined") {
			sessionIdRef.current = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
		}
	}, []);

	useEffect(() => {
		let isMounted = true;

		async function sendHeartbeat() {
			if (isSendingRef.current) return;
			isSendingRef.current = true;

			try {
				const currentUrl =
					typeof window !== "undefined"
						? `${window.location.pathname}${window.location.search}`
						: pathname || "/";

				const title = typeof document !== "undefined" ? document.title : "";
				const screenRes =
					typeof window !== "undefined" && window.screen
						? `${window.screen.width}x${window.screen.height}`
						: undefined;

				const res = await sendPresenceHeartbeatAction({
					sessionId: sessionIdRef.current || undefined,
					currentPage: currentUrl,
					currentTitle: title,
					screenResolution: screenRes,
				});

				if (!isMounted) return;

				if (res.success && res.sessionId) {
					sessionIdRef.current = res.sessionId;
					if (typeof window !== "undefined") {
						window.sessionStorage.setItem(SESSION_STORAGE_KEY, res.sessionId);
					}
				}

				// If developer remotely revoked this session, instantly redirect
				if (res.isRevoked) {
					if (typeof window !== "undefined") {
						window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
						window.location.href = "/login?reason=session_revoked";
					} else {
						router.push("/login?reason=session_revoked");
					}
				}

				lastSentUrlRef.current = currentUrl;
				lastSentAtRef.current = Date.now();
			} catch (err) {
				// Non-blocking telemetry error - ignore silently
			} finally {
				isSendingRef.current = false;
			}
		}

		// Send on initial mount, or on route transition after cooldown (only when tab is visible)
		const activeUrl = `${pathname}${searchParams?.toString() ? `?${searchParams.toString()}` : ""}`;
		const isVisible = typeof document === "undefined" || document.visibilityState === "visible";
		const cooldownElapsed = lastSentAtRef.current === 0 || Date.now() - lastSentAtRef.current >= ROUTE_CHANGE_COOLDOWN_MS;
		if (isVisible && activeUrl !== lastSentUrlRef.current && cooldownElapsed) {
			sendHeartbeat();
		}

		// Periodic heartbeat timer (paused when tab is hidden)
		const timer = setInterval(() => {
			if (typeof document !== "undefined" && document.visibilityState !== "visible") {
				return;
			}
			sendHeartbeat();
		}, HEARTBEAT_INTERVAL_MS);

		return () => {
			isMounted = false;
			clearInterval(timer);
		};
	}, [pathname, searchParams, router]);

	return null;
}

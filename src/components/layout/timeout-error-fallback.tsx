"use client";

import React, { useEffect, useState } from "react";

interface TimeoutErrorFallbackProps {
	error: Error & { digest?: string };
	reset?: () => void;
	fallbackRedirectUrl?: string;
	fallbackLabel?: string;
}

const RETRY_STORAGE_KEY = "pharmaql_auto_retry_state";
const MAX_AUTO_RETRIES = 2;
const RETRY_WINDOW_MS = 60_000;

function isTransientOrTimeoutError(error?: Error & { digest?: string }): boolean {
	if (!error) return true;
	const msg = (error.message || "").toLowerCase();
	const name = (error.name || "").toLowerCase();
	return (
		Boolean(error.digest) ||
		name.includes("timeout") ||
		name.includes("chunkload") ||
		msg.includes("timeout") ||
		msg.includes("504") ||
		msg.includes("502") ||
		msg.includes("503") ||
		msg.includes("failed to fetch") ||
		msg.includes("loading chunk") ||
		msg.includes("network") ||
		msg.includes("application error") ||
		msg.includes("server")
	);
}

export function TimeoutErrorFallback({
	error,
	reset,
	fallbackRedirectUrl = "/login",
	fallbackLabel = "Return to Login",
}: TimeoutErrorFallbackProps) {
	const [countdown, setCountdown] = useState<number | null>(null);
	const [retriesExhausted, setRetriesExhausted] = useState(false);

	useEffect(() => {
		if (typeof window === "undefined") return;
		if (!isTransientOrTimeoutError(error)) return;

		let count = 0;
		const now = Date.now();
		try {
			const raw = window.sessionStorage.getItem(RETRY_STORAGE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw) as { count: number; ts: number };
				if (now - parsed.ts < RETRY_WINDOW_MS) {
					count = parsed.count;
				}
			}
		} catch {}

		if (count >= MAX_AUTO_RETRIES) {
			setRetriesExhausted(true);
			setCountdown(8);
			return;
		}

		setCountdown(3);
		const timer = setInterval(() => {
			setCountdown((prev) => {
				if (prev === null) return null;
				if (prev <= 1) {
					clearInterval(timer);
					try {
						window.sessionStorage.setItem(
							RETRY_STORAGE_KEY,
							JSON.stringify({ count: count + 1, ts: Date.now() }),
						);
					} catch {}
					if (reset) {
						reset();
					} else {
						window.location.reload();
					}
					return 0;
				}
				return prev - 1;
			});
		}, 1000);

		return () => clearInterval(timer);
	}, [error, reset]);

	// If auto-retries are exhausted, count down to safe fallback redirect
	useEffect(() => {
		if (!retriesExhausted || typeof window === "undefined") return;

		const timer = setInterval(() => {
			setCountdown((prev) => {
				if (prev === null) return null;
				if (prev <= 1) {
					clearInterval(timer);
					try {
						window.sessionStorage.removeItem(RETRY_STORAGE_KEY);
					} catch {}
					window.location.assign(fallbackRedirectUrl);
					return 0;
				}
				return prev - 1;
			});
		}, 1000);

		return () => clearInterval(timer);
	}, [retriesExhausted, fallbackRedirectUrl]);

	const handleManualRefresh = () => {
		try {
			window.sessionStorage.removeItem(RETRY_STORAGE_KEY);
		} catch {}
		window.location.reload();
	};

	const handleRedirect = () => {
		try {
			window.sessionStorage.removeItem(RETRY_STORAGE_KEY);
		} catch {}
		window.location.assign(fallbackRedirectUrl);
	};

	return (
		<div className="flex min-h-[70vh] w-full items-center justify-center bg-[#F8FAFC] p-6 text-[#0B2545]">
			<div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-lg">
				<div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
					<svg
						className="h-7 w-7 animate-spin"
						fill="none"
						stroke="currentColor"
						viewBox="0 0 24 24"
					>
						<path
							d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth={2}
						/>
					</svg>
				</div>

				<h2 className="font-extrabold text-xl text-[#0B2545]">
					{retriesExhausted
						? "Connection Timed Out"
						: "Reconnecting to PharmaQL..."}
				</h2>
				<p className="mt-2 text-gray-600 text-sm">
					{retriesExhausted
						? `The server took too long to respond. Redirecting to ${fallbackRedirectUrl} in ${countdown ?? 0}s...`
						: countdown !== null
							? `A temporary timeout occurred. Automatically refreshing in ${countdown}s...`
							: "An unexpected error interrupted this page."}
				</p>

				<div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
					<button
						className="rounded-xl bg-[#0071BC] px-4 py-2.5 font-bold text-sm text-white shadow-sm hover:bg-[#005a96] transition"
						onClick={handleManualRefresh}
						type="button"
					>
						Refresh Now
					</button>
					<button
						className="rounded-xl border border-gray-300 bg-white px-4 py-2.5 font-bold text-sm text-gray-700 hover:bg-gray-50 transition"
						onClick={handleRedirect}
						type="button"
					>
						{fallbackLabel}
					</button>
				</div>
			</div>
		</div>
	);
}

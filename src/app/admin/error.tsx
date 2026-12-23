"use client";

import { TimeoutErrorFallback } from "@/components/layout/timeout-error-fallback";

export default function AdminPortalError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	return (
		<TimeoutErrorFallback
			error={error}
			fallbackLabel="Return to Admin Login"
			fallbackRedirectUrl="/login?mode=admin"
			reset={reset}
		/>
	);
}

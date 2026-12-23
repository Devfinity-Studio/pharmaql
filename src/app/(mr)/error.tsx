"use client";

import { TimeoutErrorFallback } from "@/components/layout/timeout-error-fallback";

export default function MRPortalError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	return (
		<TimeoutErrorFallback
			error={error}
			fallbackLabel="Return to Login"
			fallbackRedirectUrl="/login"
			reset={reset}
		/>
	);
}

"use client";

import { TimeoutErrorFallback } from "@/components/layout/timeout-error-fallback";

export default function GlobalError({
	error,
	reset,
}: {
	error: Error & { digest?: string };
	reset: () => void;
}) {
	return (
		<html lang="en">
			<body className="bg-[#F8FAFC]">
				<TimeoutErrorFallback
					error={error}
					fallbackLabel="Go to Home"
					fallbackRedirectUrl="/"
					reset={reset}
				/>
			</body>
		</html>
	);
}

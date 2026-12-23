import { headers } from "next/headers";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
	try {
		const reqHeaders = await headers();
		const tenantLogo = reqHeaders.get("x-tenant-logo");

		if (!tenantLogo) {
			return NextResponse.redirect(new URL("/devfinity.png", request.url));
		}

		if (tenantLogo.startsWith("/")) {
			return NextResponse.redirect(new URL(tenantLogo, request.url));
		}

		if (!tenantLogo.startsWith("https://") && !tenantLogo.startsWith("http://")) {
			return NextResponse.redirect(new URL("/devfinity.png", request.url));
		}

		const upstream = await fetch(tenantLogo, {
			signal: AbortSignal.timeout(8000),
			cache: "no-store",
		});

		if (!upstream.ok) {
			return NextResponse.redirect(new URL("/devfinity.png", request.url));
		}

		const contentType = upstream.headers.get("content-type") || "image/png";
		if (!contentType.startsWith("image/")) {
			return NextResponse.redirect(new URL("/devfinity.png", request.url));
		}

		const buffer = await upstream.arrayBuffer();
		return new NextResponse(buffer, {
			status: 200,
			headers: {
				"Content-Type": contentType,
				"Cache-Control": "public, max-age=60, stale-while-revalidate=300",
			},
		});
	} catch {
		return NextResponse.redirect(new URL("/devfinity.png", request.url));
	}
}

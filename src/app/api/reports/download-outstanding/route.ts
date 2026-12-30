import { headers } from "next/headers";
import { NextResponse } from "next/server";
import * as xlsx from "xlsx";
import { recordAuditEvent } from "@/lib/audit-logger";
import { getDefaultTMinus1MonthRange } from "@/lib/dateUtils";
import { buildStyledExcelBuffer } from "@/lib/excel";
import { sanitizeDateRangeForRole } from "@/lib/dateUtils";
import { rateLimitReportDownload } from "@/lib/rate-limit";
import { getClientIp, getClientUserAgent } from "@/lib/security";
import { getMRInfo } from "@/server/actions/mrInfo";
import { getOverdueBlockingStatus } from "@/server/actions/overduePolicy";
import { matchesAssignedDivision } from "@/lib/division-filter";
import { getMRwisePeriodicalOutstanding } from "@/server/actions/reportQueries";
import { auth } from "@/server/auth";

export async function GET(request: Request) {
	const reqHeaders = await headers();
	const session = await auth.api.getSession({
		headers: reqHeaders,
	});

	if (!session || !session.user) {
		return new NextResponse("Unauthorized", { status: 401 });
	}

	const clientIp = getClientIp(reqHeaders);
	const userAgent = getClientUserAgent(reqHeaders);

	// Rate Limiting: Max 30 exports per 5 minutes per user/IP
	const rateCheck = rateLimitReportDownload(clientIp, session.user.id);
	if (!rateCheck.allowed) {
		await recordAuditEvent({
			event: "RATE_LIMIT_EXCEEDED",
			userId: session.user.id,
			userEmail: session.user.email,
			role: session.user.role,
			ip: clientIp,
			userAgent,
			details: {
				endpoint: "/api/reports/download-outstanding",
				reason: rateCheck.message,
			},
		});

		return new NextResponse(rateCheck.message, {
			status: 429,
			headers: { "Retry-After": String(rateCheck.resetInSeconds) },
		});
	}

	const { searchParams } = new URL(request.url);
	const mrId = searchParams.get("mrId");
	const division =
		searchParams.get("division") || searchParams.get("company") || "All";
	const from = searchParams.get("from");
	const to = searchParams.get("to");
	const format = searchParams.get("format") || "csv"; // csv or excel

	const requestingUserId = session.user.id;
	const isAdmin =
		(session.user as any).role === "ADMIN" ||
		(session.user as any).role === "DEVELOPER";

	// For Company-Wide Overdue export, mrId can be empty or "all"
	const effectiveMrId = mrId && mrId.toLowerCase() !== "all" ? mrId : "";
	const isSelf = effectiveMrId && String(requestingUserId) === String(effectiveMrId);

	if (!isAdmin && !isSelf && effectiveMrId) {
		return new NextResponse("Forbidden", { status: 403 });
	}

	// Get MR Info if a specific MR is requested
	const mrInfo = effectiveMrId ? await getMRInfo(effectiveMrId) : null;
	if (effectiveMrId && !mrInfo) {
		return new NextResponse("MR not found", { status: 404 });
	}

	const canViewOverdue = isAdmin || isSelf || (mrInfo && (mrInfo.canViewOverdue || mrInfo.canViewSales || (mrInfo.rank !== undefined && mrInfo.rank >= 1)));
	if (!canViewOverdue && !isAdmin) {
		return new NextResponse("Forbidden - View disabled", { status: 403 });
	}

	// The stored procedure rptMRwisePeriodicalOutstanding creates temporary table tmpMR (MRId INT)
	// and strictly accepts exactly 1 MR ID matching the company whose report is being generated.
	const assigned = mrInfo?.assignments && mrInfo.assignments.length > 0
		? mrInfo.assignments
		: [];

	const selectedAssignments =
		division === "All"
			? assigned
			: assigned.filter(
					(a) =>
						(a.division && a.division.toLowerCase() === division.toLowerCase()) ||
						(a.manufacturer && a.manufacturer.toLowerCase() === division.toLowerCase()) ||
						(a.company && a.company.toLowerCase() === division.toLowerCase()) ||
						(a.companyCode && a.companyCode.toLowerCase() === division.toLowerCase()),
				);

	const companyParam = searchParams.get("company") || searchParams.get("compCode") || "";
	const compCodeToQuery =
		companyParam ||
		(division === "All"
			? mrInfo?.companyCode || selectedAssignments[0]?.companyCode || mrInfo?.company || ""
			: selectedAssignments[0]?.companyCode ||
				(mrInfo?.companyCode && (mrInfo.company === division || mrInfo.division === division)
					? mrInfo.companyCode
					: division));

	// In Technomax ERP, the Overdue statement (rptMRwisePeriodicalOutstanding) is a company-wide report
	// bifurcated MR-wise. By default, p_MRId is '' (empty string) so all MRs for the company are returned.
	const targetMrId = searchParams.get("mr") || searchParams.get("singleMr") || "";

	const rawAsOn = searchParams.get("asOn") || searchParams.get("to") || to || new Date().toISOString().slice(0, 10);
	const rawMaxDays = reqHeaders.get("x-tenant-max-data-days");
	const maxDataDays = rawMaxDays && !isNaN(Number(rawMaxDays)) ? Number(rawMaxDays) : null;
	const sanitizedOutstandingDates = sanitizeDateRangeForRole({
		asOn: rawAsOn,
		role: session.user.role,
		maxDataDays,
	});
	const asOn = sanitizedOutstandingDates.asOn || rawAsOn;
	const recDate = searchParams.get("recDate") || searchParams.get("receivedDate") || asOn;
	const overduePolicy = await getOverdueBlockingStatus();
	const finYearStart = overduePolicy.overdueFromDate || "2026-04-01";
	const defaultTo = asOn;

	let procResult = await getMRwisePeriodicalOutstanding({
		mrId: targetMrId,
		compCode: compCodeToQuery,
		fromDate: finYearStart,
		toDate: defaultTo,
		recDate: recDate,
		locNo: mrInfo?.locNo || "11",
	});

	// Backward compatibility fallback for older API server binaries
	if (
		!procResult.success &&
		targetMrId === "" &&
		(procResult.error?.includes("mrId is required") || procResult.error?.includes("Validation Error"))
	) {
		procResult = await getMRwisePeriodicalOutstanding({
			mrId: mrId || "",
			compCode: compCodeToQuery,
			fromDate: finYearStart,
			toDate: defaultTo,
			recDate: recDate,
			locNo: mrInfo?.locNo || "11",
		});
	}

	if (!procResult.success || !procResult.data) {
		return new NextResponse(
			`Error fetching outstanding report: ${procResult.error || "Query failed"}`,
			{ status: 500 },
		);
	}

	const timestampStr = new Date().toLocaleString("en-IN", {
		dateStyle: "medium",
		timeStyle: "short",
	});
	const mrName = mrInfo?.name || "All MRs";
	const safeDivision = division.replace(/[^a-zA-Z0-9]/g, "_");
	const dateRangeTag = asOn;
	const filename = `${safeDivision}_MRwise_Overdue_AsOn_${dateRangeTag}`;

	let rawOutRows = procResult.data || [];
	if (selectedAssignments.length > 0) {
		rawOutRows = rawOutRows.filter((r) =>
			matchesAssignedDivision(r.Division, r.CompCode, division, selectedAssignments),
		);
	} else if (division !== "All") {
		const sel = division.trim().toUpperCase();
		rawOutRows = rawOutRows.filter((r) => {
			const rowDiv = (r.Division || "").toString().trim().toUpperCase();
			const rowComp = (r.CompCode || "").toString().trim().toUpperCase();
			if (rowDiv) {
				return rowDiv === sel || rowDiv.includes(sel) || sel.includes(rowDiv);
			}
			return rowComp === sel || rowComp.includes(sel) || sel.includes(rowComp);
		});
	}

	// Group raw procedure rows by unique invoice (ID or DocNo) to aggregate multiple receipt adjustments
	const invoiceMap = new Map<string, {
		baseRow: typeof rawOutRows[0];
		totalAdj: number;
		lastRecDate: string;
	}>();

	for (const row of rawOutRows) {
		const invKey = String(row.ID || row.DocNo || "").trim();
		if (!invKey) continue;
		const adj = Number(row.AdjAmt || 0);

		if (!invoiceMap.has(invKey)) {
			invoiceMap.set(invKey, {
				baseRow: row,
				totalAdj: adj,
				lastRecDate: row.RecDate ? String(row.RecDate) : "",
			});
		} else {
			const entry = invoiceMap.get(invKey)!;
			entry.totalAdj += adj;
			if (row.RecDate) {
				entry.lastRecDate = String(row.RecDate);
			}
		}
	}

	// Filter strictly for entries where original Amount - totalAdj > 0 (pending balance)
	const reportData = Array.from(invoiceMap.values())
		.filter(({ baseRow, totalAdj }) => {
			const originalAmt = Number(baseRow.Amount || 0);
			return originalAmt - totalAdj > 0.001;
		})
		.map(({ baseRow: row, totalAdj, lastRecDate }) => {
			const originalAmt = Number(row.Amount || 0);
			const receivedAmt = totalAdj;
			const balanceAmt = originalAmt - receivedAmt;
			const billDateStr = row.DocDate
				? new Date(row.DocDate).toLocaleDateString("en-GB")
				: "N/A";
			const dueDateStr = row.DueDate ? String(row.DueDate).split("T")[0] : billDateStr;
			const recDateStr = lastRecDate
				? new Date(lastRecDate).toLocaleDateString("en-GB")
				: "";
			const rawDueDays = Number(row.OverDays || 0);

			return {
				"MR Name": row.MRName || mrName,
				"Doc Type": row.DocType || "SALE",
				"City": row.City || "Unknown",
				"Area": row.Area || "General",
				"Customer Code": row.CustCode || "",
				"Customer / Party": row.Customer || "Unknown",
				"Doctor / Party": row.Customer || "Unknown",
				"Address": row.Address1 || "",
				"Bill No": row.DocNo || "N/A",
				"Invoice No": row.DocNo || "N/A",
				"Bill Date": billDateStr,
				"Invoice Date": billDateStr,
				"Due Date": dueDateStr,
				"Due Days": rawDueDays,
				"Invoice Amount": originalAmt,
				"Received Amount": receivedAmt,
				"Received Date": recDateStr,
				"Pending Amount": balanceAmt,
				"Balance Amount": balanceAmt,
				"Amount Due": balanceAmt,
				"Purchase Days": rawDueDays,
				"Overdue Days": rawDueDays,
				Division: row.Division || division,
				"Company Code": row.CompCode || compCodeToQuery,
				Company: row.CompCode || compCodeToQuery || row.Division || division,
				Manufacturer: row.CompCode || row.Division || division,
				"Generated At": timestampStr,
			};
		});

	// Sort MR-wise, then Customer / Party, then Invoice Date
	reportData.sort((a, b) => {
		const mrDiff = (a["MR Name"] || "").localeCompare(b["MR Name"] || "");
		if (mrDiff !== 0) return mrDiff;
		const custDiff = (a["Customer / Party"] || "").localeCompare(b["Customer / Party"] || "");
		if (custDiff !== 0) return custDiff;
		return (a["Invoice Date"] || "").localeCompare(b["Invoice Date"] || "");
	});

	if (format === "json") {
		return NextResponse.json(reportData);
	}

	// Tabular spreadsheet data grouped MR-wise with subtotals
	const mrNames = Array.from(new Set(reportData.map((r) => r["MR Name"]))).sort();
	const tabularData: any[] = [];
	let totalOriginalAmt = 0;
	let totalAdjAmt = 0;
	let totalBalanceAmt = 0;

	for (const mr of mrNames) {
		const mrRows = reportData.filter((r) => r["MR Name"] === mr);
		let mrOriginalAmt = 0;
		let mrAdjAmt = 0;
		let mrBalanceAmt = 0;

		for (const r of mrRows) {
			mrOriginalAmt += r["Invoice Amount"];
			mrAdjAmt += r["Received Amount"];
			mrBalanceAmt += r["Pending Amount"];

			totalOriginalAmt += r["Invoice Amount"];
			totalAdjAmt += r["Received Amount"];
			totalBalanceAmt += r["Pending Amount"];

			tabularData.push({
				"MR Name": r["MR Name"],
				"Customer / Party": r["Customer / Party"],
				City: r.City,
				Area: r.Area,
				"Doc Type": r["Doc Type"],
				"Invoice No": r["Invoice No"],
				"Invoice Date": r["Invoice Date"],
				"Due Date": r["Due Date"],
				"Due Days": r["Due Days"],
				"Invoice Amount": Number(r["Invoice Amount"].toFixed(2)),
				"Received Amount": Number(r["Received Amount"].toFixed(2)),
				"Received Date": r["Received Date"],
				"Pending Amount": Number(r["Pending Amount"].toFixed(2)),
			});
		}

		if (mrNames.length > 1) {
			tabularData.push({
				"MR Name": `Total for ${mr}`,
				"Customer / Party": "",
				City: "",
				Area: "",
				"Doc Type": "",
				"Invoice No": "",
				"Invoice Date": "",
				"Due Date": "",
				"Due Days": "" as any,
				"Invoice Amount": Number(mrOriginalAmt.toFixed(2)),
				"Received Amount": Number(mrAdjAmt.toFixed(2)),
				"Received Date": "",
				"Pending Amount": Number(mrBalanceAmt.toFixed(2)),
			});
		}
	}

	if (format === "excel") {
		const columns = [
			{ header: "MR Name", key: "MR Name", width: 22 },
			{ header: "Customer / Party", key: "Customer / Party", width: 34 },
			{ header: "City", key: "City", width: 18 },
			{ header: "Doc Type", key: "Doc Type", width: 12 },
			{ header: "Invoice No", key: "Invoice No", width: 14 },
			{ header: "Invoice Date", key: "Invoice Date", width: 14 },
			{ header: "Due Date", key: "Due Date", width: 14 },
			{
				header: "Due Days",
				key: "Due Days",
				width: 12,
				numFmt: "#,##0",
			},
			{
				header: "Invoice Amount",
				key: "Invoice Amount",
				width: 16,
				numFmt: "#,##0.00",
			},
			{
				header: "Received Amount",
				key: "Received Amount",
				width: 16,
				numFmt: "#,##0.00",
			},
			{
				header: "Pending Amount",
				key: "Pending Amount",
				width: 16,
				numFmt: "#,##0.00",
			},
		];

		const excelBuf = await buildStyledExcelBuffer({
			sheetName: "Outstanding",
			title: "MRwise Periodical Outstanding Statement",
			metadata: {
				mrName: division === "All" ? "All MRs" : `${division} Division (All MRs)`,
				company: mrInfo?.company || division,
				division: mrInfo?.division || division,
				period: `As on ${new Date(asOn || Date.now()).toLocaleDateString("en-GB")}`,
				year: "2026-27",
			},
			columns,
			data: tabularData,
			totals: {
				"MR Name": "GRAND TOTAL",
				"Invoice Amount": Number(totalOriginalAmt.toFixed(2)),
				"Received Amount": Number(totalAdjAmt.toFixed(2)),
				"Pending Amount": Number(totalBalanceAmt.toFixed(2)),
			},
		});

		return new NextResponse(new Uint8Array(excelBuf), {
			headers: {
				"Content-Disposition": `attachment; filename="${filename}.xlsx"`,
				"Content-Type":
					"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			},
		});
	}

	// Append grand total row for CSV
	if (tabularData.length > 0) {
		tabularData.push({
			"MR Name": "Grand Total",
			City: "",
			Area: "",
			"Customer / Party": "",
			"Doc Type": "",
			"Invoice No": "",
			"Invoice Date": "",
			"Due Date": "",
			"Due Days": "" as any,
			"Invoice Amount": Number(totalOriginalAmt.toFixed(2)),
			"Received Amount": Number(totalAdjAmt.toFixed(2)),
			"Received Date": "",
			"Pending Amount": Number(totalBalanceAmt.toFixed(2)),
		});
	}

	// CSV
	const firstRow = tabularData[0];
	if (!firstRow) {
		return new NextResponse("No data available", { status: 200 });
	}
	const headersKeys = Object.keys(firstRow);
	const csvContent = [
		headersKeys.join(","),
		...tabularData.map((row: any) =>
			headersKeys
				.map((key) => {
					const val = row[key];
					return typeof val === "string" ? `"${val.replace(/"/g, '""')}"` : val;
				})
				.join(","),
		),
	].join("\n");

	return new NextResponse(csvContent, {
		headers: {
			"Content-Disposition": `attachment; filename="${filename}.csv"`,
			"Content-Type": "text/csv; charset=utf-8",
		},
	});
}

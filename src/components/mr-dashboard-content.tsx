import Link from "next/link";
import React, { Suspense } from "react";
import { DataSyncButton } from "@/components/data-sync-button";
import { DateRangePicker } from "@/components/date-range-picker";
import { FilterSelect } from "@/components/filter-select";
import { FreeSchemeReportView } from "@/components/free-scheme-report-view";
import { MROverdueWarningModal } from "@/components/mr-overdue-warning-modal";
import { OfflineReportSync } from "@/components/offline-report-sync";
import { OutstandingDownloadButtons } from "@/components/outstanding-download-buttons";
import { OverdueReportView } from "@/components/overdue-report-view";
import { ExpiryReportView } from "@/components/expiry-report-view";
import { ExpiryDownloadButtons } from "@/components/expiry-download-buttons";
import { PartyReportView } from "@/components/party-report-view";
import { ProductReportView } from "@/components/product-report-view";
import { ReportDownloadButtons } from "@/components/report-download-buttons";
import { ReportTableSkeleton } from "@/components/report-table-skeleton";
import { StockAndSalesReportView } from "@/components/stock-and-sales-report-view";
import { StockReportView } from "@/components/stock-report-view";
import { isFeatureEnabledForRole } from "@/lib/maintenance";
import {
	getItemCustomerSale,
	getMRwisePeriodicalOutstanding,
	type OverduePeriodicalOutstandingRow,
} from "@/server/actions/reportQueries";
import { getItemDivisionMap } from "@/server/actions/itemCatalog";
import { calculateMaxDataCutoff } from "@/lib/dateUtils";
import { getOverdueBlockingStatus } from "@/server/actions/overduePolicy";
import { getMRInfo } from "@/server/actions/mrInfo";

function ServiceMaintenanceNotice({
	title,
	message,
}: {
	title: string;
	message?: string;
}) {
	return (
		<div className="my-6 flex flex-col items-center justify-center rounded-2xl border border-amber-200 bg-amber-50/70 p-12 text-center">
			<div className="mb-3 rounded-full bg-amber-100 p-3 text-amber-600">
				<svg
					className="h-8 w-8"
					fill="none"
					stroke="currentColor"
					viewBox="0 0 24 24"
				>
					<path
						d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth={2}
					/>
				</svg>
			</div>
			<h3 className="font-bold text-gray-900 text-lg">{title}</h3>
			<p className="mt-1 max-w-md text-gray-600 text-sm">
				{message ||
					"This service is temporarily undergoing scheduled maintenance. Please check back shortly."}
			</p>
		</div>
	);
}

export async function MrDashboardContent({
	mrId,
	searchParams,
	isAdminView = false,
}: {
	mrId: string;
	searchParams?: {
		division?: string;
		from?: string;
		to?: string;
		tab?: string;
		product?: string;
		party?: string;
		q?: string;
		debug?: string;
	};
	isAdminView?: boolean;
}) {
	const viewerRole = isAdminView ? "ADMIN" : "MR";

	// 1. Batch-fetch MR Info, Overdue Policy, Feature Toggles, and Overdue Evaluation in parallel
	const [
		mrInfo,
		overduePolicy,
		mrOverdueStatus,
		salesFeature,
		stockFeature,
		partyFeature,
		productsFeature,
		claimFeature,
		overdueFeature,
		exportFeature,
	] = await Promise.all([
		getMRInfo(mrId),
		getOverdueBlockingStatus(),
		!isAdminView
			? import("@/server/actions/overdueEngine")
					.then(({ evaluateMROverdueStatus }) =>
						Promise.race([
							evaluateMROverdueStatus(mrId),
							new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
						]),
					)
					.catch(() => null)
			: Promise.resolve(null),
		isFeatureEnabledForRole("sales", viewerRole),
		isFeatureEnabledForRole("stock", viewerRole),
		isFeatureEnabledForRole("party", viewerRole),
		isFeatureEnabledForRole("products", viewerRole),
		isFeatureEnabledForRole("claim", viewerRole),
		isFeatureEnabledForRole("overdue", viewerRole),
		isFeatureEnabledForRole("export", viewerRole),
	]);

	if (!mrInfo) {
		return (
			<div className="p-8 text-center font-bold text-red-500">
				MR not found.
			</div>
		);
	}

	// 2. Get MR's assigned divisions from scanned database assignments
	const effectiveAssignments =
		mrInfo.assignments && mrInfo.assignments.length > 0
			? mrInfo.assignments
			: mrInfo.division || mrInfo.company
				? [
						{
							id: `legacy-${mrId}`,
							mrId,
							manufacturer: mrInfo.company || mrInfo.division || "General",
							division: mrInfo.division || null,
							company: mrInfo.company || null,
							companyCode: mrInfo.companyCode || undefined,
							assignedAt: new Date(),
						},
					]
				: [];

	const assignedDivisions = Array.from(
		new Set(
			effectiveAssignments
				.map((a: any) => a.division || a.manufacturer)
				.filter(Boolean),
		),
	) as string[];

	if (assignedDivisions.length === 0) {
		return (
			<div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
				<h2 className="font-extrabold text-3xl text-[#0B2545]">
					No Data Assigned
				</h2>
				<p className="mt-4 max-w-md font-medium text-gray-500">
					{isAdminView
						? `You have not assigned any divisions to ${mrInfo.name}.`
						: "Your administrator has not assigned any divisions to your account yet. Please contact your admin for access."}
				</p>
			</div>
		);
	}

	// 3. Filter by Division Tab
	const selectedDivision = searchParams?.division || "All";
	const selectedAssignments =
		selectedDivision === "All"
			? effectiveAssignments
			: effectiveAssignments.filter(
					(a) => (a.division || a.manufacturer) === selectedDivision,
				);

	const mrMinDate = !isAdminView && overduePolicy.maxDataDays
		? calculateMaxDataCutoff(overduePolicy.maxDataDays) ?? undefined
		: undefined;

	// Determine permissions
	const canViewSales = isAdminView || mrInfo.canViewSales;
	const canViewStock = isAdminView || mrInfo.canViewStock;
	const canViewStockAndSales =
		isAdminView || mrInfo.canViewStockAndSales || mrInfo.canViewStock;
	const canViewFreeScheme = isAdminView || mrInfo.canViewFreeScheme;
	const canViewPartyWise = isAdminView || mrInfo.canViewPartyWise;
	const canViewProductWise = isAdminView || mrInfo.canViewProductWise;
	const canViewExpiry = isAdminView || mrInfo.canViewExpiry || (mrInfo.rank !== undefined && mrInfo.rank >= 1);
	const canViewOverdue = isAdminView || mrInfo.canViewOverdue || (mrInfo.rank !== undefined && mrInfo.rank >= 1);

	let totalSales = 0;
	let totalInvoicesAmt = 0;
	let totalOutstandingAmt = 0;

	let productReports: any[] = [];
	let monthlyReports: any[] = [];
	let quarterlyReports: any[] = [];
	let yearlyReports: any[] = [];
	const stockMap = new Map<string, number>();

	let recentInvoices: any[] = [];
	let outstandingByDoctor: { doctor: string; city: string; amount: number }[] =
		[];
	const accessibleSales: any[] = [];
	const accessibleInvoices: any[] = [];
	const accessibleOutstanding: any[] = [];

	// Calculate metrics directly from live stored procedures
	const productMap = new Map<string, { name: string; total: number }>();
	const monthMap = new Map<string, number>();
	const quarterMap = new Map<string, number>();
	const yearMap = new Map<string, number>();
	const docOutMap = new Map<
		string,
		{ doctor: string; city: string; amount: number }
	>();

	accessibleSales.forEach((sale) => {
		totalSales += sale.quantity;

		const pData = productMap.get(sale.productId) || {
			name: sale.productName,
			total: 0,
		};
		pData.total += sale.quantity;
		productMap.set(sale.productId, pData);

		const date = sale.date ? new Date(sale.date) : new Date();
		const year = date.getFullYear().toString();
		const month = date.toLocaleString("default", {
			month: "short",
			year: "numeric",
		});
		const quarter = `Q${Math.floor(date.getMonth() / 3) + 1} ${year}`;

		monthMap.set(month, (monthMap.get(month) || 0) + sale.quantity);
		quarterMap.set(quarter, (quarterMap.get(quarter) || 0) + sale.quantity);
		yearMap.set(year, (yearMap.get(year) || 0) + sale.quantity);
	});

	// Process Invoices
	const sortedInvoices = accessibleInvoices.sort((a, b) => {
		const da = a.date ? a.date.getTime() : 0;
		const db = b.date ? b.date.getTime() : 0;
		return db - da;
	});

	sortedInvoices.forEach((inv) => {
		if (inv.invAmt) {
			totalInvoicesAmt += parseFloat(inv.invAmt);
		}
	});
	recentInvoices = sortedInvoices.slice(0, 8);

	// Process Outstanding
	accessibleOutstanding.forEach((out) => {
		if (out.invAmt) {
			const amt = parseFloat(out.invAmt);
			totalOutstandingAmt += amt;

			const key = `${out.doctor}-${out.city}`;
			const existing = docOutMap.get(key) || {
				doctor: out.doctor || "Unknown",
				city: out.city || "Unknown",
				amount: 0,
			};
			existing.amount += amt;
			docOutMap.set(key, existing);
		}
	});
	// Derive strictly allowed tabs according to MR Rank permissions
	const allowedTabs: string[] = [];
	if (canViewSales) allowedTabs.push("overview");
	if (canViewStock) allowedTabs.push("stock");
	if (canViewStockAndSales) allowedTabs.push("stock-and-sales");
	if (canViewPartyWise) allowedTabs.push("party");
	if (canViewProductWise) allowedTabs.push("products");
	if (canViewFreeScheme) allowedTabs.push("free-schemes");
	allowedTabs.push("overdue");
	if (canViewExpiry) allowedTabs.push("expiry");

	// Feature switchboard toggles already batched above

	const activeTab =
		searchParams?.tab && allowedTabs.includes(searchParams.tab)
			? searchParams.tab
			: allowedTabs[0] || "stock";

	// If on the Overview tab and metrics need aggregation, query stored procedures
	if (
		canViewSales &&
		activeTab === "overview" &&
		(accessibleSales.length === 0 || accessibleOutstanding.length === 0)
	) {
		const compCodeForProc = mrInfo.companyCode || mrInfo.company || "";
		const defaultFrom = searchParams?.from || "2026-04-01";
		const defaultTo = searchParams?.to || "2026-09-30";

		if (compCodeForProc) {
			try {
				const [liveSales, liveOut, itemDivisionMap] = await Promise.all([
					getItemCustomerSale({
						fromDate: defaultFrom,
						toDate: defaultTo,
						compCode: compCodeForProc,
						locNo: mrInfo.locNo || "11",
					}).catch((err) => {
						console.error(
							"[Dashboard] Error fetching live sales procedure:",
							err,
						);
						return { success: false, data: [] };
					}),
					getMRwisePeriodicalOutstanding({
						mrId,
						compCode: compCodeForProc,
						fromDate: defaultFrom,
						toDate: defaultTo,
						locNo: mrInfo.locNo || "11",
					}).catch((err) => {
						console.error(
							"[Dashboard] Error fetching live outstanding procedure:",
							err,
						);
						return { success: false, data: [] };
					}),
					selectedDivision !== "All"
						? getItemDivisionMap(compCodeForProc, mrInfo.locNo || "11")
						: Promise.resolve<Map<string, string> | null>(null),
				]);

				if (liveSales.success && liveSales.data) {
					let procSalesQty = 0;
					let procSalesAmt = 0;
					const seenInv = new Set<string>();
					const liveRecentInvoices: any[] = [];

					liveSales.data.forEach((row) => {
						if (selectedDivision !== "All" && itemDivisionMap) {
							const sel = selectedDivision.trim().toUpperCase();
							const name = (row.ItemName || "").toString().trim().toUpperCase();
							const code = (row.ItemCode || "").toString().trim().toUpperCase();
							const itemDiv =
								itemDivisionMap.get(name) || itemDivisionMap.get(code);
							if (
								!itemDiv ||
								!(
									itemDiv === sel ||
									itemDiv.includes(sel) ||
									sel.includes(itemDiv)
								)
							) {
								return;
							}
						}

						const q = Number(row.Qty || 0);
						const a = Number(row.IAmt || 0);
						procSalesQty += q;
						procSalesAmt += a;

						if (row.InvNo && !seenInv.has(row.InvNo)) {
							seenInv.add(row.InvNo);
							liveRecentInvoices.push({
								invNo: row.InvNo,
								date: row.InvDt ? new Date(row.InvDt) : undefined,
								invType: row.DocType || "INV",
								invAmt: row.IAmt,
							});
						}

						const pData = productMap.get(
							String(row.ItemID || row.ItemCode),
						) || {
							name: row.ItemName || row.ItemCode || "Item",
							total: 0,
						};
						pData.total += q;
						productMap.set(String(row.ItemID || row.ItemCode), pData);

						const d = row.InvDt ? new Date(row.InvDt) : new Date();
						const m = isNaN(d.getTime())
							? "Sep 2026"
							: d.toLocaleString("default", {
									month: "short",
									year: "numeric",
								});
						monthMap.set(m, (monthMap.get(m) || 0) + q);
					});
					totalSales = procSalesQty;
					totalInvoicesAmt = procSalesAmt;
					if (liveRecentInvoices.length > 0) {
						recentInvoices = liveRecentInvoices.slice(0, 8);
					}
				}

				if (liveOut.success && liveOut.data) {
					let procOutAmt = 0;
					liveOut.data.forEach((row: OverduePeriodicalOutstandingRow) => {
						if (selectedDivision !== "All") {
							const sel = selectedDivision.trim().toUpperCase();
							const rowDiv = (row.Division || "")
								.toString()
								.trim()
								.toUpperCase();
							const rowComp = (row.CompCode || "")
								.toString()
								.trim()
								.toUpperCase();
							const matchesDiv = rowDiv
								? rowDiv === sel || rowDiv.includes(sel) || sel.includes(rowDiv)
								: rowComp === sel ||
									rowComp.includes(sel) ||
									sel.includes(rowComp);
							if (!matchesDiv) return;
						}

						const amt = Number(row.Amount || 0);
						const adj = Number(row.AdjAmt || 0);
						const net = amt - adj;
						if (net > 0) {
							procOutAmt += net;
							const doc = row.Customer || "Unknown Customer";
							const city = row.City || "Unknown City";
							const key = `${doc}-${city}`;
							const existing = docOutMap.get(key) || {
								doctor: doc,
								city: city,
								amount: 0,
							};
							existing.amount += net;
							docOutMap.set(key, existing);
						}
					});
					totalOutstandingAmt = procOutAmt;
				}
			} catch (err) {
				console.error("[Dashboard] Error in parallel metric aggregation:", err);
			}
		}
	}

	outstandingByDoctor = Array.from(docOutMap.values()).sort(
		(a, b) => b.amount - a.amount,
	);

	productReports = Array.from(productMap.values()).sort(
		(a, b) => b.total - a.total,
	);
	monthlyReports = Array.from(monthMap.entries()).map(([time, qty]) => ({
		time,
		qty,
	}));
	quarterlyReports = Array.from(quarterMap.entries()).map(([time, qty]) => ({
		time,
		qty,
	}));
	yearlyReports = Array.from(yearMap.entries()).map(([time, qty]) => ({
		time,
		qty,
	}));

	const baseUrl = isAdminView ? `/admin/mrs/${mrId}` : `/dashboard`;

	return (
		<div className="mt-2 space-y-6">
			{/* Impending Block Warning Modal for 80-90 days */}
			{!isAdminView && mrOverdueStatus?.status === "WARNING" && (
				<MROverdueWarningModal
					divisionName={mrInfo.division || mrInfo.company}
					invoices={mrOverdueStatus.warningInvoices}
					mrName={mrInfo.name}
				/>
			)}

			{/* Impending Block Warning Banner */}
			{!isAdminView && mrOverdueStatus?.status === "WARNING" && (
				<div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 shadow-sm">
					<div className="flex items-center gap-3">
						<span className="text-2xl">⚠️</span>
						<div className="flex-1">
							<h4 className="font-extrabold text-amber-900 text-sm">
								Attention: Impending Automatic Block Notice
							</h4>
							<p className="mt-0.5 text-amber-800 text-xs">
								{mrOverdueStatus.message}
							</p>
						</div>
					</div>
				</div>
			)}
			{/* TOP CONTROLS & NAVIGATION BAR (SCROLLABLE WITH REPORT) */}
			<div className="space-y-4">
				<div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
					<div>
						<h1 className="font-extrabold text-2xl text-[#0B2545] tracking-tight md:text-3xl">
							{isAdminView
								? `${mrInfo.name}'s Data`
								: `Welcome, ${mrInfo.name}`}
						</h1>
						<p className="mt-0.5 font-semibold text-gray-500 text-sm">
							Viewing aggregated sales & financial data
						</p>
						{!isAdminView && (
							<div className="mt-2 inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-1 font-medium text-gray-700 text-xs shadow-sm">
								<span className="font-extrabold text-[#0B2545]">
									Rank {mrInfo.rank || 3}
								</span>
								<span className="text-gray-300">|</span>
								<span className="text-gray-500">Access:</span>
								<span
									className={
										mrInfo.canViewStock
											? "font-semibold text-emerald-600"
											: "text-gray-300 line-through"
									}
								>
									Stock
								</span>
								{mrInfo.canViewFreeScheme && (
									<>
										<span className="text-gray-300">&bull;</span>
										<span className="font-semibold text-emerald-600">
											Claim Qty
										</span>
									</>
								)}
								{mrInfo.canViewSales && (
									<>
										<span className="text-gray-300">&bull;</span>
										<span className="font-semibold text-emerald-600">
											Sales & Analytics
										</span>
									</>
								)}
								{(mrInfo.canViewExpiry || (mrInfo.rank !== undefined && mrInfo.rank >= 1)) && (
									<>
										<span className="text-gray-300">&bull;</span>
										<span className="font-semibold text-emerald-600">
											Expiry Stock
										</span>
									</>
								)}
							</div>
						)}
					</div>
					{isAdminView && (
						<Link
							className="font-bold text-[#0071BC] text-sm underline underline-offset-4 transition-colors hover:text-[#134074]"
							href="/admin/mrs"
						>
							&larr; Back to MR List
						</Link>
					)}
				</div>

				{/* Filters and Actions */}
				<div className="flex flex-col justify-between gap-4 border-gray-200 border-b pb-3 xl:flex-row xl:items-end">
					<div className="flex flex-col gap-3">
						<div className="flex flex-wrap items-center gap-2">
							<Link
								className={`rounded-lg px-3.5 py-1.5 font-bold text-xs transition-colors ${
									selectedDivision === "All"
										? "bg-[#0B2545] text-white shadow-xs"
										: "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
								}`}
								href={`${baseUrl}?${new URLSearchParams({
									...(searchParams?.from && { from: searchParams.from }),
									...(searchParams?.to && { to: searchParams.to }),
									...(searchParams?.tab && { tab: searchParams.tab }),
									...(searchParams?.q && { q: searchParams.q }),
								}).toString()}`}
							>
								All Divisions{" "}
								{assignedDivisions.length > 1
									? `(${assignedDivisions.length})`
									: ""}
							</Link>
							{assignedDivisions.map((div) => {
								const p = new URLSearchParams();
								p.set("division", div);
								if (searchParams?.from) p.set("from", searchParams.from);
								if (searchParams?.to) p.set("to", searchParams.to);
								if (searchParams?.tab) p.set("tab", searchParams.tab);
								if (searchParams?.q) p.set("q", searchParams.q);

								return (
									<Link
										className={`rounded-lg px-3.5 py-1.5 font-bold text-xs transition-colors ${
											selectedDivision === div
												? "bg-[#0071BC] text-white shadow-xs"
												: "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
										}`}
										href={`${baseUrl}?${p.toString()}`}
										key={div}
									>
										{div}
									</Link>
								);
							})}
						</div>
						<div className="flex items-center gap-2">
							<DataSyncButton />
							{activeTab === "overdue" ? (
								<DateRangePicker showReceivedDate={true} minDate={mrMinDate} maxDataDays={!isAdminView ? overduePolicy.maxDataDays : undefined} />
							) : activeTab === "expiry" ? (
								<DateRangePicker singleDateLabel="AsOn Date" singleDateMode={true} minDate={mrMinDate} maxDataDays={!isAdminView ? overduePolicy.maxDataDays : undefined} />
							) : (
								<DateRangePicker minDate={mrMinDate} maxDataDays={!isAdminView ? overduePolicy.maxDataDays : undefined} />
							)}
						</div>
					</div>
					{/* RENDER THE CORRECT DOWNLOAD BUTTON CONDITIONALLY AT THE TOP FILTER BAR */}
					{exportFeature.enabled ? (
						<>
							{(activeTab === "products" ||
								activeTab === "free-schemes" ||
								activeTab === "stock" ||
								activeTab === "stock-and-sales" ||
								activeTab === "party") && (
								<ReportDownloadButtons activeTab={activeTab} mrId={mrId} />
							)}
							{activeTab === "overdue" && (
								<OutstandingDownloadButtons mrId={mrId} />
							)}
							{activeTab === "expiry" && (
								<ExpiryDownloadButtons mrId={mrId} />
							)}
						</>
					) : (
						<div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-amber-800 text-xs">
							<span className="font-semibold">Export Paused (Maintenance)</span>
						</div>
					)}
				</div>

				{/* Tabs Row */}
				<div className="scrollbar-hide flex overflow-x-auto whitespace-nowrap rounded-t-xl border-gray-200 border-b bg-white px-2">
					{canViewSales && (
						<Link
							className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
								activeTab === "overview"
									? "border-[#0071BC] text-[#0071BC]"
									: "border-transparent text-gray-500 hover:text-[#0B2545]"
							}`}
							href={`${baseUrl}?${new URLSearchParams({
								...searchParams,
								tab: "overview",
							}).toString()}`}
						>
							Overview
						</Link>
					)}
					{canViewStock && (
						<Link
							className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
								activeTab === "stock"
									? "border-[#0071BC] text-[#0071BC]"
									: "border-transparent text-gray-500 hover:text-[#0B2545]"
							}`}
							href={`${baseUrl}?${new URLSearchParams({
								...searchParams,
								tab: "stock",
							}).toString()}`}
						>
							Stock MVT
						</Link>
					)}
					{canViewStockAndSales && (
						<Link
							className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
								activeTab === "stock-and-sales"
									? "border-[#0071BC] text-[#0071BC]"
									: "border-transparent text-gray-500 hover:text-[#0B2545]"
							}`}
							href={`${baseUrl}?${new URLSearchParams({
								...searchParams,
								tab: "stock-and-sales",
							}).toString()}`}
						>
							Stock & Sales
						</Link>
					)}
					{canViewPartyWise && (
						<Link
							className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
								activeTab === "party"
									? "border-[#0071BC] text-[#0071BC]"
									: "border-transparent text-gray-500 hover:text-[#0B2545]"
							}`}
							href={`${baseUrl}?${new URLSearchParams({
								...searchParams,
								tab: "party",
							}).toString()}`}
						>
							Party Wise
						</Link>
					)}
					{canViewProductWise && (
						<Link
							className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
								activeTab === "products"
									? "border-[#0071BC] text-[#0071BC]"
									: "border-transparent text-gray-500 hover:text-[#0B2545]"
							}`}
							href={`${baseUrl}?${new URLSearchParams({
								...searchParams,
								tab: "products",
							}).toString()}`}
						>
							Product Wise
						</Link>
					)}
					{canViewFreeScheme && (
						<Link
							className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
								activeTab === "free-schemes"
									? "border-[#0071BC] text-[#0071BC]"
									: "border-transparent text-gray-500 hover:text-[#0B2545]"
							}`}
							href={`${baseUrl}?${new URLSearchParams({
								...searchParams,
								tab: "free-schemes",
							}).toString()}`}
						>
							Claim Qty
						</Link>
					)}
					<Link
						className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
							activeTab === "overdue"
								? "border-[#0071BC] text-[#0071BC]"
								: "border-transparent text-gray-500 hover:text-[#0B2545]"
						}`}
						href={`${baseUrl}?${new URLSearchParams({
							...searchParams,
							tab: "overdue",
						}).toString()}`}
					>
						Overdue
					</Link>
					{canViewExpiry && (
					<Link
						className={`border-b-4 px-5 py-3 font-bold text-sm transition-colors ${
							activeTab === "expiry"
								? "border-[#0071BC] text-[#0071BC]"
								: "border-transparent text-gray-500 hover:text-[#0B2545]"
						}`}
						href={`${baseUrl}?${new URLSearchParams({
							...searchParams,
							tab: "expiry",
						}).toString()}`}
					>
						Expiry
					</Link>
					)}
				</div>
			</div>

			{/* TARGETED REPORT DATA CONTAINER WITH SUSPENSE */}
			<div className="min-h-[450px]">
				<Suspense
					fallback={<ReportTableSkeleton />}
					key={`${activeTab}-${selectedDivision}-${searchParams?.from || ""}-${searchParams?.to || ""}-${searchParams?.q || ""}-${searchParams?.party || ""}`}
				>
					{/* OVERVIEW TAB */}
					{canViewSales &&
						activeTab === "overview" &&
						(!salesFeature.enabled ? (
							<ServiceMaintenanceNotice
								message={salesFeature.message}
								title="Sales Analytics Temporarily Unavailable"
							/>
						) : (
							<div className="space-y-6">
								<OfflineReportSync
									data={{
										totalSales,
										totalInvoicesAmt,
										totalOutstandingAmt,
										monthlyReports,
									}}
									mrId={mrId}
									params={searchParams}
									tab="overview"
								/>
								{/* Refined Metric Cards Family */}
								<div className="grid grid-cols-1 gap-6 md:grid-cols-3">
									<div className="rounded-xl bg-[#0071BC] p-6 text-white shadow-sm ring-1 ring-black/10">
										<div>
											<div className="mb-1 font-bold text-blue-100 text-xs uppercase tracking-wider">
												Total Sales Volume
											</div>
											<div className="truncate font-extrabold text-4xl">
												{totalSales.toLocaleString()}
											</div>
										</div>
									</div>
									<div className="rounded-xl bg-[#1E40AF] p-6 text-white shadow-sm ring-1 ring-black/10">
										<div>
											<div className="mb-1 font-bold text-indigo-100 text-xs uppercase tracking-wider">
												Total Invoices
											</div>
											<div className="truncate font-extrabold text-4xl">
												₹
												{totalInvoicesAmt.toLocaleString(undefined, {
													minimumFractionDigits: 2,
													maximumFractionDigits: 2,
												})}
											</div>
										</div>
									</div>
									{/* Accessible Red Warning Frame Variant */}
									<div className="rounded-xl bg-red-600 p-6 text-white shadow-sm ring-1 ring-black/10">
										<div>
											<div className="mb-1 font-bold text-white text-xs uppercase tracking-wider">
												Outstanding Balance
											</div>
											<div className="truncate font-extrabold text-4xl text-white">
												₹
												{totalOutstandingAmt.toLocaleString(undefined, {
													minimumFractionDigits: 2,
													maximumFractionDigits: 2,
												})}
											</div>
										</div>
									</div>
								</div>

								<div className="grid grid-cols-1 gap-8">
									{/* Monthly Performance */}
									<div className="space-y-4">
										<h2 className="font-bold text-[#0B2545] text-xl">
											Monthly Performance
										</h2>
										<div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
											<table className="min-w-full divide-y divide-gray-200">
												<tbody className="divide-y divide-gray-200 bg-white">
													{monthlyReports.length === 0 ? (
														<tr>
															<td className="px-6 py-4 text-center font-medium text-gray-500">
																No data
															</td>
														</tr>
													) : (
														monthlyReports.slice(0, 8).map((r, idx) => (
															<tr
																className="transition-colors hover:bg-gray-50"
																key={idx}
															>
																<td className="px-6 py-4 font-bold text-[#0B2545] text-sm">
																	{r.time}
																</td>
																<td className="px-6 py-4 text-right font-bold text-[#0071BC] text-sm">
																	{r.qty.toLocaleString()}
																</td>
															</tr>
														))
													)}
												</tbody>
											</table>
										</div>
									</div>

									{/* Recent Invoices */}
									<div className="space-y-4">
										<h2 className="font-bold text-[#0B2545] text-xl">
											Recent Invoices
										</h2>
										<div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
											<table className="min-w-full divide-y divide-gray-200">
												<thead className="bg-gray-50">
													<tr>
														<th className="px-6 py-4 text-left font-bold text-gray-500 text-xs uppercase">
															Invoice No
														</th>
														<th className="px-6 py-4 text-left font-bold text-gray-500 text-xs uppercase">
															Date
														</th>
														<th className="px-6 py-4 text-left font-bold text-gray-500 text-xs uppercase">
															Type
														</th>
														<th className="px-6 py-4 text-right font-bold text-gray-500 text-xs uppercase">
															Amount
														</th>
													</tr>
												</thead>
												<tbody className="divide-y divide-gray-200 bg-white">
													{recentInvoices.length === 0 ? (
														<tr>
															<td
																className="px-6 py-8 text-center font-medium text-gray-500"
																colSpan={4}
															>
																No recent invoices.
															</td>
														</tr>
													) : (
														recentInvoices.map((inv, idx) => (
															<tr
																className="transition-colors hover:bg-gray-50"
																key={idx}
															>
																<td className="px-6 py-4 font-bold text-[#0B2545] text-sm">
																	{inv.invNo}
																</td>
																<td className="px-6 py-4 font-medium text-gray-500 text-sm">
																	{inv.date
																		? new Date(inv.date).toLocaleDateString()
																		: "N/A"}
																</td>
																<td className="px-6 py-4 text-gray-500 text-sm">
																	<span className="rounded-md bg-gray-100 px-2 py-1 font-bold text-gray-600 text-xs">
																		{inv.invType || "N/A"}
																	</span>
																</td>
																<td className="px-6 py-4 text-right font-bold text-[#0071BC] text-sm">
																	₹
																	{inv.invAmt
																		? parseFloat(inv.invAmt).toLocaleString(
																				undefined,
																				{
																					minimumFractionDigits: 2,
																					maximumFractionDigits: 2,
																				},
																			)
																		: "0.00"}
																</td>
															</tr>
														))
													)}
												</tbody>
											</table>
										</div>
									</div>
								</div>
							</div>
						))}

					{/* DYNAMIC REPORTS */}
					{activeTab === "products" &&
						canViewProductWise &&
						(!productsFeature.enabled ? (
							<ServiceMaintenanceNotice
								message={productsFeature.message}
								title="Product Wise Report Temporarily Unavailable"
							/>
						) : (
							<div>
								<div className="mb-4 flex items-center justify-between">
									<form
										action={baseUrl}
										className="flex w-full max-w-sm gap-2"
										method="GET"
									>
										{Object.entries(searchParams || {}).map(([k, v]) => {
											if (k === "q") return null;
											return (
												<input
													key={k}
													name={k}
													type="hidden"
													value={v as string}
												/>
											);
										})}
										<input
											className="flex-1 rounded-xl border border-gray-300 px-3 py-2"
											defaultValue={searchParams?.q || ""}
											name="q"
											placeholder="Search product..."
										/>
										<button
											className="rounded-xl bg-[#0071BC] px-4 py-2 font-bold text-white"
											type="submit"
										>
											Search
										</button>
									</form>
								</div>
								<ProductReportView mrId={mrId} searchParams={searchParams} isAdminView={isAdminView} />
							</div>
						))}

					{activeTab === "party" &&
						canViewPartyWise &&
						(!partyFeature.enabled ? (
							<ServiceMaintenanceNotice
								message={partyFeature.message}
								title="Party Wise Report Temporarily Unavailable"
							/>
						) : (
							<div>
								<div className="mb-4 flex items-center justify-between"></div>
								<PartyReportView mrId={mrId} searchParams={searchParams} isAdminView={isAdminView} />
							</div>
						))}

					{/* FREE SCHEME REPORTS TAB */}
					{activeTab === "free-schemes" &&
						canViewFreeScheme &&
						(!claimFeature.enabled ? (
							<ServiceMaintenanceNotice
								message={claimFeature.message}
								title="Claim Quantity Report Temporarily Unavailable"
							/>
						) : (
							<FreeSchemeReportView mrId={mrId} searchParams={searchParams} />
						))}

					{/* OVERDUE TAB */}
					{activeTab === "overdue" &&
						(!overdueFeature.enabled ? (
							<ServiceMaintenanceNotice
								message={overdueFeature.message}
								title="Overdue Report Temporarily Unavailable"
							/>
						) : (
							<OverdueReportView mrId={mrId} searchParams={searchParams} />
						))}

					{/* EXPIRY REPORT TAB */}
					{activeTab === "expiry" && canViewExpiry && (
						<ExpiryReportView mrId={mrId} searchParams={searchParams} />
					)}

					{/* STOCK REPORTS TAB (Stock MVT) */}
					{activeTab === "stock" &&
						canViewStock &&
						(!stockFeature.enabled ? (
							<ServiceMaintenanceNotice
								message={stockFeature.message}
								title="Stock Report Temporarily Unavailable"
							/>
						) : (
							<StockReportView mrId={mrId} searchParams={searchParams} isAdminView={isAdminView} />
						))}

					{/* STOCK & SALES TAB */}
					{activeTab === "stock-and-sales" &&
						canViewStockAndSales &&
						(!stockFeature.enabled ? (
							<ServiceMaintenanceNotice
								message={stockFeature.message}
								title="Stock & Sales Report Temporarily Unavailable"
							/>
						) : (
							<StockAndSalesReportView
								mrId={mrId}
								searchParams={searchParams}
							/>
						))}
				</Suspense>
			</div>
		</div>
	);
}

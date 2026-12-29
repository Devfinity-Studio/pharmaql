export interface DivisionAssignmentLike {
	division?: string | null;
	manufacturer?: string | null;
	company?: string | null;
	companyCode?: string | null;
}

/**
 * Checks whether a row's division (or fallback company/make) matches either the
 * explicitly selected division or, when "All" is selected, one of the MR's
 * assigned divisions. Prevents unassigned divisions of the same company from
 * leaking into "All Divisions" views.
 */
export function matchesAssignedDivision(
	rowDivision: string | null | undefined,
	rowFallbackMakeOrComp: string | null | undefined,
	selectedDivision: string,
	assignments: DivisionAssignmentLike[],
): boolean {
	const rowDiv = (rowDivision || "").toString().trim().toUpperCase();
	const rowAlt = (rowFallbackMakeOrComp || "").toString().trim().toUpperCase();

	if (selectedDivision && selectedDivision !== "All") {
		const sel = selectedDivision.trim().toUpperCase();
		if (rowDiv) {
			return rowDiv === sel || rowDiv.includes(sel) || sel.includes(rowDiv);
		}
		if (rowAlt) {
			return rowAlt === sel || rowAlt.includes(sel) || sel.includes(rowAlt);
		}
		return false;
	}

	const allowed = assignments
		.map((a) => (a.division || a.manufacturer || a.company || "").toString().trim().toUpperCase())
		.filter(Boolean);

	if (allowed.length === 0) return false;

	if (rowDiv) {
		return allowed.some((d) => rowDiv === d || rowDiv.includes(d) || d.includes(rowDiv));
	}
	if (rowAlt) {
		return allowed.some((d) => rowAlt === d || rowAlt.includes(d) || d.includes(rowAlt));
	}
	return false;
}

import { describe, expect, it } from "vitest";
import { matchesAssignedDivision } from "../division-filter";

describe("matchesAssignedDivision", () => {
	const assignments = [
		{ division: "CARDIAC", manufacturer: "ASMEE", company: "ASMEE" },
		{ division: "DIABETIC", manufacturer: "ASMEE", company: "ASMEE" },
	];

	it("when All is selected, permits assigned divisions and blocks unassigned divisions of the same company", () => {
		expect(matchesAssignedDivision("CARDIAC", "ASMEE", "All", assignments)).toBe(true);
		expect(matchesAssignedDivision("DIABETIC", "ASMEE", "All", assignments)).toBe(true);
		expect(matchesAssignedDivision("DERMA", "ASMEE", "All", assignments)).toBe(false);
		expect(matchesAssignedDivision("GYNEC", "ASMEE", "All", assignments)).toBe(false);
	});

	it("when a specific division is selected, matches only that division", () => {
		expect(matchesAssignedDivision("CARDIAC", "ASMEE", "CARDIAC", assignments)).toBe(true);
		expect(matchesAssignedDivision("DIABETIC", "ASMEE", "CARDIAC", assignments)).toBe(false);
		expect(matchesAssignedDivision("DERMA", "ASMEE", "CARDIAC", assignments)).toBe(false);
	});

	it("returns false when assignments are empty and All is selected", () => {
		expect(matchesAssignedDivision("CARDIAC", "ASMEE", "All", [])).toBe(false);
	});
});

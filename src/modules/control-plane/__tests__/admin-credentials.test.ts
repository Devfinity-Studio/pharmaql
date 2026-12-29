import { describe, it, expect, vi, beforeEach } from "vitest";
import type { TenantRecord } from "@/lib/control-plane-db";

let mockTenantsStore: TenantRecord[] = [];

vi.mock("next/headers", () => ({
	headers: vi.fn(async () => new Map()),
	cookies: vi.fn(async () => ({
		set: vi.fn(),
		get: vi.fn(),
		delete: vi.fn(),
	})),
}));

vi.mock("next/cache", () => ({
	revalidatePath: vi.fn(),
}));

vi.mock("@/lib/control-plane-db", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/control-plane-db")>();
	return {
		...actual,
		getControlPlaneSql: vi.fn(() => null),
	};
});

vi.mock("@/lib/local-tenants-store", () => ({
	getLocalTenants: vi.fn(async () => [...mockTenantsStore]),
	getLocalTenantById: vi.fn(async (id: string) => mockTenantsStore.find((t) => t.id === id) || null),
	getLocalTenantBySlug: vi.fn(async (slug: string) => mockTenantsStore.find((t) => t.slug === slug) || null),
	saveLocalTenant: vi.fn(async (tenant: TenantRecord) => {
		const idx = mockTenantsStore.findIndex((t) => t.id === tenant.id);
		if (idx >= 0) {
			mockTenantsStore[idx] = tenant;
		} else {
			mockTenantsStore.push(tenant);
		}
		return tenant;
	}),
	deleteLocalTenant: vi.fn(async () => true),
}));

vi.mock("@/lib/audit-logger", () => ({
	recordAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/lib/presence-store", () => ({
	unrevokeUser: vi.fn(async () => {}),
	checkIsSessionRevoked: vi.fn(async () => false),
}));

import { saveTenantAction, getTenantAction } from "../tenantActions";
import { loginAdminOrDev } from "@/server/actions/authActions";

describe("Admin email and password saving and login (isolated)", () => {
	beforeEach(() => {
		mockTenantsStore = [
			{
				id: "test-tenant-1",
				slug: "test-pharma",
				custom_domain: "testpharma.local",
				is_active: true,
				display_name: "Test Pharma Pvt. Ltd.",
				db_type: "api_server",
				api_server_url: "https://api.testpharma.local",
				loc_no: 11,
				comp_no: 11,
				admin_email: "admin@testpharma.local",
			},
		];
	});

	it("saves admin credentials, preserves password on partial update, and allows admin to login", async () => {
		const res = await getTenantAction("test-pharma");
		expect(res.success).toBe(true);

		const saveRes = await saveTenantAction({
			id: res.tenant.id,
			slug: res.tenant.slug,
			display_name: res.tenant.display_name,
			custom_domain: res.tenant.custom_domain,
			admin_email: "admin@testpharma.local",
			admin_password: "AdminPassword123!",
		});

		expect(saveRes.success).toBe(true);

		const updated = await getTenantAction("test-pharma");
		expect(updated.tenant.admin_email).toBe("admin@testpharma.local");
		expect(updated.tenant.admin_password).toBe("AdminPassword123!");

		const loginRes = await loginAdminOrDev("admin@testpharma.local", "AdminPassword123!");
		expect(loginRes.success).toBe(true);
		expect(loginRes.user?.role).toBe("ADMIN");

		// Test updating WITHOUT supplying password (password should be preserved):
		const partialSave = await saveTenantAction({
			id: res.tenant.id,
			slug: res.tenant.slug,
			display_name: "Test Pharma Updated",
			custom_domain: res.tenant.custom_domain,
			admin_email: "admin@testpharma.local",
		});
		expect(partialSave.success).toBe(true);

		const afterPartial = await getTenantAction("test-pharma");
		expect(afterPartial.tenant.admin_password).toBe("AdminPassword123!");

		const loginAfterPartial = await loginAdminOrDev("admin@testpharma.local", "AdminPassword123!");
		expect(loginAfterPartial.success).toBe(true);
	});
});

import { DashboardSkeleton } from "@/components/dashboard-skeleton";

export default function AdminCompaniesLoading() {
	return (
		<div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
			<DashboardSkeleton />
		</div>
	);
}

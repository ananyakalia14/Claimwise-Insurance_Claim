import { DashboardView } from "@/components/dashboard-view";
import { PortalShell } from "@/components/portal-shell";

export default function DashboardPage() {
  return (
    <PortalShell title="Dashboard">
      <DashboardView />
    </PortalShell>
  );
}

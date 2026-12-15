import { PoliciesView } from "@/components/policies-view";
import { PortalShell } from "@/components/portal-shell";

export default function PoliciesPage() {
  return (
    <PortalShell title="Policies">
      <PoliciesView />
    </PortalShell>
  );
}

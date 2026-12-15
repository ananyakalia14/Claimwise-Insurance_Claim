import { ClaimsManagement } from "@/components/claims-management";
import { PortalShell } from "@/components/portal-shell";

export default function ClaimsPage() {
  return (
    <PortalShell title="Claims Management">
      <ClaimsManagement />
    </PortalShell>
  );
}

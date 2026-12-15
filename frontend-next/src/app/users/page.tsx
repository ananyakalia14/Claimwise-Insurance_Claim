import { PortalShell } from "@/components/portal-shell";
import { UsersManagement } from "@/components/users-management";

export default function UsersPage() {
  return (
    <PortalShell title="User & Role Management">
      <UsersManagement />
    </PortalShell>
  );
}

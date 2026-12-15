import { CommunicationsInbox } from "@/components/communications-inbox";
import { PortalShell } from "@/components/portal-shell";

export default function CommunicationsPage() {
  return (
    <PortalShell title="Communications">
      <CommunicationsInbox />
    </PortalShell>
  );
}

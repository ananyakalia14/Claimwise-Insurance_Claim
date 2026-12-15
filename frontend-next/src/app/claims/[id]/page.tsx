import { ClaimDetailView } from "@/components/claim-detail-view";
import { PortalShell } from "@/components/portal-shell";

export default async function ClaimDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return (
    <PortalShell title="Claim Details">
      <ClaimDetailView claimId={id} />
    </PortalShell>
  );
}

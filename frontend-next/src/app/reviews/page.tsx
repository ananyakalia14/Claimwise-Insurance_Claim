import { PortalShell } from "@/components/portal-shell";
import { ReviewsWorkspace } from "@/components/reviews-workspace";

export default function ReviewsPage() {
  return (
    <PortalShell title="Reviews">
      <ReviewsWorkspace />
    </PortalShell>
  );
}

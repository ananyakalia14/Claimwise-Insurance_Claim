import { BillAssessment } from "@/components/bill-assessment";
import { PortalShell } from "@/components/portal-shell";

export default function HospitalBillAssessmentPage() {
  return (
    <PortalShell title="Hospital Bill Assessment">
      <BillAssessment />
    </PortalShell>
  );
}

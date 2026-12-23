import { redirect } from "next/navigation";
import { currentMerchantReviewer } from "@/lib/storefront";
import { PortalShell } from "@/components/portal-shell";
import { StoreMerchant } from "@/components/store-merchant";
export const dynamic = "force-dynamic";
export default async function MerchantPage() {
  if (!(await currentMerchantReviewer())) redirect("/login?next=%2Fmerchant");
  return <PortalShell title="Purchase Review"><StoreMerchant /></PortalShell>;
}

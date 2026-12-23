import { NextResponse } from "next/server";
import { currentMerchantReviewer, sendPurchaseEmail, supabase } from "@/lib/storefront";
export const runtime = "nodejs";

export async function GET() {
  const admin = await currentMerchantReviewer();
  if (!admin) return NextResponse.json({ error: "Merchant or admin sign-in required" }, { status: 401 });
  try {
    const payments = await supabase("payment_attempts?status=in.(PENDING,MANUAL_REVIEW,OBSERVED_PENDING_RECONCILIATION,RECONCILED)&select=*&order=created_at.desc") as Array<Record<string, unknown>>;
    const reviews = await Promise.all(payments.map(async payment => {
      const apps = await supabase(`policy_applications?id=eq.${encodeURIComponent(String(payment.application_id))}&select=*,storefront_customers(*)`) as Array<Record<string, unknown>>;
      return { ...payment, application: apps[0] };
    }));
    return NextResponse.json({ reviews });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load review queue" }, { status: 503 }); }
}

export async function POST(request: Request) {
  const admin = await currentMerchantReviewer();
  if (!admin) return NextResponse.json({ error: "Merchant or admin sign-in required" }, { status: 401 });
  try {
    const { orderId, action = "verify", reason } = await request.json();
    if (!orderId) return NextResponse.json({ error: "Order ID is required" }, { status: 400 });
    if (action === "reject") {
      const rejectionReason = String(reason || "").trim();
      if (rejectionReason.length < 3 || rejectionReason.length > 500) return NextResponse.json({ error: "Enter a rejection reason between 3 and 500 characters." }, { status: 400 });
      const rejected = await supabase("rpc/reject_storefront_payment", { method: "POST", body: JSON.stringify({ p_order_id: orderId, p_reviewer: admin.id, p_reason: rejectionReason }) }) as Record<string, unknown>;
      return NextResponse.json({ status: "REJECTED", ...rejected });
    }
    if (action !== "verify") return NextResponse.json({ error: "Unsupported review action" }, { status: 400 });
    const rows = await supabase("rpc/verify_storefront_payment", { method: "POST", body: JSON.stringify({ p_order_id: orderId, p_reviewer: admin.id }) }) as Record<string, unknown>;
    const customer = rows.customer as Record<string, unknown>;
    const policy = rows.policy as Record<string, unknown>;
    const application = rows.application as Record<string, unknown>;
    const email = await sendPurchaseEmail(admin.token, { email: String(customer.email), name: String(customer.full_name), product: String(policy.product_name), policyNumber: String(policy.policy_number), amount: Number(policy.premium_amount) });
    return NextResponse.json({ status: "MANUALLY_VERIFIED", policy, application, email });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not verify payment" }, { status: 409 }); }
}

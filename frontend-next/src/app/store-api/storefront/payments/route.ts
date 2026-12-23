import { NextResponse } from "next/server";
import { supabase } from "@/lib/storefront";
import { randomUUID } from "node:crypto";

export const runtime = "nodejs";
export async function POST(request: Request) {
  let createdOrderId: string | null = null;
  let createdApplicationId: string | null = null;
  try {
    const { applicationId } = await request.json();
    if (!applicationId) return NextResponse.json({ error: "Application is required" }, { status: 400 });
    const rows = await supabase(`policy_applications?id=eq.${encodeURIComponent(applicationId)}&select=*`) as Array<Record<string, unknown>>;
    const application = rows[0];
    if (!application) return NextResponse.json({ error: "Application not found" }, { status: 404 });
    const gatewayConfigured = ["YOUPI_API_URL", "YOUPI_PORTAL_URL", "YOUPI_MERCHANT_ID", "YOUPI_MERCHANT_KEY", "YOUPI_WEBHOOK_SECRET"].every(key => Boolean(process.env[key]));
    const vpa = process.env.CLAIMWISE_UPI_VPA?.trim() || "";
    const validVpa = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/.test(vpa);
    const manualUpiEnabled = process.env.CLAIMWISE_PAYMENT_MODE === "MANUAL_UPI" && validVpa;
    if (!gatewayConfigured && !manualUpiEnabled) return NextResponse.json({ error: "Configure YouPI or a valid CLAIMWISE_UPI_VPA before accepting payment." }, { status: 503 });
    const orderId = `CW-${randomUUID()}`;
    createdOrderId = orderId;
    createdApplicationId = String(applicationId);
    const amountPaise = Math.round(Number(application.premium_amount) * 100);
    const returnUrl = new URL("/payment-result", process.env.CLAIMWISE_STOREFRONT_URL || request.url);
    returnUrl.searchParams.set("orderId", orderId);
    await supabase("payment_attempts", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ order_id: orderId, application_id: applicationId, amount_paise: amountPaise }) });
    await supabase(`policy_applications?id=eq.${encodeURIComponent(applicationId)}`, { method: "PATCH", body: JSON.stringify({ status: "PAYMENT_PENDING", updated_at: new Date().toISOString() }) });
    if (manualUpiEnabled) {
      const upi = new URL("upi://pay");
      upi.searchParams.set("pa", vpa);
      upi.searchParams.set("pn", "ClaimWise");
      upi.searchParams.set("am", (amountPaise / 100).toFixed(2));
      upi.searchParams.set("cu", "INR");
      upi.searchParams.set("tn", `ClaimWise ${orderId}`);
      await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(orderId)}`, { method: "PATCH", body: JSON.stringify({ status: "PENDING", updated_at: new Date().toISOString() }) });
      return NextResponse.json({ orderId, upiUri: upi.href, vpa, amountInr: (amountPaise / 100).toFixed(2), mode: "MANUAL_UPI" });
    }
    const response = await fetch(`${process.env.YOUPI_API_URL!.replace(/\/$/, "")}/api/v1/payments`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Merchant-Id": process.env.YOUPI_MERCHANT_ID!, "X-Merchant-Key": process.env.YOUPI_MERCHANT_KEY!, "Idempotency-Key": orderId },
      body: JSON.stringify({ orderId, amount: (amountPaise / 100).toFixed(2), currency: "INR", method: "MANUAL_UPI", returnUrl: returnUrl.href, metadata: { source: "claimwise-storefront", applicationId } }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error("Payment gateway declined the checkout");
    const gateway = await response.json() as { paymentId?: string; checkoutUrl?: string };
    const checkoutUrl = new URL(gateway.checkoutUrl || "");
    if (!["http:", "https:"].includes(checkoutUrl.protocol) || checkoutUrl.origin !== new URL(process.env.YOUPI_PORTAL_URL!).origin) throw new Error("Payment gateway returned an unexpected checkout URL");
    await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(orderId)}`, { method: "PATCH", body: JSON.stringify({ status: "PENDING", gateway_payment_id: gateway.paymentId || null, updated_at: new Date().toISOString() }) });
    return NextResponse.json({ orderId, checkoutUrl: checkoutUrl.href });
  } catch (error) {
    if (createdOrderId) {
      try { await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(createdOrderId)}`, { method: "PATCH", body: JSON.stringify({ status: "GATEWAY_REJECTED", updated_at: new Date().toISOString() }) }); } catch { /* retain original checkout error */ }
      if (createdApplicationId) try { await supabase(`policy_applications?id=eq.${encodeURIComponent(createdApplicationId)}`, { method: "PATCH", body: JSON.stringify({ status: "PAYMENT_FAILED", updated_at: new Date().toISOString() }) }); } catch { /* retain original checkout error */ }
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create checkout" }, { status: 503 });
  }
}

export async function GET(request: Request) {
  try {
    const orderId = new URL(request.url).searchParams.get("orderId");
    if (!orderId) return NextResponse.json({ error: "Order ID is required" }, { status: 400 });
    const rows = await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(orderId)}&select=*,policy_applications(product_title,coverage_tier,status)`) as Array<Record<string, unknown>>;
    if (!rows[0]) return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    const payment = rows[0];
    return NextResponse.json({ ...payment, amountInr: (Number(payment.amount_paise) / 100).toFixed(2) });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not read payment" }, { status: 503 }); }
}

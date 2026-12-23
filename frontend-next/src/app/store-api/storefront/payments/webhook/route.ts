import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { supabase } from "@/lib/storefront";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = process.env.YOUPI_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook secret is not configured" }, { status: 503 });
  const raw = Buffer.from(await request.arrayBuffer());
  const signature = request.headers.get("x-gateway-signature") || "";
  if (!/^sha256=[a-f0-9]{64}$/i.test(signature)) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  const expected = createHmac("sha256", secret).update(raw).digest();
  const actual = Buffer.from(signature.slice(7), "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  try {
    const event = JSON.parse(raw.toString("utf8")) as { orderId?: string; paymentId?: string; event?: string; amountPaise?: number; currency?: string; method?: string; settlementState?: string };
    const timestamp = request.headers.get("x-gateway-timestamp");
    if (timestamp) { const stamp = Number(timestamp); if (!Number.isFinite(stamp) || Math.abs(Date.now() - stamp) > 2 * 60 * 60 * 1000) return NextResponse.json({ error: "Stale webhook" }, { status: 401 }); }
    const deliveryId = request.headers.get("x-gateway-delivery-id");
    if (!deliveryId || deliveryId.length > 200) return NextResponse.json({ error: "Missing delivery ID" }, { status: 400 });
    if (!event.orderId || !event.event) return NextResponse.json({ error: "Invalid event" }, { status: 400 });
    const rows = await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(event.orderId)}&select=amount_paise,currency,application_id,gateway_payment_id`) as Array<Record<string, unknown>>;
    const payment = rows[0];
    if (!payment || (payment.gateway_payment_id && payment.gateway_payment_id !== event.paymentId)) return NextResponse.json({ error: "Payment does not match" }, { status: 409 });
    const prior = await supabase(`storefront_webhook_deliveries?delivery_id=eq.${encodeURIComponent(deliveryId)}&select=delivery_id`) as Array<Record<string, unknown>>;
    if (prior.length) return NextResponse.json({ received: true, duplicate: true });
    if (event.amountPaise != null && Number(payment.amount_paise) !== Number(event.amountPaise)) return NextResponse.json({ error: "Amount mismatch" }, { status: 409 });
    let status: string;
    if (event.event === "RECONCILED" && ["UPI", "MANUAL_UPI"].includes(event.method || "") && event.settlementState === "RECONCILED" && Number(event.amountPaise) === Number(payment.amount_paise) && event.currency === payment.currency) status = "RECONCILED";
    else if (event.event === "OBSERVED_SUCCESS") status = "OBSERVED_PENDING_RECONCILIATION";
    else if (event.event === "MANUAL_REVIEW") status = "MANUAL_REVIEW";
    else if (["FAILED", "EXPIRED", "CANCELLED"].includes(event.event)) status = event.event;
    else return NextResponse.json({ error: "Unsupported event" }, { status: 400 });
    await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(event.orderId)}`, { method: "PATCH", body: JSON.stringify({ status, updated_at: new Date().toISOString() }) });
    const appStatus = status === "RECONCILED" || status === "MANUAL_REVIEW" || status === "OBSERVED_PENDING_RECONCILIATION" ? "MANUAL_REVIEW" : status === "FAILED" || status === "EXPIRED" ? "PAYMENT_FAILED" : status === "CANCELLED" ? "CANCELLED" : null;
    if (appStatus) await supabase(`policy_applications?id=eq.${encodeURIComponent(String(payment.application_id))}`, { method: "PATCH", body: JSON.stringify({ status: appStatus, updated_at: new Date().toISOString() }) });
    await supabase("storefront_webhook_deliveries", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ delivery_id: deliveryId, order_id: event.orderId, event: event.event }) });
    return NextResponse.json({ received: true });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Webhook failed" }, { status: 400 }); }
}

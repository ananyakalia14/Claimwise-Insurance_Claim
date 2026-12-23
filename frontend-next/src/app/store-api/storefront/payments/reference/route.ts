import { NextResponse } from "next/server";
import { supabase } from "@/lib/storefront";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { orderId, reference } = await request.json();
    const clean = String(reference || "").trim().slice(0, 100);
    if (!orderId || clean.length < 6) return NextResponse.json({ error: "Enter a valid payment reference" }, { status: 400 });
    const rows = await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(orderId)}&select=status,application_id`) as Array<{ status: string; application_id: string }>;
    if (!rows[0] || !["PENDING", "MANUAL_REVIEW", "OBSERVED_PENDING_RECONCILIATION"].includes(rows[0].status)) return NextResponse.json({ error: "Payment is not available for review" }, { status: 409 });
    await supabase(`payment_attempts?order_id=eq.${encodeURIComponent(orderId)}`, { method: "PATCH", body: JSON.stringify({ status: "MANUAL_REVIEW", submitted_reference: clean, updated_at: new Date().toISOString() }) });
    await supabase(`policy_applications?id=eq.${encodeURIComponent(rows[0].application_id)}`, { method: "PATCH", body: JSON.stringify({ status: "MANUAL_REVIEW", updated_at: new Date().toISOString() }) });
    return NextResponse.json({ status: "MANUAL_REVIEW" });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not submit reference" }, { status: 503 }); }
}

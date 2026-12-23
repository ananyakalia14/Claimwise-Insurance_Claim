import { NextResponse } from "next/server";
import { productChoice, supabase } from "@/lib/storefront";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const body = await request.json();
    let choice;
    try { choice = productChoice(String(body.productId || ""), String(body.coverageTier || "")); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid policy choice" }, { status: 400 }); }
    const customer = body.customer || {};
    const fullName = String(customer.fullName || "").trim();
    const email = String(customer.email || "").trim().toLowerCase();
    const mobileNumber = String(customer.mobileNumber || "").replace(/\D/g, "").slice(-10);
    const dateOfBirth = String(customer.dateOfBirth || "");
    if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[6-9]\d{9}$/.test(mobileNumber) || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      return NextResponse.json({ error: "Enter a valid name, email, Indian mobile number, and date of birth." }, { status: 400 });
    }
    const savedCustomer = await supabase("storefront_customers?on_conflict=email", {
      method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ full_name: fullName, email, mobile_number: mobileNumber, date_of_birth: dateOfBirth, city: String(customer.city || "").slice(0, 80) || null, updated_at: new Date().toISOString() }),
    }) as Array<{ id: string }>;
    const row = await supabase("policy_applications", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ customer_id: savedCustomer[0].id, product_id: choice.productId, product_title: choice.productTitle, coverage_tier: choice.coverageTier, sum_insured: choice.sumInsured, premium_amount: choice.premium, nominee_name: String(body.nomineeName || "").trim().slice(0, 100) || null }),
    }) as Array<{ id: string }>;
    return NextResponse.json({ applicationId: row[0].id, premiumInr: choice.premium, productTitle: choice.productTitle }, { status: 201 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save application" }, { status: 503 }); }
}

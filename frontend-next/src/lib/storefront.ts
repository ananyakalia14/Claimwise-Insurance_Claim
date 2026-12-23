import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const PRODUCTS = {
  health: { title: "ClaimWise Health Guard", tiers: { standard: [500000, 640], plus: [1000000, 1080], family: [2500000, 1890] } },
  life: { title: "ClaimWise Term Life Shield", tiers: { essential: [5000000, 490], preferred: [10000000, 790], max: [50000000, 2490] } },
  motor: { title: "ClaimWise Motor Comprehensive", tiers: { two_wheeler: [85000, 2450], private_car: [650000, 6800], zero_dep: [650000, 8450] } },
} as const;

type ProductId = keyof typeof PRODUCTS;
type TierKey = keyof (typeof PRODUCTS)[ProductId]["tiers"];
export function productChoice(productId: string, tier: string) {
  if (!(productId in PRODUCTS)) throw new Error("Unknown policy product");
  const product = PRODUCTS[productId as ProductId];
  if (!(tier in product.tiers)) throw new Error("Invalid coverage tier");
  const [sumInsured, premium] = (product.tiers as Record<string, readonly [number, number]>)[tier as TierKey];
  return { productId, productTitle: product.title, coverageTier: tier, sumInsured, premium };
}

function supabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Server Supabase credentials are not configured");
  return { url, key };
}

export async function supabase(path: string, init: RequestInit = {}) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) },
    cache: "no-store",
  });
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error(typeof data === "object" && data && "message" in data ? String((data as { message: unknown }).message) : "Supabase request failed");
  return data;
}

export async function currentMerchantReviewer() {
  const token = (await cookies()).get("claimwise_token")?.value;
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const body = `${parts[0]}.${parts[1]}`;
  const expected = createHmac("sha256", secret).update(body).digest();
  let signature: Buffer;
  try { signature = Buffer.from(parts[2].replace(/-/g, "+").replace(/_/g, "/"), "base64"); } catch { return null; }
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { sub?: string; email?: string; role?: string; exp?: number };
    if (!payload.sub || !payload.email || !["admin", "merchant"].includes(payload.role || "") || !payload.exp || payload.exp <= Date.now() / 1000) return null;
    return { id: payload.sub, email: payload.email, token };
  } catch { return null; }
}

export async function sendPurchaseEmail(token: string, purchase: { email: string; name: string; product: string; policyNumber: string; amount: number }) {
  const base = process.env.CLAIMWISE_API_BASE?.replace(/\/$/, "");
  if (!base) return { status: "skipped", reason: "CLAIMWISE_API_BASE is not configured" };
  const response = await fetch(`${base}/api/communications/send`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ recipient_email: purchase.email, customer_name: purchase.name, subject: "Your ClaimWise policy purchase is confirmed", category: "Policy Purchase", body: `Hello ${purchase.name},\n\nYour payment has been verified and your ClaimWise policy purchase is confirmed.\n\nPolicy: ${purchase.product}\nPolicy number: ${purchase.policyNumber}\nPremium paid: ₹${purchase.amount.toFixed(2)} INR\n\nThank you for choosing ClaimWise.` }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { status: "failed", reason: (data as { message?: string }).message || "Gmail SMTP delivery failed" };
  return { status: "sent" };
}


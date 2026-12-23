"use client";
import { useEffect, useState } from "react";

type Review = {
  order_id: string;
  amount_paise: number;
  status: string;
  submitted_reference: string | null;
  application?: {
    id: string;
    product_title: string;
    coverage_tier: string;
    premium_amount: number;
    storefront_customers?: { full_name: string; email: string; mobile_number: string };
  };
};

export function StoreMerchant() {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [message, setMessage] = useState("Loading verification queue...");
  const [busy, setBusy] = useState("");

  async function load() {
    const response = await fetch("/store-api/storefront/merchant", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load queue");
    setReviews(data.reviews);
    setMessage(data.reviews.length ? `${data.reviews.length} payments need review.` : "No payments are waiting for review.");
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void load().catch(error => setMessage(error.message)); }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function review(orderId: string, action: "verify" | "reject", reason?: string) {
    setBusy(orderId);
    try {
      const response = await fetch("/store-api/storefront/merchant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, action, reason }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update payment");
      if (action === "verify") {
        setMessage(`Policy ${data.policy.policy_number} saved to ClaimWise. Confirmation email: ${data.email.status}${data.email.reason ? ` (${data.email.reason})` : ""}.`);
      } else {
        setMessage(`Payment ${orderId} rejected. Reason recorded in Supabase.`);
      }
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update payment");
    } finally {
      setBusy("");
    }
  }

  function reject(orderId: string) {
    if (!window.confirm(`Reject payment ${orderId}?`)) return;
    const reason = window.prompt("Reason for rejection (required):")?.trim();
    if (!reason) return;
    if (reason.length < 3) { setMessage("Enter a rejection reason with at least 3 characters."); return; }
    void review(orderId, "reject", reason);
  }

  return <main className="cw-page store-merchant-page">
    <div className="cw-header"><div><h1>Payment verification</h1><p>Review references, confirm receipt, or reject a payment with a recorded reason.</p></div><span className="cw-live-badge">Admin review</span></div>
    <div className="cw-card"><p className="cw-subtitle" aria-live="polite">{message}</p>
      {reviews.map(payment => {
        const customer = payment.application?.storefront_customers;
        return <article className="store-review-card" key={payment.order_id}>
          <div>
            <span className="store-eyebrow">{payment.status.replaceAll("_", " ")}</span>
            <h2>{payment.application?.product_title || "Policy application"}</h2>
            <p>{customer?.full_name} | {customer?.email} | {customer?.mobile_number}</p>
            <p>Tier: {payment.application?.coverage_tier} | Premium: INR {Number(payment.amount_paise / 100).toLocaleString("en-IN")}</p>
            <p>Payment reference: <strong>{payment.submitted_reference || "No UTR submitted"}</strong></p>
            <small>Order {payment.order_id}</small>
          </div>
          <div className="store-review-actions">
            <button className="cw-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Confirm payment for ${payment.order_id}? Check your merchant account first.`)) void review(payment.order_id, "verify"); }}>{busy === payment.order_id ? "Verifying..." : "Confirm payment received"}</button>
            <button className="cw-btn-secondary store-reject-button" disabled={Boolean(busy)} onClick={() => reject(payment.order_id)}>{busy === payment.order_id ? "Updating..." : "Reject payment"}</button>
          </div>
        </article>;
      })}
    </div>
  </main>;
}

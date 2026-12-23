"use client";

import Link from "next/link";
import { WordmarkFooter } from "@/components/ui/wordmark-footer";
import { InsuranceAgencyHero } from "@/components/ui/insurance-agency-hero";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

const products = [
  { id: "health", category: "Health", icon: "✚", title: "ClaimWise Health Guard", summary: "Hospitalization cover with cashless care, day-care procedures, and preventive health benefits.", coverage: "₹5L–₹25L", term: "Annual cover", tiers: [{ id: "standard", label: "Standard", cover: "₹5,00,000", price: 640 }, { id: "plus", label: "Plus", cover: "₹10,00,000", price: 1080 }, { id: "family", label: "Family Floater", cover: "₹25,00,000", price: 1890 }] },
  { id: "life", category: "Life", icon: "✳", title: "ClaimWise Term Life Shield", summary: "Flexible term protection with level premiums and optional rider choices.", coverage: "₹50L–₹5Cr", term: "10–40 years", tiers: [{ id: "essential", label: "Essential", cover: "₹50,00,000", price: 490 }, { id: "preferred", label: "Preferred", cover: "₹1,00,00,000", price: 790 }, { id: "max", label: "Max Shield", cover: "₹5,00,00,000", price: 2490 }] },
  { id: "motor", category: "Motor", icon: "⌁", title: "ClaimWise Motor Comprehensive", summary: "Own-damage and third-party cover with network garage repair support.", coverage: "IDV based", term: "Annual cover", tiers: [{ id: "two_wheeler", label: "Two-Wheeler", cover: "₹85,000 IDV", price: 2450 }, { id: "private_car", label: "Private Car", cover: "₹6,50,000 IDV", price: 6800 }, { id: "zero_dep", label: "Zero-Dep + RSA", cover: "₹6,50,000 IDV", price: 8450 }] },
];
type Product = (typeof products)[number];
type ManualCheckout = { orderId: string; upiUri: string; vpa: string; amountInr: string };

export function Storefront() {
  const [filter, setFilter] = useState("All");
  const [selected, setSelected] = useState<Product | null>(null);
  const [tier, setTier] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [manualCheckout, setManualCheckout] = useState<ManualCheckout | null>(null);
  const [qrImage, setQrImage] = useState("");
  const visible = products.filter(p => filter === "All" || p.category === filter);

  useEffect(() => {
    if (!manualCheckout) return;
    let active = true;
    void QRCode.toDataURL(manualCheckout.upiUri, { width: 240, margin: 1, errorCorrectionLevel: "M" })
      .then(dataUrl => { if (active) setQrImage(dataUrl); })
      .catch(() => { if (active) setMessage("Could not create the UPI QR code. Use the Open UPI app link below."); });
    return () => { active = false; };
  }, [manualCheckout]);

  async function purchase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return;
    setBusy(true); setMessage("Saving your application…");
    const form = new FormData(event.currentTarget);
    const customer = { fullName: form.get("fullName"), email: form.get("email"), mobileNumber: form.get("mobileNumber"), dateOfBirth: form.get("dateOfBirth"), city: form.get("city") };
    try {
      const appResponse = await fetch("/store-api/storefront/applications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ productId: selected.id, coverageTier: tier, nomineeName: form.get("nomineeName"), customer }) });
      const application = await appResponse.json();
      if (!appResponse.ok) throw new Error(application.error || "Could not save application");
      setMessage("Opening secure checkout…");
      const paymentResponse = await fetch("/store-api/storefront/payments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId: application.applicationId }) });
      const payment = await paymentResponse.json();
      if (!paymentResponse.ok) throw new Error(payment.error || "Could not start checkout");
      if (payment.mode === "MANUAL_UPI") {
        setManualCheckout({ orderId: payment.orderId, upiUri: payment.upiUri, vpa: payment.vpa, amountInr: payment.amountInr });
        setMessage("Scan the QR or open the UPI app. The ClaimWise team will verify payment manually.");
        setBusy(false);
        return;
      }
      window.location.assign(payment.checkoutUrl);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Purchase could not be started"); setBusy(false); }
  }

  return <main className="store-page">
    <header className="store-nav"><Link className="store-brand" href="/" aria-label="ClaimWise home"><img className="store-mark" src="/logoclaimwise.png" alt="ClaimWise" /></Link><nav><a href="#products">Products</a><a href="#how">How it works</a><Link href="/login">Team portal ↗</Link></nav></header>
    <InsuranceAgencyHero
      brandName="ClaimWise"
      logoSrc="/logoclaimwise.png"
      showInnerHeader={false}
      headlinePrefix="We cover your"
      subheadline="One life, every policy. Explore clear, flexible cover for your health, family, and the journeys ahead."
      onQuoteClick={(categoryId) => {
        const match = products.find((p) => p.category.toLowerCase() === categoryId?.toLowerCase());
        if (match) {
          setSelected(match);
          setTier(match.tiers[0].id);
          setMessage("");
        } else {
          document.getElementById("products")?.scrollIntoView({ behavior: "smooth" });
        }
      }}
    />
    <section id="products" className="store-products"><div className="store-section-head"><div><span className="store-eyebrow">FIND YOUR COVER</span><h2>Protection for real life.</h2><p>Compare options and choose the cover that fits you.</p></div><div className="store-filters">{["All", "Health", "Life", "Motor"].map(item => <button className={filter === item ? "is-active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div></div><div className="store-grid">{visible.map((product, index) => <article className="store-product" key={product.id}><div className="store-product-top"><span className="store-product-icon">{product.icon}</span><span className="store-index">0{index + 1} / 03</span></div><span className="store-category">{product.category} protection</span><h3>{product.title}</h3><p>{product.summary}</p><div className="store-product-meta"><span>Coverage<strong>{product.coverage}</strong></span><span>Policy term<strong>{product.term}</strong></span></div><button className="store-text-button" onClick={() => { setSelected(product); setTier(product.tiers[0].id); setMessage(""); }}>{"Explore this policy"}<span>↗</span></button></article>)}</div></section>
    <section id="how" className="store-how"><div><span className="store-eyebrow">A CLEARER WAY FORWARD</span><h2>From exploring<br/>to protected.</h2></div><div className="store-steps">{[["01", "Choose your cover", "Compare cover and premium options for each policy."], ["02", "Share your details", "Complete a short application so we can prepare your purchase."], ["03", "We verify and confirm", "After payment, a ClaimWise operator verifies the purchase and sends confirmation."]].map(([num, title, body]) => <article key={num}><span>{num}</span><div><h3>{title}</h3><p>{body}</p></div></article>)}</div></section>
    <WordmarkFooter
      name="ClaimWise"
      logoSrc="/logoclaimwise.png"
      legalName="ClaimWise Insurance"
      year={2026}
      description="Cover for what matters. Explore clear, flexible policies and manage verified purchases and claims in one connected portal."
      status="All systems normal"
      email="support@claimwise.in"
      style={{
        ["--background" as string]: "#f7f7f5",
        ["--color-background" as string]: "#f7f7f5",
        ["--foreground" as string]: "#141714",
        ["--color-foreground" as string]: "#141714",
        ["--primary" as string]: "#141714",
        ["--color-primary" as string]: "#141714",
        ["--muted-foreground" as string]: "#5c635c",
        ["--color-muted-foreground" as string]: "#5c635c",
      }}
      className="border-t border-[#e3e5e0]"
      columns={[
        {
          title: "Products",
          links: [
            { label: "Health Cover", href: "#products" },
            { label: "Life Cover", href: "#products" },
            { label: "Motor Cover", href: "#products" },
          ],
        },
        {
          title: "Platform",
          links: [
            { label: "How it works", href: "#how" },
            { label: "Team portal", href: "/login" },
            { label: "Track payment", href: "/payment-result" },
          ],
        },
        {
          title: "Support",
          links: [
            { label: "Contact", href: "mailto:support@claimwise.in" },
            { label: "Privacy", href: "#" },
            { label: "Terms", href: "#" },
          ],
        },
      ]}
      credit={{ label: "Team sign in ↗", href: "/login" }}
    />

    {selected && <div className="store-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setSelected(null); }}><section className="store-modal" role="dialog" aria-modal="true" aria-labelledby="purchase-title"><button className="store-modal-close" aria-label="Close" onClick={() => setSelected(null)}>×</button><span className="store-eyebrow">{selected.category} · POLICY APPLICATION</span><h2 id="purchase-title">{selected.title}</h2><p>{selected.summary}</p>{manualCheckout ? <div className="store-upi-checkout"><h3>Pay by UPI</h3><p>Transfer exactly ₹{manualCheckout.amountInr} to <strong>{manualCheckout.vpa}</strong>. SMS or an observer will not approve this payment; a ClaimWise operator checks the merchant account.</p>{qrImage && <img className="store-upi-qr" src={qrImage} alt="UPI payment QR code"/>}<a className="store-primary" href={manualCheckout.upiUri}>Open UPI app <span>↗</span></a><p className="store-order-ref">Order {manualCheckout.orderId}</p><form onSubmit={async event => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); const response = await fetch("/store-api/storefront/payments/reference", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: manualCheckout.orderId, reference: data.get("reference") }) }); const body = await response.json(); setMessage(response.ok ? "Payment reference received. A merchant will manually check the bank account and confirm your purchase." : body.error); }}><label>UPI UTR / transaction reference<input name="reference" required minLength={6} maxLength={100}/></label><button className="store-primary">Submit reference for manual review</button></form><p className="store-form-status" aria-live="polite">{message}</p><Link href={`/payment-result?orderId=${encodeURIComponent(manualCheckout.orderId)}`}>View payment status ↗</Link></div> : <form onSubmit={purchase}><label>Coverage option<select value={tier} onChange={event => setTier(event.target.value)}>{selected.tiers.map(option => <option key={option.id} value={option.id}>{option.label} · {option.cover} · ₹{option.price.toLocaleString("en-IN")}</option>)}</select></label><div className="store-form-grid"><label>Full name<input name="fullName" required minLength={2} autoComplete="name"/></label><label>Email<input name="email" type="email" required autoComplete="email"/></label><label>Mobile number<input name="mobileNumber" type="tel" required pattern="[6-9][0-9]{9}" maxLength={10} autoComplete="tel"/></label><label>Date of birth<input name="dateOfBirth" type="date" required/></label><label>City (optional)<input name="city" autoComplete="address-level2"/></label><label>Nominee (optional)<input name="nomineeName"/></label></div><p className="store-form-status" aria-live="polite">{message}</p><button className="store-primary store-submit" disabled={busy}>{busy ? "Please wait…" : `Continue to payment · ₹${(selected.tiers.find(t => t.id === tier)?.price || 0).toLocaleString("en-IN")}`}</button><small>Payment is confirmed by a ClaimWise operator after bank account verification.</small></form>}</section></div>}
  </main>;
}

export function PaymentResult({ orderId }: { orderId: string }) {
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [reference, setReference] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!orderId) return;
    let active = true;
    const refresh = async () => { try { const response = await fetch(`/store-api/storefront/payments?orderId=${encodeURIComponent(orderId)}`, { cache: "no-store" }); const data = await response.json(); if (active && response.ok) setResult(data); else if (active) setMessage(data.error || "Could not load payment status"); } catch { if (active) setMessage("Could not load payment status"); } };
    void refresh(); const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [orderId]);
  async function submit(event: React.FormEvent) { event.preventDefault(); const response = await fetch("/store-api/storefront/payments/reference", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId, reference }) }); const data = await response.json(); setMessage(response.ok ? "Reference sent. A merchant will verify your payment." : data.error); }
  const nestedApp = result?.policy_applications;
  const app = Array.isArray(nestedApp) ? nestedApp[0] : nestedApp as Record<string, unknown> | undefined;
  return <main className="store-result"><Link className="store-brand" href="/" aria-label="ClaimWise home"><img className="store-mark" src="/logoclaimwise.png" alt="ClaimWise" /></Link><section className="store-result-card"><span className="store-eyebrow">PAYMENT STATUS</span><h1>{String(result?.status || "Checking payment")}</h1><p>{result?.status === "MANUALLY_VERIFIED" ? "Your payment is verified. Your policy record is now available in the ClaimWise portal." : "A browser return does not confirm payment. You can submit your payment reference for manual review."}</p><dl><dt>Order</dt><dd>{orderId || "—"}</dd><dt>Amount</dt><dd>₹{String(result?.amountInr || "—")} INR</dd><dt>Policy</dt><dd>{String(app?.product_title || "—")}</dd></dl>{["PENDING", "OBSERVED_PENDING_RECONCILIATION", "MANUAL_REVIEW"].includes(String(result?.status)) && <form onSubmit={submit}><label>UPI UTR / payment reference<input value={reference} onChange={e => setReference(e.target.value)} minLength={6} maxLength={100} required/></label><button className="store-primary">Submit for review</button></form>}<p aria-live="polite">{message}</p><Link href="/">Back to products ↗</Link></section></main>;
}

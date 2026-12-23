"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

interface PolicyRecord {
  id: string;
  policy_number: string;
  insurer: string;
  product_name: string;
  start_date: string;
  end_date: string;
  sum_insured: number;
  customer_name?: string | null;
  customer_email?: string | null;
  premium_amount?: number | null;
  coverage_tier?: string | null;
  created_at?: string;
}

function formatAmount(amount: number | string | null | undefined): string {
  const num = Number(amount);
  if (Number.isNaN(num)) return "-";
  return num.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function PoliciesView() {
  const [policies, setPolicies] = useState<PolicyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [insurerFilter, setInsurerFilter] = useState("all");
  const [selectedPolicy, setSelectedPolicy] = useState<PolicyRecord | null>(
    null
  );

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formMsg, setFormMsg] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);
  const [policyNumber, setPolicyNumber] = useState("");
  const [insurer, setInsurer] = useState("");
  const [productName, setProductName] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [sumInsured, setSumInsured] = useState("");

  const loadPolicies = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_BASE}/api/policies`, {
        credentials: "include",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "success") {
        setError(
          data?.message || `Failed to load policies (HTTP ${response.status}).`
        );
        return;
      }
      const list: PolicyRecord[] = data.policies || [];
      setPolicies(list);
      setSelectedPolicy((prev) =>
        prev ? list.find((p) => p.id === prev.id) || list[0] || null : list[0] || null
      );
    } catch {
      setError("Could not connect to the ClaimWise backend.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadPolicies(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPolicies]);

  const insurers = useMemo(
    () => Array.from(new Set(policies.map((p) => p.insurer))),
    [policies]
  );

  const filteredPolicies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return policies.filter((p) => {
      if (insurerFilter !== "all" && p.insurer !== insurerFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.policy_number.toLowerCase().includes(q) ||
        p.insurer.toLowerCase().includes(q) ||
        p.product_name.toLowerCase().includes(q) ||
        (p.customer_name || "").toLowerCase().includes(q) ||
        (p.customer_email || "").toLowerCase().includes(q)
      );
    });
  }, [policies, search, insurerFilter]);

  async function handleCreatePolicy(e: React.FormEvent) {
    e.preventDefault();
    setFormMsg(null);
    setSaving(true);
    try {
      const response = await fetch(`${API_BASE}/api/policies`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          policy_number: policyNumber,
          insurer,
          product_name: productName,
          start_date: startDate,
          end_date: endDate,
          sum_insured: Number(sumInsured),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "success") {
        setFormMsg({
          text:
            data?.message ||
            data?.detail?.[0]?.msg ||
            `Failed to save policy (HTTP ${response.status}).`,
          type: "error",
        });
        return;
      }
      setFormMsg({ text: "Policy saved to Supabase.", type: "success" });
      setPolicyNumber("");
      setInsurer("");
      setProductName("");
      setStartDate("");
      setEndDate("");
      setSumInsured("");
      setShowForm(false);
      await loadPolicies();
    } catch {
      setFormMsg({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cw-stack">
      <div className="cw-dash-bar" style={{ marginBottom: 0 }}>
        <div className="cw-toolbar-controls" />
        <div className="cw-toolbar-controls">
          <button
            type="button"
            className="cw-btn"
            onClick={() => setShowForm((prev) => !prev)}
          >
            <Plus size={16} style={{ marginRight: 6 }} />
            {showForm ? "Close Form" : "Add Policy"}
          </button>
          <button
            type="button"
            className="cw-btn-secondary"
            onClick={loadPolicies}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {error && (
        <p role="status" className="cw-status cw-status-error">
          {error}
        </p>
      )}
      {formMsg && (
        <p role="status" className={`cw-status cw-status-${formMsg.type}`}>
          {formMsg.text}
        </p>
      )}

      {showForm && (
        <section className="cw-card">
          <div className="cw-accent-bar" />
          <h2>Register Insurance Policy</h2>
          <form onSubmit={handleCreatePolicy} className="cw-form-grid">
            <div className="cw-field">
              <label htmlFor="pol-num">Policy Number *</label>
              <input
                id="pol-num"
                type="text"
                value={policyNumber}
                onChange={(e) => setPolicyNumber(e.target.value)}
                placeholder="POL-2026-101"
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="pol-insurer">Insurer *</label>
              <input
                id="pol-insurer"
                type="text"
                value={insurer}
                onChange={(e) => setInsurer(e.target.value)}
                placeholder="Starline Health Assurance"
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="pol-product">Product Name *</label>
              <input
                id="pol-product"
                type="text"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="Comprehensive Family Floater"
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="pol-sum">Sum Insured *</label>
              <input
                id="pol-sum"
                type="number"
                min="0"
                step="0.01"
                value={sumInsured}
                onChange={(e) => setSumInsured(e.target.value)}
                placeholder="500000"
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="pol-start">Start Date *</label>
              <input
                id="pol-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="pol-end">End Date *</label>
              <input
                id="pol-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </div>
            <div className="cw-field cw-field-full">
              <button type="submit" className="cw-btn" disabled={saving}>
                {saving ? "Saving Policy..." : "Save Policy"}
              </button>
            </div>
          </form>
        </section>
      )}

      <div className="cw-split">
        <section className="cw-card">
          <div className="cw-card-head">
            <div>
              <div className="cw-accent-bar" />
              <h2>Policies Directory</h2>
            </div>
          </div>

          <div className="cw-toolbar">
            <div className="cw-toolbar-controls">
              <input
                type="search"
                className="cw-input"
                placeholder="Search policy #, insurer, product..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search policies"
              />
              <select
                className="cw-select"
                value={insurerFilter}
                onChange={(e) => setInsurerFilter(e.target.value)}
                aria-label="Filter by insurer"
              >
                <option value="all">All Insurers</option>
                {insurers.map((ins) => (
                  <option key={ins} value={ins}>
                    {ins}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="cw-table-wrap">
            <table className="cw-table">
              <thead>
                <tr>
                  <th>Policy Number</th>
                  <th>Insurer</th>
                  <th>Product</th>
                  <th>Customer</th>
                  <th>Coverage Period</th>
                  <th className="cw-num">Sum Insured</th>
                  <th className="cw-num">Premium</th>
                </tr>
              </thead>
              <tbody>
                {filteredPolicies.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="cw-empty-cell">
                      {loading
                        ? "Loading policies..."
                        : "No policies found in database."}
                    </td>
                  </tr>
                ) : (
                  filteredPolicies.map((policy) => {
                    const isSelected = selectedPolicy?.id === policy.id;
                    return (
                      <tr
                        key={policy.id}
                        className={isSelected ? "is-selected" : ""}
                        style={{ cursor: "pointer" }}
                        onClick={() => setSelectedPolicy(policy)}
                      >
                        <td className="cw-ref-cell">{policy.policy_number}</td>
                        <td>{policy.insurer}</td>
                        <td>{policy.product_name}</td>
                        <td>{policy.customer_name ? `${policy.customer_name} · ${policy.customer_email || ""}` : "—"}</td>
                        <td>
                          {policy.start_date} → {policy.end_date}
                        </td>
                        <td className="cw-num">
                          {formatAmount(policy.sum_insured)}
                        </td>
                        <td className="cw-num">{policy.premium_amount == null ? "—" : `₹${formatAmount(policy.premium_amount)}`}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="cw-card">
          <div className="cw-card-head">
            <div>
              <div className="cw-accent-bar" />
              <h2>Policy Details</h2>
            </div>
          </div>

          {!selectedPolicy ? (
            <p className="cw-empty-note">
              Select a policy from the directory to view its coverage details.
            </p>
          ) : (
            <div className="cw-stack" style={{ gap: "16px" }}>
              <dl className="cw-detail-grid">
                <div>
                  <dt>Policy Number</dt>
                  <dd>{selectedPolicy.policy_number}</dd>
                </div>
                <div>
                  <dt>Insurer</dt>
                  <dd>{selectedPolicy.insurer}</dd>
                </div>
                <div>
                  <dt>Product Name</dt>
                  <dd>{selectedPolicy.product_name}</dd>
                </div>
                {selectedPolicy.customer_name && <div><dt>Customer</dt><dd>{selectedPolicy.customer_name}</dd></div>}
                {selectedPolicy.customer_email && <div><dt>Customer Email</dt><dd>{selectedPolicy.customer_email}</dd></div>}
                {selectedPolicy.coverage_tier && <div><dt>Coverage Tier</dt><dd>{selectedPolicy.coverage_tier}</dd></div>}
                {selectedPolicy.premium_amount != null && <div><dt>Premium Paid</dt><dd>₹{formatAmount(selectedPolicy.premium_amount)}</dd></div>}
                <div>
                  <dt>Sum Insured</dt>
                  <dd>{formatAmount(selectedPolicy.sum_insured)}</dd>
                </div>
                <div>
                  <dt>Coverage Start</dt>
                  <dd>{selectedPolicy.start_date}</dd>
                </div>
                <div>
                  <dt>Coverage End</dt>
                  <dd>{selectedPolicy.end_date}</dd>
                </div>
              </dl>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

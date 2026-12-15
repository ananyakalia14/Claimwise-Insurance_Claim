"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import type { ClaimRecord } from "@/types/claim";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

const STATUS_META = [
  { key: "submitted", label: "Submitted", color: "#0284c7" },
  { key: "assessed", label: "Assessed", color: "#4f46e5" },
  { key: "under_review", label: "Under Review", color: "#ea580c" },
  { key: "info_requested", label: "Info Requested", color: "#d97706" },
  { key: "approved", label: "Approved", color: "#059669" },
  { key: "rejected", label: "Rejected", color: "#dc2626" },
] as const;

function formatAmount(value: number | string | null | undefined): string {
  const num = Number(value);
  if (Number.isNaN(num)) return "-";
  return num.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function ReportsView() {
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadClaims = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/claims`, {
        credentials: "include",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "success") {
        setError(
          data?.message || `Failed to load claims (HTTP ${response.status}).`
        );
        return;
      }
      setClaims(data.claims || []);
    } catch {
      setError("Could not connect to the ClaimWise backend.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClaims();
  }, [loadClaims]);

  const summary = useMemo(() => {
    const statusCounts: Record<string, number> = {
      submitted: 0,
      assessed: 0,
      under_review: 0,
      info_requested: 0,
      approved: 0,
      rejected: 0,
    };
    const byDate: Record<string, { count: number; claimed: number }> = {};
    let totalClaimed = 0;
    let totalApproved = 0;

    for (const c of claims) {
      const st = String(c.status || "submitted").toLowerCase();
      if (st in statusCounts) statusCounts[st] += 1;

      const amt = Number(c.claimed_amount) || 0;
      totalClaimed += amt;
      if (st === "approved") {
        totalApproved += amt;
      }

      const day = c.created_at ? c.created_at.slice(0, 10) : "Unknown";
      if (!byDate[day]) byDate[day] = { count: 0, claimed: 0 };
      byDate[day].count += 1;
      byDate[day].claimed += amt;
    }

    const timeline = Object.entries(byDate)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, info]) => ({ date, ...info }));

    const pendingCases = claims.filter((c) => {
      const st = String(c.status || "").toLowerCase();
      return st !== "approved" && st !== "rejected";
    });

    const decidedCount = statusCounts.approved + statusCounts.rejected;
    const approvalRate =
      decidedCount > 0
        ? Math.round((statusCounts.approved / decidedCount) * 100)
        : null;

    return {
      total: claims.length,
      statusCounts,
      totalClaimed,
      totalApproved,
      timeline,
      pendingCases,
      decidedCount,
      approvalRate,
    };
  }, [claims]);

  return (
    <>
      <div className="cw-stack cw-no-print">
        <div className="cw-dash-bar" style={{ marginBottom: 0 }}>
          <div className="cw-toolbar-controls" />

          <div className="cw-toolbar-controls">
            <button
              type="button"
              className="cw-btn"
              onClick={() => window.print()}
              disabled={loading}
            >
              <Download size={15} style={{ marginRight: 6 }} />
              Export PDF Report
            </button>
            <button
              type="button"
              className="cw-btn-secondary"
              onClick={loadClaims}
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

      <section className="cw-kpi-grid">
        <div className="cw-kpi-card is-slate">
          <div className="cw-kpi-label">Total Claimed Amount</div>
          <div className="cw-kpi-value">{formatAmount(summary.totalClaimed)}</div>
          <div className="cw-kpi-note">Across {summary.total} claim(s)</div>
        </div>

        <div className="cw-kpi-card is-emerald">
          <div className="cw-kpi-label">Total Approved Amount</div>
          <div className="cw-kpi-value">
            {formatAmount(summary.totalApproved)}
          </div>
          <div className="cw-kpi-note">
            Across {summary.statusCounts.approved} approved claim(s)
          </div>
        </div>

        <div className="cw-kpi-card is-amber">
          <div className="cw-kpi-label">Pending Cases</div>
          <div className="cw-kpi-value">{summary.pendingCases.length}</div>
          <div className="cw-kpi-note">Not yet approved or rejected</div>
        </div>

        <div className="cw-kpi-card is-cyan">
          <div className="cw-kpi-label">Decision Statistics</div>
          <div className="cw-kpi-value">
            {summary.statusCounts.approved} / {summary.statusCounts.rejected}
          </div>
          <div className="cw-kpi-note">
            {summary.approvalRate !== null
              ? `Approved / Rejected (${summary.approvalRate}% approval of decided)`
              : "Approved / Rejected (0 decided)"}
          </div>
        </div>
      </section>

      <div className="cw-dash-grid" style={{ marginBottom: 0 }}>
        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Claims by Status</h2>
          </div>
          <div className="cw-chart-list">
            {STATUS_META.map((item) => {
              const count = summary.statusCounts[item.key] || 0;
              const pct =
                summary.total > 0
                  ? Math.round((count / summary.total) * 100)
                  : 0;
              return (
                <div key={item.key} className="cw-chart-row">
                  <div className="cw-chart-meta">
                    <span>{item.label}</span>
                    <span>
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="cw-bar-track">
                    <div
                      className="cw-bar-fill"
                      style={{ width: `${pct}%`, backgroundColor: item.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Claims Over Time</h2>
          </div>
          {summary.timeline.length === 0 ? (
            <p className="cw-empty-note">No claims data available yet.</p>
          ) : (
            <div className="cw-table-wrap">
              <table className="cw-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th className="cw-num">Claims</th>
                    <th className="cw-num">Claimed Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.timeline.map((row) => (
                    <tr key={row.date}>
                      <td>{row.date}</td>
                      <td className="cw-num">{row.count}</td>
                      <td className="cw-num">{formatAmount(row.claimed)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="cw-card">
        <div className="cw-card-head">
          <h2>Pending Cases ({summary.pendingCases.length})</h2>
          <Link href="/claims" className="cw-btn-secondary">
            Open Claims Register
          </Link>
        </div>
        <div className="cw-table-wrap">
          <table className="cw-table">
            <thead>
              <tr>
                <th>Claim Reference</th>
                <th>Patient</th>
                <th>Hospital</th>
                <th className="cw-num">Claimed Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {summary.pendingCases.length === 0 ? (
                <tr>
                  <td colSpan={5} className="cw-empty-cell">
                    No pending cases.
                  </td>
                </tr>
              ) : (
                summary.pendingCases.map((c) => {
                  const st = String(c.status || "submitted").toLowerCase();
                  return (
                    <tr key={c.id}>
                      <td className="cw-ref-cell">
                        <Link href={`/claims/${c.id}`}>
                          {c.claim_reference}
                        </Link>
                      </td>
                      <td>{c.patient_name}</td>
                      <td>{c.hospital_name}</td>
                      <td className="cw-num">{formatAmount(c.claimed_amount)}</td>
                      <td>
                        <span className={`cw-badge cw-badge-${st}`}>
                          {st.replaceAll("_", " ").toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>

      {/* Printable Insurance Company Letterhead Report */}
      <div className="cw-print-only">
        <img
          src="/claimwisebgreport.jpg"
          alt=""
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "210mm",
            height: "297mm",
            objectFit: "fill",
            zIndex: 0,
            pointerEvents: "none",
          }}
        />
        <div style={{ position: "relative", zIndex: 1 }}>
          <div style={{ marginBottom: "14px", borderBottom: "1px solid #cbd5e1", paddingBottom: "8px" }}>
          <h1 style={{ margin: 0, fontSize: "18px", fontWeight: 700, color: "#0f172a" }}>
            Insurance Claims Executive Report
          </h1>
          <div style={{ fontSize: "10px", color: "#475569", marginTop: "2px" }}>
            Generated on {new Date().toLocaleString()} · Total Claims: {summary.total}
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "8px", marginBottom: "14px" }}>
          <div style={{ border: "1px solid #cbd5e1", borderRadius: "6px", padding: "8px", background: "rgba(255,255,255,0.9)" }}>
            <div style={{ fontSize: "9px", color: "#64748b", textTransform: "uppercase" }}>Total Claimed</div>
            <div style={{ fontSize: "13px", fontWeight: 700 }}>{formatAmount(summary.totalClaimed)}</div>
          </div>
          <div style={{ border: "1px solid #cbd5e1", borderRadius: "6px", padding: "8px", background: "rgba(255,255,255,0.9)" }}>
            <div style={{ fontSize: "9px", color: "#64748b", textTransform: "uppercase" }}>Total Approved</div>
            <div style={{ fontSize: "13px", fontWeight: 700 }}>{formatAmount(summary.totalApproved)}</div>
          </div>
          <div style={{ border: "1px solid #cbd5e1", borderRadius: "6px", padding: "8px", background: "rgba(255,255,255,0.9)" }}>
            <div style={{ fontSize: "9px", color: "#64748b", textTransform: "uppercase" }}>Pending Cases</div>
            <div style={{ fontSize: "13px", fontWeight: 700 }}>{summary.pendingCases.length}</div>
          </div>
          <div style={{ border: "1px solid #cbd5e1", borderRadius: "6px", padding: "8px", background: "rgba(255,255,255,0.9)" }}>
            <div style={{ fontSize: "9px", color: "#64748b", textTransform: "uppercase" }}>Approval Rate</div>
            <div style={{ fontSize: "13px", fontWeight: 700 }}>
              {summary.approvalRate !== null ? `${summary.approvalRate}%` : "N/A"}
            </div>
          </div>
        </div>

        <h3 style={{ margin: "0 0 6px", fontSize: "12px", fontWeight: 700 }}>Claims by Status</h3>
        <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: "14px", background: "rgba(255,255,255,0.92)" }}>
          <thead>
            <tr>
              <th style={{ textAlign: "left", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Status</th>
              <th style={{ textAlign: "right", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Count</th>
              <th style={{ textAlign: "right", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Share</th>
            </tr>
          </thead>
          <tbody>
            {STATUS_META.map((item) => {
              const count = summary.statusCounts[item.key] || 0;
              const pct = summary.total > 0 ? Math.round((count / summary.total) * 100) : 0;
              return (
                <tr key={item.key}>
                  <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px" }}>{item.label}</td>
                  <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px", textAlign: "right" }}>{count}</td>
                  <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px", textAlign: "right" }}>{pct}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <h3 style={{ margin: "0 0 6px", fontSize: "12px", fontWeight: 700 }}>
          Pending Cases ({summary.pendingCases.length})
        </h3>
        <table style={{ width: "100%", borderCollapse: "collapse", background: "rgba(255,255,255,0.92)" }}>
          <thead>
            <tr>
              <th style={{ textAlign: "left", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Reference</th>
              <th style={{ textAlign: "left", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Patient</th>
              <th style={{ textAlign: "left", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Hospital</th>
              <th style={{ textAlign: "right", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Amount</th>
              <th style={{ textAlign: "left", borderBottom: "1px solid #cbd5e1", padding: "5px 6px" }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {summary.pendingCases.slice(0, 15).map((c) => (
              <tr key={c.id}>
                <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px" }}>{c.claim_reference}</td>
                <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px" }}>{c.patient_name}</td>
                <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px" }}>{c.hospital_name}</td>
                <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px", textAlign: "right" }}>
                  {formatAmount(c.claimed_amount)}
                </td>
                <td style={{ borderBottom: "1px solid #e2e8f0", padding: "4px 6px" }}>
                  {String(c.status || "submitted").replaceAll("_", " ").toUpperCase()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </>
  );
}

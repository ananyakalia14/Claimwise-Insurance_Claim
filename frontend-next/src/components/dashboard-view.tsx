"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ClaimRecord } from "@/types/claim";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

const STATUS_META = [
  { key: "submitted", label: "Newly Submitted", color: "#0284c7" },
  { key: "assessed", label: "Under Assessment", color: "#4f46e5" },
  { key: "under_review", label: "Pending Human Review", color: "#ea580c" },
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

function formatDate(isoString: string | null | undefined): string {
  if (!isoString) return "-";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleDateString();
}

export function DashboardView() {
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

  const stats = useMemo(() => {
    const counts: Record<string, number> = {
      submitted: 0,
      assessed: 0,
      under_review: 0,
      info_requested: 0,
      approved: 0,
      rejected: 0,
    };
    const amountByStatus: Record<string, number> = {
      submitted: 0,
      assessed: 0,
      under_review: 0,
      info_requested: 0,
      approved: 0,
      rejected: 0,
    };
    let totalClaimed = 0;
    let totalApproved = 0;

    for (const claim of claims) {
      const st = String(claim.status || "submitted").toLowerCase();
      if (st in counts) {
        counts[st] += 1;
      }
      const amt = Number(claim.claimed_amount);
      if (!Number.isNaN(amt)) {
        totalClaimed += amt;
        if (st in amountByStatus) {
          amountByStatus[st] += amt;
        }
        if (st === "approved") {
          totalApproved += amt;
        }
      }
    }

    return {
      total: claims.length,
      counts,
      amountByStatus,
      totalClaimed,
      totalApproved,
    };
  }, [claims]);

  const recentClaims = useMemo(() => claims.slice(0, 5), [claims]);

  const pendingQueue = useMemo(
    () =>
      claims.filter((c) => {
        const st = String(c.status || "").toLowerCase();
        return (
          st === "submitted" ||
          st === "under_review" ||
          st === "info_requested" ||
          st === "assessed"
        );
      }),
    [claims]
  );

  const recentActivity = useMemo(
    () =>
      recentClaims.map((claim) => ({
        id: claim.id,
        title: `${claim.claim_reference} — ${String(claim.status || "submitted")
          .replaceAll("_", " ")
          .toUpperCase()}`,
        detail: `${claim.patient_name} · ${claim.hospital_name}`,
        date: formatDate(claim.created_at),
      })),
    [recentClaims]
  );

  return (
    <div>
      <div className="cw-dash-bar">
        <div className="cw-toolbar-controls" />

        <div className="cw-toolbar-controls">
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

      <section className="cw-kpi-grid" aria-label="Claim Operations Metrics">
        <div className="cw-kpi-card is-slate">
          <div className="cw-kpi-label">Total Claims</div>
          <div className="cw-kpi-value">{loading ? "…" : stats.total}</div>
          <div className="cw-kpi-note">All registered claims</div>
        </div>

        <div className="cw-kpi-card is-cyan">
          <div className="cw-kpi-label">Newly Submitted</div>
          <div className="cw-kpi-value">
            {loading ? "…" : stats.counts.submitted}
          </div>
          <div className="cw-kpi-note">Awaiting initial assessment</div>
        </div>

        <div className="cw-kpi-card is-cyan">
          <div className="cw-kpi-label">Under Assessment</div>
          <div className="cw-kpi-value">
            {loading ? "…" : stats.counts.assessed}
          </div>
          <div className="cw-kpi-note">Bill assessment completed</div>
        </div>

        <div className="cw-kpi-card is-amber">
          <div className="cw-kpi-label">Pending Human Review</div>
          <div className="cw-kpi-value">
            {loading ? "…" : stats.counts.under_review}
          </div>
          <div className="cw-kpi-note">In adjuster review queue</div>
        </div>

        <div className="cw-kpi-card is-amber">
          <div className="cw-kpi-label">Info Requested</div>
          <div className="cw-kpi-value">
            {loading ? "…" : stats.counts.info_requested}
          </div>
          <div className="cw-kpi-note">Awaiting hospital/patient docs</div>
        </div>

        <div className="cw-kpi-card is-emerald">
          <div className="cw-kpi-label">Approved / Rejected</div>
          <div className="cw-kpi-value">
            {loading
              ? "…"
              : `${stats.counts.approved} / ${stats.counts.rejected}`}
          </div>
          <div className="cw-kpi-note">Finalized decisions</div>
        </div>

        <div className="cw-kpi-card is-slate">
          <div className="cw-kpi-label">Total Claimed Amount</div>
          <div className="cw-kpi-value">
            {loading ? "…" : formatAmount(stats.totalClaimed)}
          </div>
          <div className="cw-kpi-note">Sum of claimed amounts</div>
        </div>

        <div className="cw-kpi-card is-emerald">
          <div className="cw-kpi-label">Total Approved Amount</div>
          <div className="cw-kpi-value">
            {loading ? "…" : formatAmount(stats.totalApproved)}
          </div>
          <div className="cw-kpi-note">
            Across {stats.counts.approved} approved claim(s)
          </div>
        </div>
      </section>

      <div className="cw-dash-grid">
        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Claim Portfolio Distribution</h2>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "24px",
              flexWrap: "wrap",
            }}
          >
            <svg
              width="160"
              height="160"
              viewBox="0 0 160 160"
              aria-label="Claim status distribution donut chart"
              style={{ flexShrink: 0 }}
            >
              <circle
                cx="80"
                cy="80"
                r="58"
                fill="none"
                stroke="#f1f5f9"
                strokeWidth="20"
              />
              {(() => {
                const circumference = 2 * Math.PI * 58;
                let offset = 0;
                return STATUS_META.map((item) => {
                  const count = stats.counts[item.key] || 0;
                  if (stats.total === 0 || count === 0) return null;
                  const dash = (count / stats.total) * circumference;
                  const seg = (
                    <circle
                      key={item.key}
                      cx="80"
                      cy="80"
                      r="58"
                      fill="none"
                      stroke={item.color}
                      strokeWidth="20"
                      strokeDasharray={`${dash} ${circumference - dash}`}
                      strokeDashoffset={-offset}
                      transform="rotate(-90 80 80)"
                    />
                  );
                  offset += dash;
                  return seg;
                });
              })()}
              <text
                x="80"
                y="76"
                textAnchor="middle"
                fontSize="22"
                fontWeight="700"
                fill="#111827"
              >
                {stats.total}
              </text>
              <text
                x="80"
                y="95"
                textAnchor="middle"
                fontSize="11"
                fill="#6b7280"
              >
                Claims
              </text>
            </svg>

            <div className="cw-chart-list" style={{ flex: 1, minWidth: "180px" }}>
              {STATUS_META.map((item) => {
                const count = stats.counts[item.key] || 0;
                const pct =
                  stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;
                return (
                  <div key={item.key} className="cw-chart-row">
                    <div className="cw-chart-meta">
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: "999px",
                            backgroundColor: item.color,
                            display: "inline-block",
                          }}
                        />
                        {item.label}
                      </span>
                      <span>
                        {count} ({pct}%)
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Claimed Exposure by Status</h2>
          </div>
          {(() => {
            const maxAmt = Math.max(
              1,
              ...STATUS_META.map((m) => stats.amountByStatus[m.key] || 0)
            );
            return (
              <svg
                viewBox="0 0 420 190"
                width="100%"
                height="190"
                aria-label="Claimed exposure by status bar chart"
              >
                {[0.25, 0.5, 0.75, 1].map((t) => {
                  const y = 150 - t * 120;
                  return (
                    <line
                      key={t}
                      x1="12"
                      x2="408"
                      y1={y}
                      y2={y}
                      stroke="#f0f0ec"
                      strokeWidth="1"
                    />
                  );
                })}
                {STATUS_META.map((item, idx) => {
                  const amt = stats.amountByStatus[item.key] || 0;
                  const barH = Math.max(4, (amt / maxAmt) * 120);
                  const x = 22 + idx * 64;
                  const y = 150 - barH;
                  const shortLabel = item.label.split(" ")[0];
                  return (
                    <g key={item.key}>
                      <rect
                        x={x}
                        y={y}
                        width="38"
                        height={barH}
                        rx="6"
                        fill={item.color}
                        opacity={amt > 0 ? 0.9 : 0.25}
                      >
                        <title>{`${item.label}: ${formatAmount(amt)}`}</title>
                      </rect>
                      <text
                        x={x + 19}
                        y="170"
                        textAnchor="middle"
                        fontSize="10"
                        fill="#6b7280"
                      >
                        {shortLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
            );
          })()}
        </section>
      </div>

      <div className="cw-dash-grid">
        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Claims by Status</h2>
          </div>
          <div className="cw-chart-list">
            {STATUS_META.map((item) => {
              const count = stats.counts[item.key] || 0;
              const pct =
                stats.total > 0 ? Math.round((count / stats.total) * 100) : 0;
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
                      style={{
                        width: `${pct}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Pending Work Queue</h2>
          </div>
          {pendingQueue.length === 0 ? (
            <p className="cw-subtitle">No pending claims in the queue.</p>
          ) : (
            <ul className="cw-queue-list">
              {pendingQueue.slice(0, 5).map((claim) => {
                const st = String(claim.status || "submitted").toLowerCase();
                return (
                  <li key={claim.id} className="cw-queue-item">
                    <div>
                      <strong>{claim.claim_reference}</strong>
                      <p>
                        {claim.patient_name} · {claim.hospital_name}
                      </p>
                    </div>
                    <div className="cw-toolbar-controls">
                      <span className={`cw-badge cw-badge-${st}`}>
                        {st.replaceAll("_", " ").toUpperCase()}
                      </span>
                      <Link
                        href={`/claims/${claim.id}`}
                        className="cw-btn-secondary"
                      >
                        Open
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <div className="cw-dash-grid">
        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Recent Claims</h2>
            <Link href="/claims" className="cw-btn-secondary">
              View All
            </Link>
          </div>
          <div className="cw-table-wrap">
            <table className="cw-table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Patient</th>
                  <th className="cw-num">Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recentClaims.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="cw-empty-cell">
                      {loading ? "Loading claims..." : "No claims registered yet."}
                    </td>
                  </tr>
                ) : (
                  recentClaims.map((claim) => {
                    const st = String(claim.status || "submitted").toLowerCase();
                    return (
                      <tr key={claim.id}>
                        <td className="cw-ref-cell">
                          <Link href={`/claims/${claim.id}`}>
                            {claim.claim_reference}
                          </Link>
                        </td>
                        <td>{claim.patient_name}</td>
                        <td className="cw-num">
                          {formatAmount(claim.claimed_amount)}
                        </td>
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

        <section className="cw-card">
          <div className="cw-card-head">
            <h2>Recent Activity</h2>
          </div>
          {recentActivity.length === 0 ? (
            <p className="cw-subtitle">
              No recent claim activity recorded yet.
            </p>
          ) : (
            <ul className="cw-activity-list">
              {recentActivity.map((act) => (
                <li key={act.id} className="cw-activity-item">
                  <div>
                    <strong>{act.title}</strong>
                    <p>{act.detail}</p>
                  </div>
                  <span className="cw-kpi-note">{act.date}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

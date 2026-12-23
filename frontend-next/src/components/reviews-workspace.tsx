"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { ClaimRecord } from "@/types/claim";

interface ClaimDocumentRecord {
  id: string;
  claim_id: string;
  document_name: string;
  document_type: string;
  storage_path: string;
  uploaded_at: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

type ReviewDecision = "approved" | "rejected" | "info_requested";

interface ReviewRecord {
  id: string;
  claim_id: string;
  reviewer_name: string;
  final_decision: string;
  comments: string | null;
  decision_date: string;
}

interface AssessmentSummary {
  id: string;
  readiness_score: number | null;
  recommendation: string | null;
  created_at: string;
}

function formatAmount(amount: number | string | null | undefined): string {
  const value = Number(amount);
  if (Number.isNaN(value)) return "—";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function ReviewsWorkspace() {
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<ClaimDocumentRecord[]>([]);
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [latestAssessment, setLatestAssessment] =
    useState<AssessmentSummary | null>(null);

  const [comment, setComment] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actionNotice, setActionNotice] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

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
    if (typeof window !== "undefined") {
      const claimParam = new URLSearchParams(window.location.search).get("claimId");
      if (claimParam) {
        setSelectedId(claimParam);
      }
    }
  }, [loadClaims]);

  const queueClaims = useMemo(
    () =>
      claims.filter((c) => {
        const st = String(c.status || "").toLowerCase();
        async function handleOpenDocument(docId: string) {
    try {
      const res = await fetch(`${API_BASE}/api/documents/${docId}/url`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.signed_url) {
        window.open(data.signed_url, "_blank", "noopener,noreferrer");
      }
    } catch {
      // Ignore transient error
    }
  }

  return (
          st === "submitted" ||
          st === "assessed" ||
          st === "under_review" ||
          st === "info_requested"
        );
      }),
    [claims]
  );

  const selectedClaim = useMemo(() => {
    if (queueClaims.length === 0) return null;
    return queueClaims.find((c) => c.id === selectedId) || queueClaims[0];
  }, [queueClaims, selectedId]);

  const loadClaimContext = useCallback(async (claimId: string) => {
    try {
      const [docsRes, revRes, assessRes] = await Promise.all([
        fetch(`${API_BASE}/api/claims/${claimId}/documents`, {
          credentials: "include",
        }),
        fetch(`${API_BASE}/api/claims/${claimId}/reviews`, {
          credentials: "include",
        }),
        fetch(`${API_BASE}/api/claims/${claimId}/assessments`, {
          credentials: "include",
        }),
      ]);
      const docsData = await docsRes.json().catch(() => null);
      const revData = await revRes.json().catch(() => null);
      const assessData = await assessRes.json().catch(() => null);

      setDocuments(docsData?.documents || []);
      setReviews(revData?.reviews || []);
      setLatestAssessment(assessData?.assessments?.[0] || null);
    } catch {
      setDocuments([]);
      setReviews([]);
      setLatestAssessment(null);
    }
  }, []);

  useEffect(() => {
    if (selectedClaim?.id) {
      loadClaimContext(selectedClaim.id);
    } else {
      setDocuments([]);
      setReviews([]);
      setLatestAssessment(null);
    }
  }, [selectedClaim?.id, loadClaimContext]);

  const missingInfo = useMemo(() => {
    if (!selectedClaim) return [];
    const items: string[] = [];
    if (!selectedClaim.diagnosis) items.push("Diagnosis not recorded");
    if (!selectedClaim.procedure) items.push("Procedure not recorded");
    if (!selectedClaim.admission_date || !selectedClaim.discharge_date) {
      items.push("Admission / discharge dates incomplete");
    }
    if (documents.length === 0) {
      items.push("No claim documents uploaded");
    }
    return items;
  }, [selectedClaim, documents.length]);

  async function handleDecision(decision: ReviewDecision) {
    if (!selectedClaim) return;
    setActionNotice(null);
    setSubmitting(true);

    try {
      const response = await fetch(
        `${API_BASE}/api/claims/${selectedClaim.id}/reviews`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            final_decision: decision,
            comments: comment.trim() || null,
            customer_email: customerEmail.trim() || null,
          }),
        }
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "success") {
        setActionNotice({
          text: data?.message || `Failed to save decision (HTTP ${response.status}).`,
          type: "error",
        });
        return;
      }

      const decisionLabel = decision.replaceAll("_", " ").toUpperCase();
      const notification = data.email_notification;
      let noticeText = `Decision (${decisionLabel}) saved to Supabase. `;
      if (notification?.status === "sent") {
        noticeText += `Email sent to ${notification.recipient_email}.`;
      } else if (notification?.status === "failed") {
        noticeText += `Email failed: ${notification.error || "check the backend email settings"}.`;
      } else {
        noticeText += `Email not sent: ${notification?.reason || "no customer email was found"}. Enter the customer email above and save the decision again to retry.`;
      }
      setActionNotice({
        text: noticeText,
        type: notification?.status === "failed" ? "error" : "success",
      });
      setComment("");
      setCustomerEmail("");
      await loadClaims();
      await loadClaimContext(selectedClaim.id);
    } catch {
      setActionNotice({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenDocument(docId: string) {
    try {
      const res = await fetch(`${API_BASE}/api/documents/${docId}/url`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.signed_url) {
        window.open(data.signed_url, "_blank", "noopener,noreferrer");
      }
    } catch {
      // Ignore transient error
    }
  }

  return (
    <div className="cw-stack">
      <div className="cw-dash-bar" style={{ marginBottom: 0 }}>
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

      <div className="cw-split">
        <section className="cw-card">
          <div className="cw-card-head">
            <div>
              <div className="cw-accent-bar" />
              <h2>Pending Review Queue ({queueClaims.length})</h2>
            </div>
          </div>

          {queueClaims.length === 0 ? (
            <p className="cw-empty-note">
              {loading
                ? "Loading review queue..."
                : "No claims currently awaiting human review."}
            </p>
          ) : (
            <ul className="cw-queue-list">
              {queueClaims.map((claim) => {
                const st = String(claim.status || "submitted").toLowerCase();
                const isSelected = selectedClaim?.id === claim.id;
                async function handleOpenDocument(docId: string) {
    try {
      const res = await fetch(`${API_BASE}/api/documents/${docId}/url`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.signed_url) {
        window.open(data.signed_url, "_blank", "noopener,noreferrer");
      }
    } catch {
      // Ignore transient error
    }
  }

  return (
                  <li
                    key={claim.id}
                    className={`cw-queue-item ${isSelected ? "is-selected" : ""}`}
                    style={{
                      cursor: "pointer",
                      borderColor: isSelected ? "#0284c7" : undefined,
                      backgroundColor: isSelected ? "#f0f9ff" : undefined,
                    }}
                    onClick={() => {
                      setSelectedId(claim.id);
                      setActionNotice(null);
                    }}
                  >
                    <div>
                      <strong>{claim.claim_reference}</strong>
                      <p>
                        {claim.patient_name} · {claim.hospital_name} ·{" "}
                        {formatAmount(claim.claimed_amount)}
                      </p>
                    </div>
                    <span className={`cw-badge cw-badge-${st}`}>
                      {st.replaceAll("_", " ").toUpperCase()}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="cw-card">
          <div className="cw-card-head">
            <div>
              <div className="cw-accent-bar" />
              <h2>
                {selectedClaim
                  ? `Adjudication — ${selectedClaim.claim_reference}`
                  : "Select a Claim"}
              </h2>
            </div>
            {selectedClaim && (
              <Link
                href={`/claims/${selectedClaim.id}`}
                className="cw-btn-secondary"
              >
                Open Full Detail
              </Link>
            )}
          </div>

          {!selectedClaim ? (
            <p className="cw-empty-note">
              Select a claim from the review queue to inspect documents, AI
              advisory assessment, and record a human decision.
            </p>
          ) : (
            <div className="cw-stack" style={{ gap: "18px" }}>
              <div className="cw-decision-grid" style={{ marginBottom: 0 }}>
                <div className="cw-decision-box is-ai">
                  <span className="cw-badge cw-badge-submitted">
                    AI Advisory Score
                  </span>
                  <h4>
                    {latestAssessment?.readiness_score != null
                      ? `${(latestAssessment.readiness_score / 10).toFixed(2)} / 10`
                      : "Not Yet Assessed"}
                  </h4>
                  <p>
                    {latestAssessment?.recommendation ||
                      "Run Hospital Bill Assessment to generate an AI advisory score."}
                  </p>
                </div>

                <div className="cw-decision-box is-human">
                  <span className="cw-badge cw-badge-under_review">
                    Current Claim Status
                  </span>
                  <h4>
                    {String(selectedClaim.status || "submitted")
                      .replaceAll("_", " ")
                      .toUpperCase()}
                  </h4>
                  <p>
                    Authoritative status stored in Supabase for this claim.
                  </p>
                </div>
              </div>

              <dl className="cw-detail-grid">
                <div>
                  <dt>Patient</dt>
                  <dd>{selectedClaim.patient_name}</dd>
                </div>
                <div>
                  <dt>Policy Number</dt>
                  <dd>{selectedClaim.policy_number || "-"}</dd>
                </div>
                <div>
                  <dt>Hospital</dt>
                  <dd>{selectedClaim.hospital_name}</dd>
                </div>
                <div>
                  <dt>Claimed Amount</dt>
                  <dd>{formatAmount(selectedClaim.claimed_amount)}</dd>
                </div>
                <div>
                  <dt>Diagnosis</dt>
                  <dd>{selectedClaim.diagnosis || "-"}</dd>
                </div>
                <div>
                  <dt>Procedure</dt>
                  <dd>{selectedClaim.procedure || "-"}</dd>
                </div>
              </dl>

              <div className="cw-report-section">
                <h4>Uploaded Documents ({documents.length})</h4>
                {documents.length === 0 ? (
                  <p className="cw-empty-note">
                    No documents uploaded for this claim yet.
                  </p>
                ) : (
                  <ul className="cw-bullet-list">
                    {documents.map((doc) => (
                      <li
                        key={doc.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "12px",
                          marginBottom: "6px",
                        }}
                      >
                        <span>
                          {doc.document_name} (
                          {doc.document_type.replaceAll("_", " ")})
                        </span>
                        <button
                          type="button"
                          className="cw-btn-secondary"
                          style={{ padding: "4px 10px", fontSize: "12px" }}
                          onClick={() => handleOpenDocument(doc.id)}
                        >
                          View PDF
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="cw-report-section">
                <h4>Missing Information Flags</h4>
                {missingInfo.length === 0 ? (
                  <p className="cw-kpi-note" style={{ color: "#047857" }}>
                    Core claim fields and documents are present.
                  </p>
                ) : (
                  <ul className="cw-bullet-list">
                    {missingInfo.map((flag) => (
                      <li key={flag}>{flag}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="cw-field">
                <label htmlFor="customer-email">Customer email for decision notice</label>
                <input
                  id="customer-email"
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="customer@example.com"
                  autoComplete="email"
                />
                <small>
                  Used for this notice. If left blank, ClaimWise uses the latest inbound email linked to the claim.
                </small>
              </div>

              <div className="cw-field">
                <label htmlFor="review-comment">
                  Reviewer Decision Comments
                </label>
                <textarea
                  id="review-comment"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Enter adjudication rationale or missing-document request..."
                />
              </div>

              <div className="cw-toolbar-controls">
                <button
                  type="button"
                  className="cw-btn cw-btn-approve"
                  disabled={submitting}
                  onClick={() => handleDecision("approved")}
                >
                  Approve Claim
                </button>
                <button
                  type="button"
                  className="cw-btn cw-btn-info"
                  disabled={submitting}
                  onClick={() => handleDecision("info_requested")}
                >
                  Request Info
                </button>
                <button
                  type="button"
                  className="cw-btn cw-btn-reject"
                  disabled={submitting}
                  onClick={() => handleDecision("rejected")}
                >
                  Reject Claim
                </button>
              </div>

              {actionNotice && (
                <p
                  role="status"
                  className={`cw-status cw-status-${actionNotice.type}`}
                  style={{ marginTop: 0 }}
                >
                  {actionNotice.text}
                </p>
              )}
            </div>
          )}
        </section>
      </div>

      <section className="cw-card">
        <div className="cw-card-head">
          <h2>
            Reviewer Decision History ({reviews.length})
          </h2>
        </div>
        {reviews.length === 0 ? (
          <p className="cw-empty-note">
            No review decisions recorded for the selected claim yet.
          </p>
        ) : (
          <div className="cw-table-wrap">
            <table className="cw-table">
              <thead>
                <tr>
                  <th>Reviewer</th>
                  <th>Decision</th>
                  <th>Comments</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {reviews.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.reviewer_name}</td>
                    <td>
                      <span
                        className={`cw-badge cw-badge-${
                          entry.final_decision === "partial"
                            ? "assessed"
                            : entry.final_decision
                        }`}
                      >
                        {entry.final_decision.replaceAll("_", " ").toUpperCase()}
                      </span>
                    </td>
                    <td>{entry.comments || "—"}</td>
                    <td>{new Date(entry.decision_date).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

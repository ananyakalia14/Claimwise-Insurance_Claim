"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AssessmentReport,
  type ParsedAssessment,
} from "@/components/assessment-report";
import type { ClaimRecord } from "@/types/claim";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

type TabKey =
  | "overview"
  | "documents"
  | "assessment"
  | "financial"
  | "communications"
  | "review_history";

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "documents", label: "Documents" },
  { key: "assessment", label: "Assessment" },
  { key: "financial", label: "Financial Breakdown" },
  { key: "communications", label: "Communications" },
  { key: "review_history", label: "Review History" },
];

interface AuditEntry {
  id: string;
  field: string;
  oldValue: string;
  newValue: string;
  timestamp: string;
}

interface ReviewerComment {
  id: string;
  author: string;
  comment: string;
  timestamp: string;
}

interface EditableFields {
  patient_name: string;
  patient_id: string;
  hospital_name: string;
  admission_date: string;
  discharge_date: string;
  diagnosis: string;
  procedure: string;
  claimed_amount: string;
}

function formatAmount(amount: number | string | null | undefined): string {
  const value = Number(amount);
  if (Number.isNaN(value)) return "-";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDate(isoString: string | null | undefined): string {
  if (!isoString) return "-";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return date.toLocaleString();
}

function toEditable(claim: ClaimRecord): EditableFields {
  return {
    patient_name: claim.patient_name || "",
    patient_id: claim.patient_id || "",
    hospital_name: claim.hospital_name || "",
    admission_date: claim.admission_date || "",
    discharge_date: claim.discharge_date || "",
    diagnosis: claim.diagnosis || "",
    procedure: claim.procedure || "",
    claimed_amount: String(claim.claimed_amount ?? ""),
  };
}

export function ClaimDetailView({ claimId }: { claimId: string }) {
  const [claim, setClaim] = useState<ClaimRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<EditableFields | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [auditTrail, setAuditTrail] = useState<AuditEntry[]>([]);

  const [comments, setComments] = useState<ReviewerComment[]>([]);
  const [commentInput, setCommentInput] = useState("");
  const [commNoteInput, setCommNoteInput] = useState("");
  const [assessmentText, setAssessmentText] = useState<string | undefined>(
    undefined
  );
  const [structuredAssessment, setStructuredAssessment] =
    useState<ParsedAssessment | null>(null);
  const [commLogs, setCommLogs] = useState<
    { id: string; message: string; timestamp: string }[]
  >([]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [response, actResponse, assessResponse] = await Promise.all([
          fetch(`${API_BASE}/api/claims/${claimId}`, {
            credentials: "include",
          }),
          fetch(`${API_BASE}/api/claims/${claimId}/activity`, {
            credentials: "include",
          }),
          fetch(`${API_BASE}/api/claims/${claimId}/assessments`, {
            credentials: "include",
          }),
        ]);
        const data = await response.json().catch(() => null);
        const actData = await actResponse.json().catch(() => null);
        const assessData = await assessResponse.json().catch(() => null);
        if (!active) return;

        if (!response.ok || !data || data.status !== "success") {
          setError(
            data?.message || `Failed to load claim (HTTP ${response.status}).`
          );
          return;
        }
        setClaim(data.claim);
        setDraft(toEditable(data.claim));

        const activities = (actData?.activity || []) as Array<{
          id: string;
          activity_type: string;
          description: string;
          created_at: string;
        }>;
        setCommLogs(
          activities
            .filter(
              (a) =>
                a.activity_type === "communication_note" ||
                a.activity_type === "email_sent"
            )
            .map((a) => ({
              id: a.id,
              message: a.description,
              timestamp: new Date(a.created_at).toLocaleString(),
            }))
        );
        const latestAssess = assessData?.assessments?.[0];
        if (latestAssess) {
          const aiResp = latestAssess.ai_response || {};
          if (typeof aiResp.raw_text === "string") {
            setAssessmentText(aiResp.raw_text);
          }
          if (aiResp.structured && typeof aiResp.structured === "object") {
            setStructuredAssessment(aiResp.structured as ParsedAssessment);
          } else if (typeof latestAssess.readiness_score === "number") {
            setStructuredAssessment({
              eligibility_score: Math.round((latestAssess.readiness_score / 10) * 100) / 100,
              ai_recommendation: latestAssess.recommendation || undefined,
            });
          }
        }

        setComments(
          activities
            .filter(
              (a) =>
                a.activity_type === "reviewer_comment" ||
                a.activity_type === "human_review"
            )
            .map((a) => ({
              id: a.id,
              author: "Reviewer",
              comment: a.description,
              timestamp: new Date(a.created_at).toLocaleString(),
            }))
        );
      } catch {
        if (active) {
          setError("Could not connect to the ClaimWise backend.");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [claimId]);

  const missingInfo = useMemo(() => {
    if (!claim) return [];
    const items: string[] = [];
    if (!claim.patient_id) items.push("Patient ID is not recorded.");
    if (!claim.admission_date) items.push("Admission date is missing.");
    if (!claim.discharge_date) items.push("Discharge date is missing.");
    if (!claim.diagnosis) items.push("Diagnosis has not been entered.");
    if (!claim.procedure) items.push("Procedure has not been entered.");
    items.push("No uploaded hospital bill or discharge documents linked yet.");
    return items;
  }, [claim]);

  const statusTimeline = useMemo(() => {
    if (!claim) return [];
    const entries = [
      {
        id: "created",
        title: "Claim Registered (SUBMITTED)",
        detail: `Claim ${claim.claim_reference} created for ${claim.patient_name}.`,
        timestamp: formatDate(claim.created_at),
      },
    ];
    if (auditTrail.length > 0) {
      entries.push({
        id: "corrections",
        title: `Extracted Fields Corrected (${auditTrail.length})`,
        detail: "Field corrections logged in session audit trail.",
        timestamp: auditTrail[0].timestamp,
      });
    }
    return entries;
  }, [claim, auditTrail]);

  function handleSaveCorrections(event: React.FormEvent) {
    event.preventDefault();
    if (!claim || !draft) return;

    const amount = Number(draft.claimed_amount);
    if (!draft.patient_name.trim() || !draft.hospital_name.trim()) {
      setEditError("Patient name and hospital name are required.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setEditError("Claimed amount must be greater than 0.");
      return;
    }
    if (
      draft.admission_date &&
      draft.discharge_date &&
      draft.discharge_date < draft.admission_date
    ) {
      setEditError("Discharge date cannot be earlier than admission date.");
      return;
    }

    setEditError(null);
    const now = new Date().toLocaleString();
    const fieldLabels: [keyof EditableFields, string][] = [
      ["patient_name", "Patient Name"],
      ["patient_id", "Patient ID"],
      ["hospital_name", "Hospital Name"],
      ["admission_date", "Admission Date"],
      ["discharge_date", "Discharge Date"],
      ["diagnosis", "Diagnosis"],
      ["procedure", "Procedure"],
      ["claimed_amount", "Claimed Amount"],
    ];

    const original = toEditable(claim);
    const newEntries: AuditEntry[] = [];

    for (const [key, label] of fieldLabels) {
      const oldVal = original[key].trim();
      const newVal = draft[key].trim();
      if (oldVal !== newVal) {
        newEntries.push({
          id: `${key}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          field: label,
          oldValue: oldVal || "(empty)",
          newValue: newVal || "(empty)",
          timestamp: now,
        });
      }
    }

    if (newEntries.length > 0) {
      setAuditTrail((prev) => [...newEntries, ...prev]);
      setClaim({
        ...claim,
        patient_name: draft.patient_name.trim(),
        patient_id: draft.patient_id.trim() || null,
        hospital_name: draft.hospital_name.trim(),
        admission_date: draft.admission_date || null,
        discharge_date: draft.discharge_date || null,
        diagnosis: draft.diagnosis.trim() || null,
        procedure: draft.procedure.trim() || null,
        claimed_amount: amount,
      });
    }

    setIsEditing(false);
  }

  async function handleAddComment(event: React.FormEvent) {
    event.preventDefault();
    const text = commentInput.trim();
    if (!text) return;
    try {
      const res = await fetch(`${API_BASE}/api/claims/${claimId}/activity`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          activity_type: "reviewer_comment",
          description: text,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.activity) {
        setComments((prev) => [
          {
            id: data.activity.id,
            author: "Reviewer",
            comment: data.activity.description,
            timestamp: new Date(data.activity.created_at).toLocaleString(),
          },
          ...prev,
        ]);
        setCommentInput("");
      }
    } catch {
      // Keep input on network error
    }
  }

  async function handleAddCommLog(event: React.FormEvent) {
    event.preventDefault();
    const text = commNoteInput.trim();
    if (!text) return;
    try {
      const res = await fetch(`${API_BASE}/api/claims/${claimId}/activity`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          activity_type: "communication_note",
          description: text,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.activity) {
        setCommLogs((prev) => [
          {
            id: data.activity.id,
            message: data.activity.description,
            timestamp: new Date(data.activity.created_at).toLocaleString(),
          },
          ...prev,
        ]);
        setCommNoteInput("");
      }
    } catch {
      // Keep input on network error
    }
  }

  if (loading) {
    return (
      <section className="cw-card">
        <p className="cw-status cw-status-loading" style={{ marginTop: 0 }}>
          Loading claim details...
        </p>
      </section>
    );
  }

  if (error || !claim || !draft) {
    return (
      <section className="cw-card">
        <div className="cw-accent-bar" />
        <h2>Claim Not Found</h2>
        <p className="cw-status cw-status-error">
          {error || "Unable to load claim record."}
        </p>
        <div style={{ marginTop: "16px" }}>
          <Link href="/claims" className="cw-btn-secondary">
            Back to Claims
          </Link>
        </div>
      </section>
    );
  }

  const statusValue = String(claim.status || "submitted").toLowerCase();

  return (
    <div className="cw-stack">
      {/* Header Card */}
      <section className="cw-card">
        <div className="cw-card-head">
          <div>
            <div className="cw-accent-bar" />
            <h2>{claim.claim_reference}</h2>
            <p className="cw-subtitle" style={{ margin: "4px 0 0" }}>
              {claim.patient_name} · {claim.hospital_name} · Submitted{" "}
              {formatDate(claim.created_at)}
            </p>
          </div>
          <div className="cw-toolbar-controls">
            <span className={`cw-badge cw-badge-${statusValue}`}>
              {statusValue.replaceAll("_", " ").toUpperCase()}
            </span>
            <Link href="/hospital-bill-assessment" className="cw-btn">
              Assess Hospital Bill
            </Link>
            <Link href="/claims" className="cw-btn-secondary">
              Back to Claims
            </Link>
          </div>
        </div>

        {/* 6 Workspace Tabs */}
        <nav className="cw-tabs" aria-label="Claim Detail Sections">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`cw-tab ${activeTab === tab.key ? "is-active" : ""}`}
              onClick={() => setActiveTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Tab 1: Overview */}
        {activeTab === "overview" && (
          <div className="cw-stack">
            <div className="cw-detail" style={{ marginTop: 0 }}>
              <div className="cw-detail-head">
                <h4>Patient, Hospital &amp; Extracted Fields</h4>
                <button
                  type="button"
                  className="cw-btn-secondary"
                  onClick={() => {
                    setDraft(toEditable(claim));
                    setEditError(null);
                    setIsEditing((prev) => !prev);
                  }}
                >
                  {isEditing ? "Cancel Edit" : "Correct Fields"}
                </button>
              </div>

              {isEditing ? (
                <form onSubmit={handleSaveCorrections} noValidate>
                  <div className="cw-form-grid">
                    <div className="cw-field">
                      <label htmlFor="edit-patient-name">Patient Name *</label>
                      <input
                        id="edit-patient-name"
                        className="cw-input"
                        value={draft.patient_name}
                        onChange={(e) =>
                          setDraft({ ...draft, patient_name: e.target.value })
                        }
                      />
                    </div>
                    <div className="cw-field">
                      <label htmlFor="edit-patient-id">Patient ID</label>
                      <input
                        id="edit-patient-id"
                        className="cw-input"
                        value={draft.patient_id}
                        onChange={(e) =>
                          setDraft({ ...draft, patient_id: e.target.value })
                        }
                      />
                    </div>
                    <div className="cw-field">
                      <label htmlFor="edit-hospital">Hospital Name *</label>
                      <input
                        id="edit-hospital"
                        className="cw-input"
                        value={draft.hospital_name}
                        onChange={(e) =>
                          setDraft({ ...draft, hospital_name: e.target.value })
                        }
                      />
                    </div>
                    <div className="cw-field">
                      <label htmlFor="edit-admission">Admission Date</label>
                      <input
                        id="edit-admission"
                        type="date"
                        className="cw-input"
                        value={draft.admission_date}
                        onChange={(e) =>
                          setDraft({ ...draft, admission_date: e.target.value })
                        }
                      />
                    </div>
                    <div className="cw-field">
                      <label htmlFor="edit-discharge">Discharge Date</label>
                      <input
                        id="edit-discharge"
                        type="date"
                        className="cw-input"
                        value={draft.discharge_date}
                        onChange={(e) =>
                          setDraft({ ...draft, discharge_date: e.target.value })
                        }
                      />
                    </div>
                    <div className="cw-field">
                      <label htmlFor="edit-amount">Claimed Amount *</label>
                      <input
                        id="edit-amount"
                        type="number"
                        step="0.01"
                        className="cw-input"
                        value={draft.claimed_amount}
                        onChange={(e) =>
                          setDraft({ ...draft, claimed_amount: e.target.value })
                        }
                      />
                    </div>
                    <div className="cw-field">
                      <label htmlFor="edit-diagnosis">Diagnosis</label>
                      <input
                        id="edit-diagnosis"
                        className="cw-input"
                        value={draft.diagnosis}
                        onChange={(e) =>
                          setDraft({ ...draft, diagnosis: e.target.value })
                        }
                      />
                    </div>
                    <div className="cw-field">
                      <label htmlFor="edit-procedure">Procedure</label>
                      <input
                        id="edit-procedure"
                        className="cw-input"
                        value={draft.procedure}
                        onChange={(e) =>
                          setDraft({ ...draft, procedure: e.target.value })
                        }
                      />
                    </div>
                  </div>
                  {editError && (
                    <p
                      className="cw-status cw-status-error"
                      style={{ marginBottom: "12px" }}
                    >
                      {editError}
                    </p>
                  )}
                  <button type="submit" className="cw-btn">
                    Save Corrections
                  </button>
                </form>
              ) : (
                <dl className="cw-detail-grid">
                  <div>
                    <dt>Patient Name</dt>
                    <dd>{claim.patient_name}</dd>
                  </div>
                  <div>
                    <dt>Patient ID</dt>
                    <dd>{claim.patient_id || "-"}</dd>
                  </div>
                  <div>
                    <dt>Hospital Name</dt>
                    <dd>{claim.hospital_name}</dd>
                  </div>
                  <div>
                    <dt>Admission Date</dt>
                    <dd>{claim.admission_date || "-"}</dd>
                  </div>
                  <div>
                    <dt>Discharge Date</dt>
                    <dd>{claim.discharge_date || "-"}</dd>
                  </div>
                  <div>
                    <dt>Claimed Amount</dt>
                    <dd>{formatAmount(claim.claimed_amount)}</dd>
                  </div>
                  <div>
                    <dt>Diagnosis</dt>
                    <dd>{claim.diagnosis || "-"}</dd>
                  </div>
                  <div>
                    <dt>Procedure</dt>
                    <dd>{claim.procedure || "-"}</dd>
                  </div>
                </dl>
              )}
            </div>

            <div className="cw-detail" style={{ marginTop: 0 }}>
              <div className="cw-detail-head">
                <h4>Policy Details</h4>
              </div>
              <dl className="cw-detail-grid">
                <div>
                  <dt>Policy Number</dt>
                  <dd>{claim.policy_number || "-"}</dd>
                </div>
                <div>
                  <dt>Insurer</dt>
                  <dd>{claim.insurer || "-"}</dd>
                </div>
                <div>
                  <dt>Product Name</dt>
                  <dd>{claim.product_name || "-"}</dd>
                </div>
                <div>
                  <dt>Sum Insured</dt>
                  <dd>
                    {claim.sum_insured !== null &&
                    claim.sum_insured !== undefined
                      ? formatAmount(claim.sum_insured)
                      : "-"}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="cw-dash-grid" style={{ marginBottom: 0 }}>
              <div className="cw-detail" style={{ marginTop: 0 }}>
                <div className="cw-detail-head">
                  <h4>Missing Information</h4>
                </div>
                {missingInfo.length === 0 ? (
                  <p className="cw-kpi-note">No missing fields detected.</p>
                ) : (
                  <ul className="cw-missing-list">
                    {missingInfo.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="cw-detail" style={{ marginTop: 0 }}>
                <div className="cw-detail-head">
                  <h4>Status Timeline</h4>
                </div>
                <ul className="cw-timeline">
                  {statusTimeline.map((item) => (
                    <li key={item.id} className="cw-timeline-item">
                      <strong>{item.title}</strong>
                      <span>
                        {item.detail} · {item.timestamp}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Documents */}
        {activeTab === "documents" && (
          <div className="cw-detail" style={{ marginTop: 0 }}>
            <div className="cw-detail-head">
              <h4>Uploaded Documents</h4>
              <Link href="/hospital-bill-assessment" className="cw-btn">
                Upload &amp; Assess PDF
              </Link>
            </div>
            <p className="cw-kpi-note">
              No documents are linked to {claim.claim_reference} yet. Document
              storage linking will be enabled when the backend document API is
              connected.
            </p>
          </div>
        )}

        {/* Tab 3: Assessment */}
        {activeTab === "assessment" && (
          <AssessmentReport
            assessmentText={assessmentText}
            structuredAssessment={structuredAssessment}
            knownClaimFacts={{
              "Claim Reference": claim.claim_reference,
              "Patient Name": claim.patient_name,
              "Policy Number": claim.policy_number || "-",
              Hospital: claim.hospital_name,
              Diagnosis: claim.diagnosis || "-",
              Procedure: claim.procedure || "-",
              "Claimed Amount": formatAmount(claim.claimed_amount),
            }}
          />
        )}

        {/* Tab 4: Financial Breakdown */}
        {activeTab === "financial" && (
          <div className="cw-detail" style={{ marginTop: 0 }}>
            <div className="cw-detail-head">
              <h4>Financial Breakdown</h4>
            </div>
            <dl className="cw-detail-grid">
              <div>
                <dt>Claimed Amount</dt>
                <dd>{formatAmount(claim.claimed_amount)}</dd>
              </div>
              <div>
                <dt>Policy Sum Insured</dt>
                <dd>
                  {claim.sum_insured !== null && claim.sum_insured !== undefined
                    ? formatAmount(claim.sum_insured)
                    : "-"}
                </dd>
              </div>
              <div>
                <dt>Non-Payable Deductions</dt>
                <dd>— (Pending assessment API)</dd>
              </div>
              <div>
                <dt>Authorised Amount</dt>
                <dd>— (Pending review API)</dd>
              </div>
            </dl>
          </div>
        )}

        {/* Tab 5: Communications */}
        {activeTab === "communications" && (
          <div className="cw-stack">
            <div className="cw-detail" style={{ marginTop: 0 }}>
              <div className="cw-detail-head">
                <h4>Claim Correspondence</h4>
              </div>
              <form
                onSubmit={handleAddCommLog}
                className="cw-toolbar-controls"
                style={{ marginBottom: "12px" }}
              >
                <input
                  type="text"
                  className="cw-input"
                  style={{ flex: 1, minWidth: "240px" }}
                  placeholder="Log an internal communication note..."
                  value={commNoteInput}
                  onChange={(e) => setCommNoteInput(e.target.value)}
                />
                <button type="submit" className="cw-btn">
                  Add Note
                </button>
              </form>
              {commLogs.length === 0 ? (
                <p className="cw-kpi-note">
                  No communications recorded for this claim yet.
                </p>
              ) : (
                <ul className="cw-activity-list">
                  {commLogs.map((log) => (
                    <li key={log.id} className="cw-activity-item">
                      <div>
                        <strong>Operator Note</strong>
                        <p>{log.message}</p>
                      </div>
                      <span className="cw-kpi-note">{log.timestamp}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* Tab 6: Review History */}
        {activeTab === "review_history" && (
          <div className="cw-stack">
            <div className="cw-detail" style={{ marginTop: 0 }}>
              <div className="cw-detail-head">
                <h4>Reviewer Comments</h4>
              </div>
              <form
                onSubmit={handleAddComment}
                className="cw-toolbar-controls"
                style={{ marginBottom: "12px" }}
              >
                <input
                  type="text"
                  className="cw-input"
                  style={{ flex: 1, minWidth: "240px" }}
                  placeholder="Add reviewer comment..."
                  value={commentInput}
                  onChange={(e) => setCommentInput(e.target.value)}
                />
                <button type="submit" className="cw-btn">
                  Post Comment
                </button>
              </form>
              {comments.length === 0 ? (
                <p className="cw-kpi-note">No reviewer comments recorded yet.</p>
              ) : (
                <ul className="cw-activity-list">
                  {comments.map((c) => (
                    <li key={c.id} className="cw-activity-item">
                      <div>
                        <strong>{c.author}</strong>
                        <p>{c.comment}</p>
                      </div>
                      <span className="cw-kpi-note">{c.timestamp}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="cw-detail" style={{ marginTop: 0 }}>
              <div className="cw-detail-head">
                <h4>Field Correction Audit Trail</h4>
              </div>
              {auditTrail.length === 0 ? (
                <p className="cw-kpi-note">
                  No field corrections made in this session.
                </p>
              ) : (
                <ul className="cw-activity-list">
                  {auditTrail.map((entry) => (
                    <li key={entry.id} className="cw-activity-item">
                      <div>
                        <strong>{entry.field} updated</strong>
                        <p>
                          {entry.oldValue} → {entry.newValue}
                        </p>
                      </div>
                      <span className="cw-kpi-note">{entry.timestamp}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

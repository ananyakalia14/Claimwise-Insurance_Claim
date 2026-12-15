"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ClaimCreatePayload, ClaimRecord } from "@/types/claim";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";
const PAGE_SIZE = 10;

type StatusType = "loading" | "error" | "success";
type SortField =
  | "claim_reference"
  | "patient_name"
  | "claimed_amount"
  | "created_at"
  | "status";
type SortDirection = "asc" | "desc";

interface FormState {
  patient_name: string;
  patient_id: string;
  policy_number: string;
  hospital_name: string;
  admission_date: string;
  discharge_date: string;
  diagnosis: string;
  procedure: string;
  claimed_amount: string;
}

const INITIAL_FORM: FormState = {
  patient_name: "",
  patient_id: "",
  policy_number: "",
  hospital_name: "",
  admission_date: "",
  discharge_date: "",
  diagnosis: "",
  procedure: "",
  claimed_amount: "",
};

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
  return date.toLocaleDateString();
}

function validateClaimPayload(payload: ClaimCreatePayload): string | null {
  if (!payload.patient_name) return "Patient name is required.";
  if (!payload.policy_number) return "Policy number is required.";
  if (!payload.hospital_name) return "Hospital name is required.";
  if (!Number.isFinite(payload.claimed_amount) || payload.claimed_amount <= 0) {
    return "Claimed amount must be greater than 0.";
  }
  if (
    payload.admission_date &&
    payload.discharge_date &&
    payload.discharge_date < payload.admission_date
  ) {
    return "Discharge date cannot be earlier than admission date.";
  }
  return null;
}

export function ClaimsManagement() {
  const router = useRouter();
  const [showNewForm, setShowNewForm] = useState(false);
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formStatus, setFormStatus] = useState<{
    text: string;
    type: StatusType;
  } | null>(null);

  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const [sortField, setSortField] = useState<SortField>("created_at");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [currentPage, setCurrentPage] = useState(1);

  const loadClaims = useCallback(async () => {
    setListError(null);
    const params = new URLSearchParams();
    if (statusFilter && statusFilter !== "all") {
      params.set("status", statusFilter);
    }
    if (search.trim()) {
      params.set("search", search.trim());
    }

    const query = params.toString();
    const url = `${API_BASE}/api/claims${query ? `?${query}` : ""}`;

    try {
      const response = await fetch(url);
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "success") {
        setListError(
          data?.message || `Failed to load claims (HTTP ${response.status}).`
        );
        return;
      }
      setClaims(data.claims || []);
    } catch {
      setListError("Could not connect to the ClaimWise backend.");
    } finally {
      setLoadingList(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadClaims();
    }, 250);
    return () => clearTimeout(timer);
  }, [loadClaims]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, sortField, sortDir]);

  const sortedClaims = useMemo(() => {
    const copy = [...claims];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortField === "claimed_amount") {
        cmp = Number(a.claimed_amount) - Number(b.claimed_amount);
      } else if (sortField === "created_at") {
        cmp =
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      } else {
        const av = String(a[sortField] || "").toLowerCase();
        const bv = String(b[sortField] || "").toLowerCase();
        cmp = av.localeCompare(bv);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [claims, sortField, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedClaims.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedClaims = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return sortedClaims.slice(start, start + PAGE_SIZE);
  }, [sortedClaims, safePage]);

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "created_at" ? "desc" : "asc");
    }
  }

  function sortIndicator(field: SortField) {
    if (sortField !== field) return "";
    return sortDir === "asc" ? "↑" : "↓";
  }

  async function handleClaimSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const optional = (val: string) => {
      const trimmed = val.trim();
      return trimmed || null;
    };

    const payload: ClaimCreatePayload = {
      patient_name: form.patient_name.trim(),
      patient_id: optional(form.patient_id),
      policy_number: form.policy_number.trim(),
      hospital_name: form.hospital_name.trim(),
      admission_date: optional(form.admission_date),
      discharge_date: optional(form.discharge_date),
      diagnosis: optional(form.diagnosis),
      procedure: optional(form.procedure),
      claimed_amount: Number(form.claimed_amount),
    };

    const validationError = validateClaimPayload(payload);
    if (validationError) {
      setFormStatus({ text: validationError, type: "error" });
      return;
    }

    setSubmitting(true);
    setFormStatus({ text: "Registering claim...", type: "loading" });

    try {
      const response = await fetch(`${API_BASE}/api/claims`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => null);

      if (!response.ok || !data || data.status !== "success") {
        const errorMsg =
          data?.message ||
          (Array.isArray(data?.detail) && data.detail[0]?.msg) ||
          `Failed to register claim (HTTP ${response.status}).`;
        setFormStatus({ text: errorMsg, type: "error" });
        return;
      }

      const ref = data.claim?.claim_reference || "";
      setFormStatus({
        text: `Claim registered successfully. Reference: ${ref}`,
        type: "success",
      });
      setForm(INITIAL_FORM);
      await loadClaims();
    } catch {
      setFormStatus({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  function updateField(field: keyof FormState, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  const startIndex = sortedClaims.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const endIndex = Math.min(safePage * PAGE_SIZE, sortedClaims.length);

  return (
    <section className="cw-card">
      <div className="cw-card-head">
        <div>
          <h2>Claims Register</h2>
          <p className="cw-subtitle" style={{ margin: "4px 0 0" }}>
            Search, filter, sort, and register insurance claims.
          </p>
        </div>
        <button
          type="button"
          className={showNewForm ? "cw-btn-secondary" : "cw-btn"}
          onClick={() => setShowNewForm((prev) => !prev)}
        >
          {showNewForm ? "Close Form" : "+ New Claim"}
        </button>
      </div>

      {showNewForm && (
        <>
          <div style={{ marginTop: "18px" }}>
            <h3>Register New Claim</h3>
            <form onSubmit={handleClaimSubmit} noValidate>
              <div className="cw-form-grid">
                <div className="cw-field">
                  <label htmlFor="patient-name">Patient Name *</label>
                  <input
                    id="patient-name"
                    type="text"
                    required
                    className="cw-input"
                    value={form.patient_name}
                    onChange={(e) =>
                      updateField("patient_name", e.target.value)
                    }
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="patient-id">Patient ID</label>
                  <input
                    id="patient-id"
                    type="text"
                    className="cw-input"
                    value={form.patient_id}
                    onChange={(e) => updateField("patient_id", e.target.value)}
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="policy-number">Policy Number *</label>
                  <input
                    id="policy-number"
                    type="text"
                    required
                    className="cw-input"
                    value={form.policy_number}
                    onChange={(e) =>
                      updateField("policy_number", e.target.value)
                    }
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="hospital-name">Hospital Name *</label>
                  <input
                    id="hospital-name"
                    type="text"
                    required
                    className="cw-input"
                    value={form.hospital_name}
                    onChange={(e) =>
                      updateField("hospital_name", e.target.value)
                    }
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="admission-date">Admission Date</label>
                  <input
                    id="admission-date"
                    type="date"
                    className="cw-input"
                    value={form.admission_date}
                    onChange={(e) =>
                      updateField("admission_date", e.target.value)
                    }
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="discharge-date">Discharge Date</label>
                  <input
                    id="discharge-date"
                    type="date"
                    className="cw-input"
                    value={form.discharge_date}
                    onChange={(e) =>
                      updateField("discharge_date", e.target.value)
                    }
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="diagnosis">Diagnosis</label>
                  <input
                    id="diagnosis"
                    type="text"
                    className="cw-input"
                    value={form.diagnosis}
                    onChange={(e) => updateField("diagnosis", e.target.value)}
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="procedure">Procedure</label>
                  <input
                    id="procedure"
                    type="text"
                    className="cw-input"
                    value={form.procedure}
                    onChange={(e) => updateField("procedure", e.target.value)}
                  />
                </div>

                <div className="cw-field">
                  <label htmlFor="claimed-amount">Claimed Amount *</label>
                  <input
                    id="claimed-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    className="cw-input"
                    value={form.claimed_amount}
                    onChange={(e) =>
                      updateField("claimed_amount", e.target.value)
                    }
                  />
                </div>
              </div>

              <button type="submit" disabled={submitting} className="cw-btn">
                {submitting ? "Submitting..." : "Submit Claim"}
              </button>
            </form>

            {formStatus && (
              <p
                role="status"
                className={`cw-status cw-status-${formStatus.type}`}
              >
                {formStatus.text}
              </p>
            )}
          </div>

          <hr className="cw-divider" />
        </>
      )}

      <div style={{ marginTop: "16px" }}>
        <div className="cw-toolbar">
          <h3>All Claims</h3>
          <div className="cw-toolbar-controls">
            <input
              type="search"
              placeholder="Search patient or claim ref..."
              aria-label="Search claims"
              className="cw-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label="Filter by status"
              className="cw-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All Statuses</option>
              <option value="submitted">SUBMITTED</option>
              <option value="under_review">UNDER REVIEW</option>
              <option value="assessed">ASSESSED</option>
              <option value="approved">APPROVED</option>
              <option value="rejected">REJECTED</option>
              <option value="info_requested">INFO REQUESTED</option>
            </select>
            <button
              type="button"
              onClick={loadClaims}
              className="cw-btn-secondary"
            >
              Refresh
            </button>
          </div>
        </div>

        {listError && (
          <p role="status" className="cw-status cw-status-error">
            {listError}
          </p>
        )}

        <div className="cw-table-wrap">
          <table className="cw-table">
            <thead>
              <tr>
                <th>
                  <button
                    type="button"
                    className="cw-sort-btn"
                    onClick={() => toggleSort("claim_reference")}
                  >
                    Claim Reference {sortIndicator("claim_reference")}
                  </button>
                </th>
                <th>
                  <button
                    type="button"
                    className="cw-sort-btn"
                    onClick={() => toggleSort("patient_name")}
                  >
                    Patient Name {sortIndicator("patient_name")}
                  </button>
                </th>
                <th>Policy Number</th>
                <th>Hospital</th>
                <th className="cw-num">
                  <button
                    type="button"
                    className="cw-sort-btn"
                    onClick={() => toggleSort("claimed_amount")}
                  >
                    Claimed Amount {sortIndicator("claimed_amount")}
                  </button>
                </th>
                <th>
                  <button
                    type="button"
                    className="cw-sort-btn"
                    onClick={() => toggleSort("created_at")}
                  >
                    Submission Date {sortIndicator("created_at")}
                  </button>
                </th>
                <th>
                  <button
                    type="button"
                    className="cw-sort-btn"
                    onClick={() => toggleSort("status")}
                  >
                    Status {sortIndicator("status")}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {loadingList ? (
                <tr>
                  <td colSpan={7} className="cw-empty-cell">
                    Loading claims...
                  </td>
                </tr>
              ) : paginatedClaims.length === 0 ? (
                <tr>
                  <td colSpan={7} className="cw-empty-cell">
                    No claims found.
                  </td>
                </tr>
              ) : (
                paginatedClaims.map((claim) => {
                  const statusValue = String(
                    claim.status || "submitted"
                  ).toLowerCase();
                  return (
                    <tr
                      key={claim.id}
                      onClick={() => router.push(`/claims/${claim.id}`)}
                      className="cw-row-clickable"
                    >
                      <td className="cw-ref-cell">
                        <Link
                          href={`/claims/${claim.id}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {claim.claim_reference}
                        </Link>
                      </td>
                      <td>{claim.patient_name}</td>
                      <td>{claim.policy_number || "-"}</td>
                      <td>{claim.hospital_name}</td>
                      <td className="cw-num">
                        {formatAmount(claim.claimed_amount)}
                      </td>
                      <td>{formatDate(claim.created_at)}</td>
                      <td>
                        <span className={`cw-badge cw-badge-${statusValue}`}>
                          {statusValue.replaceAll("_", " ").toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="cw-pagination">
          <span>
            Showing {startIndex}–{endIndex} of {sortedClaims.length} claim(s)
          </span>
          <div className="cw-pagination-controls">
            <button
              type="button"
              className="cw-btn-secondary"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span>
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              className="cw-btn-secondary"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FileText, Upload } from "lucide-react";
import {
  AssessmentReport,
  type ParsedAssessment,
} from "@/components/assessment-report";
import type { ClaimRecord } from "@/types/claim";

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

type StatusType = "loading" | "error" | "success";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function validateSelectedFile(file: File | null): string | null {
  if (!file) {
    return "Please select a hospital bill PDF.";
  }
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    return "Only PDF files are allowed.";
  }
  if (file.type && file.type !== "application/pdf") {
    return "Invalid file type. Please select a PDF file.";
  }
  if (file.size === 0) {
    return "The selected PDF file is empty.";
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return "PDF file exceeds the 20 MB size limit.";
  }
  return null;
}

export function BillAssessment() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ text: string; type: StatusType } | null>(
    null
  );
  const [assessment, setAssessment] = useState<string>("");
  const [structuredAssessment, setStructuredAssessment] =
    useState<ParsedAssessment | null>(null);
  const [assessedFileName, setAssessedFileName] = useState<string>("");
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [selectedClaimId, setSelectedClaimId] = useState<string>("");
  const [forwardedClaimId, setForwardedClaimId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch(`${API_BASE}/api/claims`, { credentials: "include" })
      .then((res) => res.json().catch(() => null))
      .then((data) => {
        if (data?.status === "success" && Array.isArray(data.claims)) {
          setClaims(data.claims);
        }
      })
      .catch(() => {});
  }, []);

  function handleFileSelection(file: File | null) {
    setAssessment("");
    setStructuredAssessment(null);
    setAssessedFileName("");
    setForwardedClaimId(null);
    setCopied(false);

    if (!file) {
      setSelectedFile(null);
      setStatus(null);
      return;
    }

    const validationError = validateSelectedFile(file);
    if (validationError) {
      setSelectedFile(null);
      setStatus({ text: validationError, type: "error" });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setSelectedFile(file);
    setStatus(null);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const droppedFile = event.dataTransfer.files?.[0] ?? null;
    handleFileSelection(droppedFile);
  }

  function handleClearFile() {
    setSelectedFile(null);
    setStatus(null);
    setAssessment("");
    setStructuredAssessment(null);
    setAssessedFileName("");
    setForwardedClaimId(null);
    setCopied(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAssessment("");
    setStructuredAssessment(null);
    setAssessedFileName("");
    setForwardedClaimId(null);
    setCopied(false);

    const validationError = validateSelectedFile(selectedFile);
    if (validationError || !selectedFile) {
      setStatus({
        text: validationError || "Please select a hospital bill PDF.",
        type: "error",
      });
      return;
    }

    const formData = new FormData();
    formData.append("file", selectedFile);
    if (selectedClaimId) {
      formData.append("claim_id", selectedClaimId);
    }

    setSubmitting(true);
    setStatus({
      text: "Uploading document and running claim assessment...",
      type: "loading",
    });

    try {
      const response = await fetch(`${API_BASE}/api/assess`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const data = await response.json().catch(() => null);

      if (!response.ok || !data || data.status !== "success") {
        setStatus({
          text:
            data?.message ||
            `Failed to assess the claim (HTTP ${response.status}).`,
          type: "error",
        });
        return;
      }

      setStatus({
        text: data.message || "Claim assessment completed.",
        type: "success",
      });
      setAssessedFileName(selectedFile.name);
      setAssessment(data.assessment || "");
      setStructuredAssessment(data.structured_assessment ?? null);
      setForwardedClaimId(data.forwarded_claim_id ?? null);
    } catch {
      setStatus({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyReport() {
    if (!assessment) return;
    try {
      await navigator.clipboard.writeText(assessment);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="cw-stack">
      <section className="cw-card">
        <div className="cw-accent-bar" />
        <h2>Hospital Bill Document Processing</h2>
        <p className="cw-subtitle">
          Upload a hospital bill PDF to run automated document extraction and
          claim assessment.
        </p>

        <form onSubmit={handleSubmit} className="cw-assess-form" noValidate>
          <div className="cw-field" style={{ marginBottom: "4px" }}>
            <label htmlFor="assess-claim-select">
              Link &amp; Forward Assessed Bill PDF to Claim (Human Review Queue)
            </label>
            <select
              id="assess-claim-select"
              className="cw-select"
              value={selectedClaimId}
              onChange={(e) => setSelectedClaimId(e.target.value)}
            >
              <option value="">
                Auto-create New Claim &amp; Forward to Human Review Queue
              </option>
              {claims.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.claim_reference} — {c.patient_name} ({c.hospital_name}) [
                  {String(c.status || "submitted").toUpperCase()}]
                </option>
              ))}
            </select>
          </div>

          <div
            className={`cw-dropzone ${isDragging ? "is-dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <input
              ref={fileInputRef}
              id="bill-file"
              type="file"
              accept=".pdf,application/pdf"
              aria-label="Upload Hospital Bill PDF"
              onChange={(e) =>
                handleFileSelection(e.target.files?.[0] ?? null)
              }
            />
            <span className="cw-dropzone-icon">
              <Upload size={18} />
            </span>
            <strong>Drop hospital bill PDF here, or click to browse</strong>
            <span>PDF documents only · Maximum file size 20 MB</span>
          </div>

          {selectedFile && (
            <div className="cw-doc-meta">
              <div className="cw-doc-meta-info">
                <FileText size={20} color="#0284c7" />
                <div>
                  <strong>{selectedFile.name}</strong>
                  <span>
                    {formatFileSize(selectedFile.size)} ·{" "}
                    {selectedFile.type || "application/pdf"} · Ready for
                    assessment
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="cw-btn-secondary"
                onClick={handleClearFile}
                disabled={submitting}
              >
                Remove
              </button>
            </div>
          )}

          <div className="cw-assess-actions">
            <button
              type="submit"
              disabled={submitting || !selectedFile}
              className="cw-btn"
            >
              {submitting ? "Processing Document..." : "Assess Claim"}
            </button>
            {status && (
              <span
                className={`cw-badge ${
                  status.type === "loading"
                    ? "cw-badge-under_review"
                    : status.type === "error"
                      ? "cw-badge-rejected"
                      : "cw-badge-approved"
                }`}
              >
                {status.type === "loading"
                  ? "PROCESSING"
                  : status.type === "error"
                    ? "FAILED"
                    : "COMPLETED"}
              </span>
            )}
            {forwardedClaimId && (
              <Link
                href={`/reviews?claimId=${forwardedClaimId}`}
                className="cw-btn-secondary"
              >
                Open in Human Reviews →
              </Link>
            )}
          </div>
        </form>

        {status && (
          <p role="status" className={`cw-status cw-status-${status.type}`}>
            {status.text}
          </p>
        )}
      </section>

      {assessment && (
        <AssessmentReport
          assessmentText={assessment}
          structuredAssessment={structuredAssessment}
          sourceDocument={assessedFileName}
        />
      )}
    </div>
  );
}

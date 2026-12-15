"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Download, Eye, FileText, Mail, Send, X } from "lucide-react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

type EnquiryCategory =
  | "New Claim"
  | "Additional Documents"
  | "Status Enquiry"
  | "Missing Information Response"
  | "General Enquiry";

interface CommunicationRecord {
  id: string;
  claim_id: string | null;
  claim_reference: string | null;
  recipient_email: string;
  sender_email: string;
  customer_name: string | null;
  subject: string;
  body: string;
  category: string;
  direction: string;
  processing_status: string;
  provider_message_id: string | null;
  created_at: string;
}

interface EmailAttachment {
  id: string;
  filename: string;
  content_type: string;
  size: number;
}

function formatFileSize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

const CATEGORIES: ("All" | EnquiryCategory)[] = [
  "All",
  "New Claim",
  "Additional Documents",
  "Status Enquiry",
  "Missing Information Response",
  "General Enquiry",
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export function CommunicationsInbox() {
  const [items, setItems] = useState<CommunicationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDirection, setSelectedDirection] = useState<
    "all" | "inbound" | "outbound"
  >("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailBody, setDetailBody] = useState<string>("");
  const [attachments, setAttachments] = useState<EmailAttachment[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewName, setPreviewName] = useState<string>("");
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [processMsg, setProcessMsg] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const [showCompose, setShowCompose] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const [recipientEmail, setRecipientEmail] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [claimReference, setClaimReference] = useState("");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<EnquiryCategory>("Status Enquiry");
  const [body, setBody] = useState("");

  const loadCommunications = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_BASE}/api/communications`, {
        credentials: "include",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "success") {
        setError(
          data?.message ||
            `Failed to load communications (HTTP ${response.status}).`
        );
        return;
      }
      const list: CommunicationRecord[] = data.communications || [];
      setItems(list);
      setSelectedId((prev) =>
        prev && list.some((i) => i.id === prev) ? prev : list[0]?.id ?? null
      );
    } catch {
      setError("Could not connect to the ClaimWise backend.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCommunications();
  }, [loadCommunications]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (
        selectedDirection !== "all" &&
        item.direction.toLowerCase() !== selectedDirection
      ) {
        return false;
      }
      if (!q) return true;
      async function handleProcessWithAgentiqx(commId: string) {
    setProcessingId(commId);
    setProcessMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/communications/${commId}/process`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setProcessMsg({
          text: data?.message || `Failed to process email (HTTP ${res.status}).`,
          type: "error",
        });
        return;
      }
      setProcessMsg({
        text: `Processed via AgentiQX and forwarded to Human Reviews (${data.claim_reference || "Claim Created"}).`,
        type: "success",
      });
      await loadCommunications();
    } catch {
      setProcessMsg({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setProcessingId(null);
    }
  }

  return (
        item.subject.toLowerCase().includes(q) ||
        item.recipient_email.toLowerCase().includes(q) ||
        item.sender_email.toLowerCase().includes(q) ||
        (item.customer_name || "").toLowerCase().includes(q) ||
        (item.claim_reference || "").toLowerCase().includes(q)
      );
    });
  }, [items, selectedDirection, search]);

  const selectedItem =
    filteredItems.find((item) => item.id === selectedId) ||
    filteredItems[0] ||
    null;

  useEffect(() => {
    setPreviewUrl(null);
    setPreviewName("");
    if (!selectedItem?.id) {
      setDetailBody("");
      setAttachments([]);
      return;
    }
    let active = true;
    setLoadingDetail(true);
    setDetailBody(selectedItem.body || "");
    setAttachments([]);

    fetch(`${API_BASE}/api/communications/${selectedItem.id}/detail`, {
      credentials: "include",
    })
      .then((res) => res.json().catch(() => null))
      .then((data) => {
        if (!active || !data || data.status !== "success") return;
        if (typeof data.body === "string") {
          setDetailBody(data.body);
        }
        setAttachments(Array.isArray(data.attachments) ? data.attachments : []);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    async function handleProcessWithAgentiqx(commId: string) {
    setProcessingId(commId);
    setProcessMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/communications/${commId}/process`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setProcessMsg({
          text: data?.message || `Failed to process email (HTTP ${res.status}).`,
          type: "error",
        });
        return;
      }
      setProcessMsg({
        text: `Processed via AgentiQX and forwarded to Human Reviews (${data.claim_reference || "Claim Created"}).`,
        type: "success",
      });
      await loadCommunications();
    } catch {
      setProcessMsg({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setProcessingId(null);
    }
  }

  return () => {
      active = false;
    };
  }, [selectedItem?.id]);

  async function handleSendEmail(e: React.FormEvent) {
    e.preventDefault();
    setSendFeedback(null);
    setSending(true);
    try {
      const response = await fetch(`${API_BASE}/api/communications/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          recipient_email: recipientEmail,
          customer_name: customerName || null,
          claim_reference: claimReference || null,
          subject,
          category,
          body,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "success") {
        setSendFeedback({
          text: data?.message || `Failed to send email (HTTP ${response.status}).`,
          type: "error",
        });
        return;
      }

      setSendFeedback({
        text: "Email sent via Resend and logged to PostgreSQL.",
        type: "success",
      });
      setRecipientEmail("");
      setCustomerName("");
      setClaimReference("");
      setSubject("");
      setBody("");
      setShowCompose(false);
      await loadCommunications();
    } catch {
      setSendFeedback({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setSending(false);
    }
  }

  async function handleProcessWithAgentiqx(commId: string) {
    setProcessingId(commId);
    setProcessMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/communications/${commId}/process`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setProcessMsg({
          text: data?.message || `Failed to process email (HTTP ${res.status}).`,
          type: "error",
        });
        return;
      }
      setProcessMsg({
        text: `Processed via AgentiQX and forwarded to Human Reviews (${data.claim_reference || "Claim Created"}).`,
        type: "success",
      });
      await loadCommunications();
    } catch {
      setProcessMsg({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setProcessingId(null);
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
            onClick={() => setShowCompose((prev) => !prev)}
          >
            <Mail size={16} style={{ marginRight: 6 }} />
            {showCompose ? "Close Composer" : "Compose Email"}
          </button>
          <button
            type="button"
            className="cw-btn-secondary"
            onClick={loadCommunications}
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
      {sendFeedback && (
        <p role="status" className={`cw-status cw-status-${sendFeedback.type}`}>
          {sendFeedback.text}
        </p>
      )}

      {showCompose && (
        <section className="cw-card">
          <div className="cw-accent-bar" />
          <h2>Send Email via Resend</h2>
          <form onSubmit={handleSendEmail} className="cw-form-grid">
            <div className="cw-field">
              <label htmlFor="comm-to">Recipient Email *</label>
              <input
                id="comm-to"
                type="email"
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="patient@example.com"
                required
              />
            </div>
            <div className="cw-field">
              <label htmlFor="comm-name">Customer / Patient Name</label>
              <input
                id="comm-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Jane Doe"
              />
            </div>
            <div className="cw-field">
              <label htmlFor="comm-ref">Claim Reference (optional)</label>
              <input
                id="comm-ref"
                type="text"
                value={claimReference}
                onChange={(e) => setClaimReference(e.target.value)}
                placeholder="CLM-DEMO-2026-0001"
              />
            </div>
            <div className="cw-field">
              <label htmlFor="comm-cat">Category</label>
              <select
                id="comm-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as EnquiryCategory)}
              >
                {CATEGORIES.filter((c) => c !== "All").map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="cw-field cw-field-full">
              <label htmlFor="comm-subject">Subject *</label>
              <input
                id="comm-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Claim status update / Document request"
                required
              />
            </div>
            <div className="cw-field cw-field-full">
              <label htmlFor="comm-body">Message *</label>
              <textarea
                id="comm-body"
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write the email message to send via Resend..."
                required
              />
            </div>
            <div className="cw-field cw-field-full">
              <button type="submit" className="cw-btn" disabled={sending}>
                <Send size={15} style={{ marginRight: 6 }} />
                {sending ? "Sending..." : "Send Email"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="cw-card" style={{ padding: "16px 20px" }}>
        <div className="cw-toolbar" style={{ marginBottom: 0 }}>
          <div className="cw-tabs">
            {(
              [
                { key: "all", label: "All Emails" },
                { key: "inbound", label: "Inbound (Received)" },
                { key: "outbound", label: "Outbound (Sent)" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                className={`cw-tab ${selectedDirection === tab.key ? "is-active" : ""}`}
                onClick={() => setSelectedDirection(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="cw-input"
            placeholder="Search email, customer, ref..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search communications"
          />
        </div>
      </section>

      <div className="cw-inbox-grid">
        <section className="cw-card" style={{ padding: "14px" }}>
          <h3 style={{ margin: "0 6px 12px" }}>
            Communications ({filteredItems.length})
          </h3>
          {filteredItems.length === 0 ? (
            <p className="cw-empty-note" style={{ padding: "8px 6px" }}>
              {loading
                ? "Loading communications..."
                : "No emails logged yet. Click Compose Email to send one via Resend."}
            </p>
          ) : (
            <div className="cw-inbox-list">
              {filteredItems.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                async function handleProcessWithAgentiqx(commId: string) {
    setProcessingId(commId);
    setProcessMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/communications/${commId}/process`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setProcessMsg({
          text: data?.message || `Failed to process email (HTTP ${res.status}).`,
          type: "error",
        });
        return;
      }
      setProcessMsg({
        text: `Processed via AgentiQX and forwarded to Human Reviews (${data.claim_reference || "Claim Created"}).`,
        type: "success",
      });
      await loadCommunications();
    } catch {
      setProcessMsg({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setProcessingId(null);
    }
  }

  return (
                  <button
                    key={item.id}
                    type="button"
                    className={`cw-inbox-item ${isSelected ? "is-selected" : ""}`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <div className="cw-inbox-item-top">
                      <strong>
                        {item.customer_name ||
                          (item.direction === "inbound"
                            ? item.sender_email
                            : item.recipient_email)}
                      </strong>
                      <span className="cw-kpi-note" style={{ marginTop: 0 }}>
                        {formatDateTime(item.created_at)}
                      </span>
                    </div>
                    <div className="cw-inbox-subject">{item.subject}</div>
                    <div
                      className="cw-toolbar-controls"
                      style={{ marginTop: "6px" }}
                    >
                      <span
                        className={`cw-badge ${
                          item.direction === "inbound"
                            ? "cw-badge-submitted"
                            : "cw-badge-assessed"
                        }`}
                      >
                        {item.direction.toUpperCase()}
                      </span>
                      <span className="cw-badge cw-badge-approved">
                        {item.processing_status.toUpperCase()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="cw-card">
          {!selectedItem ? (
            <p className="cw-empty-note">
              Select a communication to inspect its details.
            </p>
          ) : (
            <div className="cw-stack" style={{ gap: "18px" }}>
              <div>
                <div
                  className="cw-toolbar-controls"
                  style={{
                    marginBottom: "8px",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                  }}
                >
                  <div className="cw-toolbar-controls">
                    <span className="cw-badge cw-badge-assessed">
                      {selectedItem.category}
                    </span>
                    <span className="cw-badge cw-badge-approved">
                      {selectedItem.processing_status.toUpperCase()}
                    </span>
                    {selectedItem.provider_message_id && (
                      <span className="cw-kpi-note" style={{ marginTop: 0 }}>
                        Resend ID: {selectedItem.provider_message_id}
                      </span>
                    )}
                  </div>

                  <div className="cw-toolbar-controls">
                    {selectedItem.claim_id ? (
                      <Link
                        href={`/reviews?claimId=${selectedItem.claim_id}`}
                        className="cw-btn"
                        style={{ padding: "8px 14px", fontSize: "13px" }}
                      >
                        Open in Human Reviews →
                      </Link>
                    ) : (
                      selectedItem.direction === "inbound" &&
                      attachments.length > 0 && (
                        <button
                          type="button"
                          className="cw-btn"
                          style={{ padding: "8px 14px", fontSize: "13px" }}
                          disabled={processingId === selectedItem.id}
                          onClick={() =>
                            handleProcessWithAgentiqx(selectedItem.id)
                          }
                        >
                          {processingId === selectedItem.id
                            ? "Running AgentiQX..."
                            : "Run AgentiQX & Forward to Review"}
                        </button>
                      )
                    )}
                  </div>
                </div>
                <h2 style={{ margin: 0 }}>{selectedItem.subject}</h2>
                {processMsg && (
                  <p
                    role="status"
                    className={`cw-status cw-status-${processMsg.type}`}
                    style={{ marginTop: "10px", marginBottom: 0 }}
                  >
                    {processMsg.text}
                  </p>
                )}
              </div>

              <dl className="cw-detail-grid">
                <div>
                  <dt>From</dt>
                  <dd>{selectedItem.sender_email}</dd>
                </div>
                <div>
                  <dt>To</dt>
                  <dd>{selectedItem.recipient_email}</dd>
                </div>
                <div>
                  <dt>Customer</dt>
                  <dd>{selectedItem.customer_name || "-"}</dd>
                </div>
                <div>
                  <dt>Linked Claim</dt>
                  <dd>
                    {selectedItem.claim_id && selectedItem.claim_reference ? (
                      <Link href={`/claims/${selectedItem.claim_id}`}>
                        {selectedItem.claim_reference}
                      </Link>
                    ) : (
                      selectedItem.claim_reference || "Not linked"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Timestamp</dt>
                  <dd>{formatDateTime(selectedItem.created_at)}</dd>
                </div>
              </dl>

              <div className="cw-report-section">
                <h4>Message Body</h4>
                <pre className="cw-email-body">
                  {loadingDetail && !detailBody
                    ? "Loading message..."
                    : detailBody || "(No text body)"}
                </pre>
              </div>

              {attachments.length > 0 && (
                <div className="cw-report-section">
                  <h4>Attachments ({attachments.length})</h4>
                  <ul className="cw-attachment-list">
                    {attachments.map((att) => {
                      const viewUrl = `${API_BASE}/api/communications/${selectedItem.id}/attachments/${att.id}/view`;
                      const downloadUrl = `${viewUrl}?download=true`;
                      async function handleProcessWithAgentiqx(commId: string) {
    setProcessingId(commId);
    setProcessMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/communications/${commId}/process`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "success") {
        setProcessMsg({
          text: data?.message || `Failed to process email (HTTP ${res.status}).`,
          type: "error",
        });
        return;
      }
      setProcessMsg({
        text: `Processed via AgentiQX and forwarded to Human Reviews (${data.claim_reference || "Claim Created"}).`,
        type: "success",
      });
      await loadCommunications();
    } catch {
      setProcessMsg({
        text: "Could not connect to the ClaimWise backend.",
        type: "error",
      });
    } finally {
      setProcessingId(null);
    }
  }

  return (
                        <li key={att.id} className="cw-attachment-item">
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "10px",
                              minWidth: 0,
                            }}
                          >
                            <FileText size={18} color="#0284c7" />
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontWeight: 600,
                                  fontSize: "0.86rem",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {att.filename}
                              </div>
                              <div className="cw-kpi-note" style={{ marginTop: 0 }}>
                                {att.content_type}
                                {att.size ? ` · ${formatFileSize(att.size)}` : ""}
                              </div>
                            </div>
                          </div>
                          <div className="cw-toolbar-controls">
                            <button
                              type="button"
                              className="cw-btn-secondary"
                              style={{ padding: "6px 10px", fontSize: "12px" }}
                              onClick={() => {
                                setPreviewUrl(viewUrl);
                                setPreviewName(att.filename);
                              }}
                            >
                              <Eye size={14} style={{ marginRight: 5 }} />
                              View PDF
                            </button>
                            <a
                              href={downloadUrl}
                              className="cw-btn-secondary"
                              style={{ padding: "6px 10px", fontSize: "12px" }}
                            >
                              <Download size={14} style={{ marginRight: 5 }} />
                              Download
                            </a>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {previewUrl && (
                <div className="cw-report-section">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: "10px",
                    }}
                  >
                    <h4 style={{ margin: 0 }}>PDF Preview — {previewName}</h4>
                    <div className="cw-toolbar-controls">
                      <a
                        href={previewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cw-btn-secondary"
                        style={{ padding: "4px 10px", fontSize: "12px" }}
                      >
                        Open in New Tab
                      </a>
                      <button
                        type="button"
                        className="cw-btn-secondary"
                        style={{ padding: "4px 10px", fontSize: "12px" }}
                        onClick={() => setPreviewUrl(null)}
                      >
                        <X size={14} style={{ marginRight: 4 }} />
                        Close
                      </button>
                    </div>
                  </div>
                  <iframe
                    src={previewUrl}
                    title={previewName}
                    style={{
                      width: "100%",
                      height: "520px",
                      border: "1px solid #cbd5e1",
                      borderRadius: "8px",
                      backgroundColor: "#f8fafc",
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

"use client";

import React, { useMemo, useState } from "react";

export interface ScoreCategory {
  name: string;
  score: number | null;
  maxScore: number;
  note: string;
}

export interface ParsedAssessment {
  eligibility_score?: number | null;
  score_breakdown?: ScoreCategory[];
  ai_recommendation?: string;
  extracted_facts?: Record<string, string>;
  policy_period_validation?: string;
  treatment_classification?: string;
  coverage_analysis?: string;
  waiting_periods?: string;
  exclusions?: string[];
  itemised_bill?: { item: string; amount: string; status?: string }[];
  financial_calculations?: Record<string, string>;
  missing_documents?: string[];
  discrepancies?: string[];
  supporting_policy_clauses?: string[];
  was_corrected?: boolean;
  raw_total_score?: number | null;
}

const DEFAULT_SCORE_CATEGORIES: ScoreCategory[] = [
  {
    name: "Document Completeness",
    score: null,
    maxScore: 2.5,
    note: "Availability of itemized bill, discharge summary, and prescriptions",
  },
  {
    name: "Policy & Coverage Alignment",
    score: null,
    maxScore: 2.5,
    note: "Policy period validity, sum insured, and covered treatment alignment",
  },
  {
    name: "Billing & Itemisation Consistency",
    score: null,
    maxScore: 2.5,
    note: "Line-item math, duplicate checks, and non-payable item separation",
  },
  {
    name: "Medical & Treatment Validity",
    score: null,
    maxScore: 2.5,
    note: "Diagnosis-to-procedure coherence and waiting-period checks",
  },
];

function extractMarkdownBullets(text: string, heading: string): string[] {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    `^#{1,6}\\s+${escaped}\\s*\\n([\\s\\S]*?)(?=^#{1,6}\\s+|\\Z)`,
    "im"
  );
  const match = text.match(regex);
  if (!match) return [];
  return match[1]
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[-*•]/.test(line))
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);
}

function extractMarkdownSection(text: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    `^#{1,6}\\s+${escaped}\\s*\\n([\\s\\S]*?)(?=^#{1,6}\\s+|\\Z)`,
    "im"
  );
  const match = text.match(regex);
  return match ? match[1].trim() : "";
}

function reconcileScoreBreakdown(
  breakdown?: ScoreCategory[]
): { categories: ScoreCategory[]; exactTotal: number | null } {
  if (!breakdown || breakdown.length === 0) {
    return { categories: [], exactTotal: null };
  }

  let awardedCents = 0;
  let maxCents = 0;
  const normalized = breakdown.map((item) => {
    const maxScore = Number(item.maxScore) > 0 ? Number(item.maxScore) : 2.5;
    if (typeof item.score === "number" && Number.isFinite(item.score)) {
      const clamped = Math.max(0, Math.min(item.score, maxScore));
      awardedCents += Math.round(clamped * 100);
      maxCents += Math.round(maxScore * 100);
      return { ...item, score: Math.round(clamped * 100) / 100, maxScore };
    }
    return { ...item, maxScore };
  });

  if (maxCents <= 0) {
    return { categories: normalized, exactTotal: null };
  }

  const normalizedOutOf10 = Math.round((awardedCents / maxCents) * 1000) / 100;
  return { categories: normalized, exactTotal: normalizedOutOf10 };
}

function parseMarkdownAssessment(text: string): ParsedAssessment | null {
  const factors: ScoreCategory[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const cells = trimmed
      .slice(1, -1)
      .split("|")
      .map((c) => c.trim());
    if (cells.length < 5) continue;
    if (
      cells[0].toLowerCase() === "factor" ||
      cells.every((c) => /^[-:\s]+$/.test(c))
    ) {
      continue;
    }
    const maxPts = Number.parseFloat(cells[1]);
    const awardedPts = Number.parseFloat(cells[2]);
    if (!Number.isFinite(maxPts) || !Number.isFinite(awardedPts) || maxPts <= 0) {
      continue;
    }
    const clamped = Math.max(0, Math.min(awardedPts, maxPts));
    factors.push({
      name: cells[0],
      maxScore: maxPts,
      score: Math.round(clamped * 100) / 100,
      note: cells[3] ? `[${cells[3]}] ${cells[4]}` : cells[4],
    });
  }

  const unresolved = extractMarkdownBullets(text, "Unresolved Conditions");
  const positives = extractMarkdownBullets(text, "Key Positive Indicators");
  const risks = extractMarkdownBullets(text, "Key Risk Indicators");
  const recommendation = extractMarkdownSection(text, "Preliminary Recommendation");

  if (
    factors.length === 0 &&
    unresolved.length === 0 &&
    positives.length === 0 &&
    risks.length === 0 &&
    !recommendation
  ) {
    return null;
  }

  const { categories, exactTotal } = reconcileScoreBreakdown(factors);
  const provisionalMatch = text.match(/\*\*Provisional Status:\*\*\s*(.+)/i);
  const indicativeMatch = text.match(/\*\*Indicative Interpretation:\*\*\s*(.+)/i);

  const extractedFacts: Record<string, string> = {};
  if (provisionalMatch?.[1]) {
    extractedFacts["Provisional Status"] = provisionalMatch[1].trim();
  }
  if (indicativeMatch?.[1]) {
    extractedFacts["Indicative Interpretation"] = indicativeMatch[1].trim();
  }
  if (exactTotal !== null) {
    extractedFacts["Verified Total Score"] = `${exactTotal.toFixed(2)} / 10`;
  }

  return {
    eligibility_score: exactTotal,
    score_breakdown: categories,
    ai_recommendation: recommendation || undefined,
    extracted_facts: extractedFacts,
    coverage_analysis: positives.map((p) => `• ${p}`).join("\n"),
    waiting_periods: unresolved.map((u) => `• ${u}`).join("\n"),
    missing_documents: unresolved,
    discrepancies: risks,
    supporting_policy_clauses: positives,
  };
}

function tryParseStructuredAssessment(
  text?: string
): ParsedAssessment | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        const obj = parsed as ParsedAssessment;
        const { categories, exactTotal } = reconcileScoreBreakdown(
          obj.score_breakdown
        );
        return {
          ...obj,
          score_breakdown: categories.length ? categories : obj.score_breakdown,
          eligibility_score:
            exactTotal !== null ? exactTotal : obj.eligibility_score,
        };
      }
      return null;
    } catch {
      return null;
    }
  }
  return parseMarkdownAssessment(trimmed);
}

export interface AssessmentReportProps {
  assessmentText?: string;
  structuredAssessment?: ParsedAssessment | null;
  sourceDocument?: string;
  humanDecision?: string | null;
  knownClaimFacts?: Record<string, string>;
}

export function AssessmentReport({
  assessmentText,
  structuredAssessment,
  sourceDocument,
  humanDecision,
  knownClaimFacts,
}: AssessmentReportProps) {
  const [copied, setCopied] = useState(false);

  const parsed = useMemo(() => {
    if (structuredAssessment) {
      const { categories, exactTotal } = reconcileScoreBreakdown(
        structuredAssessment.score_breakdown
      );
      return {
        ...structuredAssessment,
        score_breakdown: categories.length
          ? categories
          : structuredAssessment.score_breakdown,
        eligibility_score:
          exactTotal !== null
            ? exactTotal
            : structuredAssessment.eligibility_score,
      };
    }
    return tryParseStructuredAssessment(assessmentText);
  }, [assessmentText, structuredAssessment]);

  const hasAssessment = Boolean(assessmentText && assessmentText.trim());
  const score =
    typeof parsed?.eligibility_score === "number"
      ? parsed.eligibility_score
      : null;
  const categories = parsed?.score_breakdown?.length
    ? parsed.score_breakdown
    : DEFAULT_SCORE_CATEGORIES;

  const extractedFacts =
    parsed?.extracted_facts && Object.keys(parsed.extracted_facts).length > 0
      ? parsed.extracted_facts
      : knownClaimFacts && Object.keys(knownClaimFacts).length > 0
        ? knownClaimFacts
        : null;

  async function handleCopy() {
    if (!assessmentText) return;
    try {
      await navigator.clipboard.writeText(assessmentText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="cw-card">
      <div className="cw-card-head">
        <div>
          <div className="cw-accent-bar" />
          <h2>ClaimWise Assessment Report</h2>
          <p className="cw-subtitle" style={{ margin: "4px 0 0" }}>
            {sourceDocument
              ? `Source document: ${sourceDocument}`
              : hasAssessment
                ? "Structured document assessment output"
                : "No assessment has been executed for this claim yet."}
          </p>
        </div>
        {hasAssessment && (
          <button
            type="button"
            className="cw-btn-secondary"
            onClick={handleCopy}
          >
            {copied ? "Copied" : "Copy Raw Output"}
          </button>
        )}
      </div>

      {/* AI Recommendation vs Final Human Decision */}
      <div className="cw-decision-grid">
        <div className="cw-decision-box is-ai">
          <span className="cw-badge cw-badge-submitted">
            AI Recommendation (Advisory Only)
          </span>
          <h4>
            {parsed?.ai_recommendation
              ? parsed.ai_recommendation
              : hasAssessment
                ? "Review Generated Assessment Output"
                : "Not Yet Assessed"}
          </h4>
          <p>
            Automated preliminary assessment to assist reviewers. Not a binding
            claim determination.
          </p>
        </div>

        <div className="cw-decision-box is-human">
          <span className="cw-badge cw-badge-under_review">
            Final Human Decision (Authoritative)
          </span>
          <h4>{humanDecision || "Pending Human Reviewer Decision"}</h4>
          <p>
            Final approval, partial authorisation, or rejection requires an
            authorised human claims reviewer.
          </p>
        </div>
      </div>

      {/* Preliminary Claim Eligibility Score (/10) */}
      <div className="cw-score-card">
        <div className="cw-score-head">
          <div>
            <h3 style={{ margin: 0 }}>
              Preliminary Claim Eligibility Score (out of 10)
            </h3>
            <p className="cw-kpi-note" style={{ margin: "2px 0 0" }}>
              Transparent readiness &amp; documentation alignment score — not an
              approval probability.
            </p>
          </div>
          <div className="cw-score-value">
            {score !== null ? `${score.toFixed(2)} / 10` : "— / 10"}
          </div>
        </div>

        <div className="cw-chart-list">
          {categories.map((cat) => {
            const pct =
              cat.score !== null && cat.maxScore > 0
                ? Math.min(100, Math.round((cat.score / cat.maxScore) * 100))
                : 0;
            return (
              <div key={cat.name} className="cw-chart-row">
                <div className="cw-chart-meta">
                  <span>{cat.name}</span>
                  <span>
                    {cat.score !== null
                      ? `${cat.score.toFixed(2)} / ${cat.maxScore}`
                      : `Not scored / ${cat.maxScore}`}
                  </span>
                </div>
                <div className="cw-bar-track">
                  <div
                    className="cw-bar-fill"
                    style={{ width: `${pct}%`, backgroundColor: "#0284c7" }}
                  />
                </div>
                <span className="cw-kpi-note" style={{ marginTop: 0 }}>
                  {cat.note}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 11 Structured Assessment Sections */}
      <div className="cw-section-grid">
        <div className="cw-report-section">
          <h4>1. Extracted Claim Facts</h4>
          {extractedFacts ? (
            <dl className="cw-detail-grid">
              {Object.entries(extractedFacts).map(([key, val]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{val || "-"}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="cw-empty-note">
              No structured claim facts returned.
            </p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>2. Policy-Period Validation</h4>
          {parsed?.policy_period_validation ? (
            <p className="cw-kpi-note" style={{ color: "#0f172a" }}>
              {parsed.policy_period_validation}
            </p>
          ) : (
            <p className="cw-empty-note">
              Not extracted in structured format.
            </p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>3. Treatment Classification</h4>
          {parsed?.treatment_classification ? (
            <p className="cw-kpi-note" style={{ color: "#0f172a" }}>
              {parsed.treatment_classification}
            </p>
          ) : (
            <p className="cw-empty-note">
              Not extracted in structured format.
            </p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>4. Coverage Analysis</h4>
          {parsed?.coverage_analysis ? (
            <p className="cw-kpi-note" style={{ color: "#0f172a" }}>
              {parsed.coverage_analysis}
            </p>
          ) : (
            <p className="cw-empty-note">
              Not extracted in structured format.
            </p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>5. Waiting Periods</h4>
          {parsed?.waiting_periods ? (
            <p className="cw-kpi-note" style={{ color: "#0f172a" }}>
              {parsed.waiting_periods}
            </p>
          ) : (
            <p className="cw-empty-note">
              Not extracted in structured format.
            </p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>6. Exclusions</h4>
          {parsed?.exclusions?.length ? (
            <ul className="cw-missing-list">
              {parsed.exclusions.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="cw-empty-note">No exclusions extracted.</p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>7. Itemised Bill</h4>
          {parsed?.itemised_bill?.length ? (
            <ul className="cw-attachment-list">
              {parsed.itemised_bill.map((line, idx) => (
                <li key={`${line.item}-${idx}`} className="cw-attachment-item">
                  <span>{line.item}</span>
                  <strong>{line.amount}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cw-empty-note">No itemised line items extracted.</p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>8. Financial Calculations</h4>
          {parsed?.financial_calculations &&
          Object.keys(parsed.financial_calculations).length > 0 ? (
            <dl className="cw-detail-grid">
              {Object.entries(parsed.financial_calculations).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="cw-empty-note">
              No structured financial calculations extracted.
            </p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>9. Missing Documents</h4>
          {parsed?.missing_documents?.length ? (
            <ul className="cw-missing-list">
              {parsed.missing_documents.map((doc) => (
                <li key={doc}>{doc}</li>
              ))}
            </ul>
          ) : (
            <p className="cw-empty-note">No missing documents flagged.</p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>10. Discrepancies</h4>
          {parsed?.discrepancies?.length ? (
            <ul className="cw-missing-list">
              {parsed.discrepancies.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          ) : (
            <p className="cw-empty-note">No discrepancies flagged.</p>
          )}
        </div>

        <div className="cw-report-section">
          <h4>11. Supporting Policy Clauses</h4>
          {parsed?.supporting_policy_clauses?.length ? (
            <ul className="cw-missing-list" style={{ color: "#334155" }}>
              {parsed.supporting_policy_clauses.map((clause) => (
                <li key={clause}>{clause}</li>
              ))}
            </ul>
          ) : (
            <p className="cw-empty-note">
              No policy clauses referenced in structured format.
            </p>
          )}
        </div>
      </div>

      {/* Raw Assessment Text Output (when returned by /api/assess) */}
      {hasAssessment && (
        <div style={{ marginTop: "18px" }}>
          <h3>Assessment Output</h3>
          <pre className="cw-assessment-box">{assessmentText}</pre>
        </div>
      )}
    </section>
  );
}

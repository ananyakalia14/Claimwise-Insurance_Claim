"""Deterministic arithmetic & structure optimizer for AgentiQX ClaimWise assessments."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json
import re
from typing import Any


def _to_decimal(value: Any) -> Decimal | None:
    """Safely parse a numeric string or number into a Decimal."""
    if value is None:
        return None
    cleaned = re.sub(r"[^\d.\-]", "", str(value).strip())
    if not cleaned or cleaned in ("-", "."):
        return None
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _round2(value: Decimal) -> float:
    """Round a Decimal to 2 decimal places as a float."""
    return float(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _extract_bullets(section_text: str) -> list[str]:
    """Extract bulleted list items from a Markdown section."""
    items: list[str] = []
    for line in section_text.splitlines():
        stripped = line.strip()
        if stripped.startswith(("*", "-", "•")):
            item = stripped.lstrip("*-•").strip()
            if item:
                items.append(item)
    return items


def _split_markdown_sections(text: str) -> dict[str, str]:
    """Split a Markdown report into heading -> body sections."""
    sections: dict[str, str] = {}
    current_heading = "_header"
    buffer: list[str] = []

    for line in text.splitlines():
        heading_match = re.match(r"^#{1,6}\s+(.+?)\s*$", line)
        if heading_match:
            sections[current_heading] = "\n".join(buffer).strip()
            current_heading = heading_match.group(1).strip().lower()
            buffer = []
        else:
            buffer.append(line)

    sections[current_heading] = "\n".join(buffer).strip()
    return sections


def _parse_factor_table(text: str) -> list[dict[str, Any]]:
    """Parse the Markdown Factor-wise Scoring table rows."""
    factors: list[dict[str, Any]] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped.startswith("|") or not stripped.endswith("|"):
            continue
        cells = [cell.strip() for cell in stripped.strip("|").split("|")]
        if len(cells) < 5:
            continue
        # Skip header and separator rows
        if cells[0].lower() in ("factor", "category") or set(cells[0]) <= {"-", ":"}:
            continue
        if all(set(c) <= {"-", ":", " "} for c in cells):
            continue

        max_pts = _to_decimal(cells[1])
        awarded_pts = _to_decimal(cells[2])
        if max_pts is None or awarded_pts is None or max_pts <= Decimal("0"):
            continue

        # Clamp awarded points to valid [0, max_pts] range
        clamped_awarded = max(Decimal("0"), min(awarded_pts, max_pts))
        factors.append(
            {
                "name": cells[0],
                "maxScore": _round2(max_pts),
                "score": _round2(clamped_awarded),
                "status": cells[3],
                "note": f"[{cells[3]}] {cells[4]}" if cells[3] else cells[4],
                "reason": cells[4],
            }
        )
    return factors


def _optimize_json_assessment(parsed: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Reconcile arithmetic in a JSON-formatted assessment."""
    data = dict(parsed)
    breakdown = data.get("score_breakdown")
    if isinstance(breakdown, list) and breakdown:
        total_awarded = Decimal("0")
        total_max = Decimal("0")
        normalized_breakdown: list[dict[str, Any]] = []

        for item in breakdown:
            if not isinstance(item, dict):
                continue
            max_pts = _to_decimal(item.get("maxScore", item.get("max_score"))) or Decimal("2.5")
            raw_score = _to_decimal(item.get("score"))
            if raw_score is not None:
                clamped = max(Decimal("0"), min(raw_score, max_pts))
                total_awarded += clamped
                total_max += max_pts
                updated_item = dict(item)
                updated_item["score"] = _round2(clamped)
                updated_item["maxScore"] = _round2(max_pts)
                normalized_breakdown.append(updated_item)
            else:
                normalized_breakdown.append(item)

        data["score_breakdown"] = normalized_breakdown
        if total_max > Decimal("0"):
            normalized_10 = (total_awarded / total_max) * Decimal("10")
            data["eligibility_score"] = _round2(normalized_10)

    return json.dumps(data, indent=2), data


def optimize_assessment(raw_text: str) -> tuple[str, dict[str, Any]]:
    """
    Validate and correct arithmetic in the AgentiQX assessment output.

    Returns a tuple of (corrected_markdown_or_json_text, structured_assessment_dict).
    """
    trimmed = raw_text.strip()
    if trimmed.startswith("{"):
        try:
            parsed = json.loads(trimmed)
            if isinstance(parsed, dict):
                return _optimize_json_assessment(parsed)
        except ValueError:
            pass

    sections = _split_markdown_sections(raw_text)
    factors = _parse_factor_table(raw_text)

    total_awarded = Decimal("0")
    total_max = Decimal("0")
    for factor in factors:
        total_awarded += Decimal(str(factor["score"]))
        total_max += Decimal(str(factor["maxScore"]))

    raw_total_match = re.search(
        r"\*\*Total Score:\*\*\s*([\d.]+)\s*/\s*([\d.]+)",
        raw_text,
        flags=re.IGNORECASE,
    )
    raw_total = _to_decimal(raw_total_match.group(1)) if raw_total_match else None

    corrected_text = raw_text
    was_corrected = False
    computed_score: float | None = None

    if total_max > Decimal("0"):
        normalized_10 = (total_awarded / total_max) * Decimal("10")
        computed_score = _round2(normalized_10)

        if raw_total is None or raw_total.quantize(Decimal("0.01")) != total_awarded.quantize(Decimal("0.01")):
            was_corrected = True

        formatted_awarded = f"{total_awarded.quantize(Decimal('0.01'))}"
        formatted_max = (
            str(int(total_max))
            if total_max == total_max.to_integral_value()
            else f"{total_max.quantize(Decimal('0.01'))}"
        )
        replacement_line = f"**Total Score:** {formatted_awarded} / {formatted_max}"

        if raw_total_match:
            corrected_text = re.sub(
                r"\*\*Total Score:\*\*\s*[\d.]+\s*/\s*[\d.]+",
                replacement_line,
                corrected_text,
                count=1,
                flags=re.IGNORECASE,
            )

    provisional_match = re.search(
        r"\*\*Provisional Status:\*\*\s*(.+)",
        raw_text,
        flags=re.IGNORECASE,
    )
    indicative_match = re.search(
        r"\*\*Indicative Interpretation:\*\*\s*(.+)",
        raw_text,
        flags=re.IGNORECASE,
    )

    provisional_status = provisional_match.group(1).strip() if provisional_match else ""
    indicative = indicative_match.group(1).strip() if indicative_match else ""

    unresolved = _extract_bullets(sections.get("unresolved conditions", ""))
    positive_indicators = _extract_bullets(sections.get("key positive indicators", ""))
    risk_indicators = _extract_bullets(sections.get("key risk indicators", ""))
    preliminary_rec = sections.get("preliminary recommendation", "").strip()

    extracted_facts: dict[str, str] = {}
    if provisional_status:
        extracted_facts["Provisional Status"] = provisional_status
    if indicative:
        extracted_facts["Indicative Interpretation"] = indicative
    if computed_score is not None:
        extracted_facts["Verified Total Score"] = f"{computed_score:.2f} / 10"

    structured: dict[str, Any] = {
        "eligibility_score": computed_score,
        "score_breakdown": factors,
        "ai_recommendation": preliminary_rec or (
            f"Provisional Status: {provisional_status}" if provisional_status else "Review Assessment"
        ),
        "extracted_facts": extracted_facts,
        "coverage_analysis": "\n".join(f"• {item}" for item in positive_indicators) if positive_indicators else "",
        "waiting_periods": "\n".join(f"• {item}" for item in unresolved) if unresolved else "",
        "missing_documents": unresolved,
        "discrepancies": risk_indicators,
        "supporting_policy_clauses": positive_indicators,
        "was_corrected": was_corrected,
        "raw_total_score": float(raw_total) if raw_total is not None else None,
    }

    return corrected_text, structured

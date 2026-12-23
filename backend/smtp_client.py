"""Gmail SMTP outbound email client and responsive HTML decision templates for ClaimWise."""

import asyncio
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
import html
import os
from pathlib import Path
import smtplib
import ssl
from typing import Any

from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

DEFAULT_SMTP_HOST = "smtp.gmail.com"
DEFAULT_SMTP_PORT = 587
DEFAULT_SMTP_FROM_NAME = "ClaimWise Operations"
SMTP_TIMEOUT_SECONDS = 45.0
LOGO_PATH = Path(__file__).resolve().parent.parent / "logoclaimwise.png"

DECISION_META: dict[str, dict[str, Any]] = {
    "approved": {
        "subject_label": "Approved",
        "badge_text": "APPROVED",
        "badge_bg": "#ecfdf5",
        "badge_border": "#a7f3d0",
        "badge_color": "#065f46",
        "headline": "Your Insurance Claim Has Been Approved",
        "summary": (
            "We are pleased to inform you that your insurance claim has been reviewed and approved."
        ),
        "next_steps": [
            "Keep this claim reference for your records.",
            "No further action is required from you unless our team contacts you for settlement details.",
            "If you have questions regarding this decision, reply directly to this email quoting your claim reference.",
        ],
    },
    "partial": {
        "subject_label": "Partially Approved",
        "badge_text": "PARTIALLY APPROVED",
        "badge_bg": "#ecfdf5",
        "badge_border": "#a7f3d0",
        "badge_color": "#047857",
        "headline": "Your Insurance Claim Has Been Partially Approved",
        "summary": (
            "Your insurance claim has been reviewed and approved in part according to applicable policy terms."
        ),
        "next_steps": [
            "Review the claim summary below and keep your claim reference for future correspondence.",
            "If you would like clarification or wish to submit supporting documentation, reply directly to this email.",
        ],
    },
    "rejected": {
        "subject_label": "Rejected",
        "badge_text": "REJECTED",
        "badge_bg": "#fef2f2",
        "badge_border": "#fecaca",
        "badge_color": "#991b1b",
        "headline": "Update on Your Insurance Claim Decision",
        "summary": (
            "After careful review of the submitted claim and policy terms, we regret to inform you that this claim could not be approved."
        ),
        "next_steps": [
            "If you have additional clinical or billing documentation that supports reconsideration, reply directly to this email.",
            "Please quote your claim reference in all correspondence.",
        ],
    },
    "info_requested": {
        "subject_label": "Additional Information Required",
        "badge_text": "INFORMATION REQUESTED",
        "badge_bg": "#fffbeb",
        "badge_border": "#fde68a",
        "badge_color": "#92400e",
        "headline": "Additional Information Needed for Your Claim",
        "summary": (
            "Our review team requires additional supporting information or documentation to continue processing your claim."
        ),
        "next_steps": [
            "Reply directly to this email with the requested medical or billing documents attached (PDF preferred).",
            "Include your claim reference in the subject line so we can link your documents promptly.",
        ],
    },
}


def get_smtp_config() -> dict[str, Any]:
    """Read and validate Gmail SMTP configuration from environment variables."""
    host = os.getenv("SMTP_HOST", DEFAULT_SMTP_HOST).strip() or DEFAULT_SMTP_HOST
    raw_port = os.getenv("SMTP_PORT", str(DEFAULT_SMTP_PORT)).strip() or str(DEFAULT_SMTP_PORT)
    try:
        port = int(raw_port)
    except ValueError as exc:
        raise RuntimeError("SMTP_PORT must be a valid integer (expected 587 for STARTTLS).") from exc

    username = os.getenv("SMTP_USERNAME", "").strip()
    password = os.getenv("SMTP_PASSWORD", "").strip()
    from_email = os.getenv("SMTP_FROM_EMAIL", "").strip() or username
    from_name = os.getenv("SMTP_FROM_NAME", DEFAULT_SMTP_FROM_NAME).strip() or DEFAULT_SMTP_FROM_NAME

    if not username or not password or not from_email:
        raise RuntimeError(
            "SMTP_USERNAME, SMTP_PASSWORD, and SMTP_FROM_EMAIL must be set in backend/.env."
        )

    return {
        "host": host,
        "port": port,
        "username": username,
        "password": password,
        "from_email": from_email,
        "from_name": from_name,
    }


def _sanitize_smtp_error(exc: Exception) -> str:
    """Return a safe error description that never leaks SMTP credentials."""
    if isinstance(exc, smtplib.SMTPAuthenticationError):
        return "SMTP authentication failed. Verify SMTP_USERNAME and Gmail App Password."
    if isinstance(exc, smtplib.SMTPRecipientsRefused):
        return "SMTP rejected the recipient email address."
    if isinstance(exc, smtplib.SMTPSenderRefused):
        return "SMTP rejected the sender email address."
    if isinstance(exc, smtplib.SMTPConnectError):
        return "Could not connect to the SMTP server."
    if isinstance(exc, TimeoutError):
        return "SMTP connection timed out."
    if isinstance(exc, smtplib.SMTPException):
        return f"SMTP error ({exc.__class__.__name__})."
    return f"Email delivery failed ({exc.__class__.__name__})."


def _load_logo_bytes() -> bytes | None:
    """Load the ClaimWise PNG logo if available."""
    try:
        if LOGO_PATH.is_file():
            return LOGO_PATH.read_bytes()
    except OSError:
        return None
    return None


def build_email_message(
    *,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str | None = None,
    from_email: str,
    from_name: str,
) -> tuple[EmailMessage, str]:
    """Construct a MIME EmailMessage with plain-text and optional HTML + inline logo."""
    msg = EmailMessage()
    domain = from_email.split("@")[-1] if "@" in from_email else "claimwise.local"
    message_id = make_msgid(domain=domain)
    msg["Message-ID"] = message_id
    msg["From"] = formataddr((from_name, from_email))
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(text_body)

    if html_body:
        msg.add_alternative(html_body, subtype="html")
        if "cid:claimwise-logo" in html_body:
            logo_bytes = _load_logo_bytes()
            if logo_bytes:
                html_part = msg.get_payload()[1]
                html_part.add_related(
                    logo_bytes,
                    maintype="image",
                    subtype="png",
                    cid="<claimwise-logo>",
                    filename="logoclaimwise.png",
                )

    return msg, message_id.strip("<>")


def _send_smtp_sync(
    *,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str | None,
    cfg: dict[str, Any],
) -> dict[str, str]:
    msg, clean_id = build_email_message(
        to_email=to_email,
        subject=subject,
        text_body=text_body,
        html_body=html_body,
        from_email=cfg["from_email"],
        from_name=cfg["from_name"],
    )

    context = ssl.create_default_context()
    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            with smtplib.SMTP(cfg["host"], cfg["port"], timeout=SMTP_TIMEOUT_SECONDS) as server:
                server.ehlo()
                server.starttls(context=context)
                server.ehlo()
                server.login(cfg["username"], cfg["password"])
                server.send_message(msg)
            last_exc = None
            break
        except (OSError, TimeoutError, smtplib.SMTPServerDisconnected) as exc:
            last_exc = exc
            if attempt == 0:
                continue
        except Exception as exc:
            raise RuntimeError(_sanitize_smtp_error(exc)) from None

    if last_exc is not None:
        raise RuntimeError(_sanitize_smtp_error(last_exc)) from None

    return {
        "provider": "gmail_smtp",
        "provider_message_id": clean_id,
        "from_email": cfg["from_email"],
    }


def _verify_smtp_sync(cfg: dict[str, Any]) -> dict[str, Any]:
    context = ssl.create_default_context()
    try:
        with smtplib.SMTP(cfg["host"], cfg["port"], timeout=SMTP_TIMEOUT_SECONDS) as server:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
            server.login(cfg["username"], cfg["password"])
            server.noop()
    except Exception as exc:
        raise RuntimeError(_sanitize_smtp_error(exc)) from None

    return {
        "status": "ok",
        "host": cfg["host"],
        "port": cfg["port"],
        "from_email": cfg["from_email"],
        "starttls": True,
    }


async def send_smtp_email(
    *,
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str | None = None,
) -> dict[str, str]:
    """Send an outbound email asynchronously via Gmail SMTP (STARTTLS)."""
    cfg = get_smtp_config()
    return await asyncio.to_thread(
        _send_smtp_sync,
        to_email=to_email.strip(),
        subject=subject.strip(),
        text_body=text_body.strip(),
        html_body=html_body.strip() if html_body else None,
        cfg=cfg,
    )


async def verify_smtp_connection() -> dict[str, Any]:
    """Verify Gmail SMTP STARTTLS connectivity and auth without sending an email."""
    cfg = get_smtp_config()
    return await asyncio.to_thread(_verify_smtp_sync, cfg)


def _format_amount(value: Any) -> str | None:
    if value is None or value == "":
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if num <= 0:
        return None
    return f"{num:,.2f}"


def render_decision_email_content(
    decision: str,
    *,
    claim_reference: str,
    patient_name: str | None = None,
    hospital_name: str | None = None,
    claimed_amount: Any = None,
    admission_date: str | None = None,
    discharge_date: str | None = None,
    policy_number: str | None = None,
    insurer: str | None = None,
    customer_explanation: str | None = None,
) -> tuple[str, str, str]:
    """Build (subject, text_body, html_body) for customer-facing decision emails."""
    normalized = decision.strip().lower()
    if normalized not in DECISION_META:
        raise ValueError(f"Unsupported decision template: {decision}")

    meta = DECISION_META[normalized]
    clean_ref = (claim_reference or "").strip()
    clean_patient = (patient_name or "").strip() or "Customer"
    clean_explanation = (customer_explanation or "").strip()

    summary_rows: list[tuple[str, str]] = []
    if clean_ref:
        summary_rows.append(("Claim Reference", clean_ref))
    if patient_name and patient_name.strip():
        summary_rows.append(("Patient Name", patient_name.strip()))
    if hospital_name and hospital_name.strip() and hospital_name.strip().lower() != "pending verification":
        summary_rows.append(("Hospital", hospital_name.strip()))
    if policy_number and policy_number.strip():
        summary_rows.append(("Policy Number", policy_number.strip()))
    if insurer and insurer.strip():
        summary_rows.append(("Insurer", insurer.strip()))
    if admission_date and discharge_date:
        summary_rows.append(("Hospitalisation Period", f"{admission_date} to {discharge_date}"))
    elif admission_date:
        summary_rows.append(("Admission Date", str(admission_date)))
    formatted_amt = _format_amount(claimed_amount)
    if formatted_amt:
        summary_rows.append(("Claimed Amount", formatted_amt))

    subject = f"ClaimWise Claim Update: {clean_ref} - {meta['subject_label']}"

    summary_lines = "\n".join(f"- {label}: {val}" for label, val in summary_rows)
    next_steps_text = "\n".join(f"{idx}. {step}" for idx, step in enumerate(meta["next_steps"], 1))
    explanation_text = f"\nAdditional Details:\n{clean_explanation}\n" if clean_explanation else ""

    text_body = (
        f"Dear {clean_patient},\n\n"
        f"{meta['summary']}\n"
        f"{explanation_text}\n"
        f"Claim Summary:\n{summary_lines}\n\n"
        f"Next Steps:\n{next_steps_text}\n\n"
        "Confidentiality Notice: This message and any attachments are intended solely for the addressee "
        "and may contain confidential insurance claim information.\n\n"
        "ClaimWise Claims Operations"
    )

    esc_patient = html.escape(clean_patient, quote=True)
    esc_headline = html.escape(meta["headline"], quote=True)
    esc_summary = html.escape(meta["summary"], quote=True)
    esc_badge = html.escape(meta["badge_text"], quote=True)

    has_logo = _load_logo_bytes() is not None
    logo_html = (
        '<img src="cid:claimwise-logo" alt="ClaimWise" width="128" style="display:block;height:auto;border:0;" />'
        if has_logo
        else '<span style="font-size:18px;font-weight:700;color:#065f46;letter-spacing:-0.02em;">ClaimWise</span>'
    )

    rows_html = "\n".join(
        f"""
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#6b7280;font-size:13px;width:42%;">{html.escape(label, quote=True)}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:13px;font-weight:600;">{html.escape(val, quote=True)}</td>
        </tr>
        """
        for label, val in summary_rows
    )

    explanation_html = ""
    if clean_explanation:
        esc_exp = html.escape(clean_explanation, quote=True).replace("\n", "<br />")
        explanation_html = f"""
        <div style="margin:18px 0;padding:14px 16px;background-color:#f9fafb;border-left:3px solid #059669;border-radius:6px;">
          <div style="font-size:12px;font-weight:700;color:#065f46;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">
            Claim Decision Details
          </div>
          <div style="font-size:14px;line-height:1.55;color:#1f2937;">
            {esc_exp}
          </div>
        </div>
        """

    steps_html = "\n".join(
        f'<li style="margin:0 0 8px 0;color:#374151;font-size:14px;line-height:1.5;">{html.escape(step, quote=True)}</li>'
        for step in meta["next_steps"]
    )

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(subject, quote=True)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:20px 24px;border-bottom:3px solid #059669;background-color:#ffffff;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    {logo_html}
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:5px 12px;font-size:11px;font-weight:700;letter-spacing:0.05em;border-radius:999px;background-color:{meta['badge_bg']};color:{meta['badge_color']};border:1px solid {meta['badge_border']};">
                      {esc_badge}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:26px 24px 18px 24px;">
              <h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;font-weight:700;color:#111827;">
                {esc_headline}
              </h1>
              <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#374151;">
                Dear {esc_patient},
              </p>
              <p style="margin:0 0 16px 0;font-size:14px;line-height:1.6;color:#374151;">
                {esc_summary}
              </p>
              {explanation_html}
              <div style="margin:18px 0;">
                <div style="font-size:12px;font-weight:700;color:#065f46;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px;">
                  Claim Summary
                </div>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #e5e7eb;border-radius:8px;border-collapse:collapse;background-color:#ffffff;">
                  {rows_html}
                </table>
              </div>
              <div style="margin:20px 0 8px 0;padding:14px 16px;background-color:#ecfdf5;border:1px solid #d1fae5;border-radius:8px;">
                <div style="font-size:12px;font-weight:700;color:#065f46;text-transform:uppercase;letter-spacing:0.05em;margin-bottom:8px;">
                  Next Steps
                </div>
                <ul style="margin:0;padding-left:18px;">
                  {steps_html}
                </ul>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px 22px 24px;border-top:1px solid #e5e7eb;background-color:#f9fafb;">
              <p style="margin:0 0 6px 0;font-size:12px;font-weight:600;color:#374151;">
                ClaimWise Claims Operations
              </p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:#6b7280;">
                Confidentiality Notice: This email and any attachments are confidential and intended solely for the named recipient. If you received this message in error, please notify the sender and delete it immediately.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, text_body, html_body


def render_decision_email(
    decision: str,
    *,
    claim_reference: str,
    patient_name: str,
    comments: str | None = None,
) -> tuple[str, str]:
    """Backwards-compatible helper returning (subject, plain_text_body)."""
    subject, text_body, _html = render_decision_email_content(
        decision,
        claim_reference=claim_reference,
        patient_name=patient_name,
        customer_explanation=comments,
    )
    return subject, text_body

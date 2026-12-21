"""Unit tests for Gmail SMTP outbound client, templates, and API integration."""

import asyncio
from datetime import datetime, timezone
import os
import smtplib
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from auth import create_access_token
import main
import smtp_client

client = TestClient(main.app)

ADMIN_TOKEN = create_access_token(
    {"id": "00000000-0000-0000-0000-000000000001", "email": "admin@claimwise.com", "full_name": "Admin", "role": "admin"}
)
EMP_TOKEN = create_access_token(
    {"id": "00000000-0000-0000-0000-000000000002", "email": "emp@claimwise.com", "full_name": "Employee", "role": "employee"}
)
REV_TOKEN = create_access_token(
    {"id": "00000000-0000-0000-0000-000000000003", "email": "rev@claimwise.com", "full_name": "Reviewer", "role": "reviewer"}
)


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _mock_pool(conn: AsyncMock) -> MagicMock:
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=conn)
    cm.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.acquire.return_value = cm
    return pool


def test_decision_templates():
    for dec, expected_phrase, expected_badge in [
        ("approved", "Approved", "APPROVED"),
        ("partial", "Partially Approved", "PARTIALLY APPROVED"),
        ("rejected", "Rejected", "REJECTED"),
        ("info_requested", "Additional Information Required", "INFORMATION REQUESTED"),
    ]:
        subj, text_body, html_body = smtp_client.render_decision_email_content(
            dec,
            claim_reference="CLM-100",
            patient_name="Aarav",
            hospital_name="Apollo Hospital",
            claimed_amount=85000,
            policy_number="POL-2026-1",
            insurer="Starline Health",
            customer_explanation="Please review the enclosed summary.",
        )
        assert expected_phrase in subj
        assert "CLM-100" in subj and "CLM-100" in text_body and "CLM-100" in html_body
        assert "Aarav" in text_body and "Aarav" in html_body
        assert "Apollo Hospital" in html_body
        assert "85,000.00" in html_body
        assert "POL-2026-1" in html_body
        assert expected_badge in html_body
        assert "Next Steps" in html_body and "Next Steps:" in text_body
        assert "Confidentiality Notice" in html_body and "Confidentiality Notice" in text_body


def test_html_escaping_and_missing_fields():
    subj, text_body, html_body = smtp_client.render_decision_email_content(
        "approved",
        claim_reference="CLM-200",
        patient_name='<script>alert("xss")</script>',
        hospital_name="Pending Verification",
        claimed_amount=0,
        policy_number=None,
        insurer="",
        customer_explanation='<b>Note</b> & "quote"',
    )
    assert "<script>" not in html_body
    assert "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;" in html_body
    assert "&lt;b&gt;Note&lt;/b&gt; &amp; &quot;quote&quot;" in html_body
    # Missing/placeholder values must be omitted, not fabricated
    assert "Pending Verification" not in html_body
    assert "Pending Verification" not in text_body
    assert "Policy Number" not in html_body
    assert "Claimed Amount" not in html_body
    assert "Insurer" not in html_body


def test_multipart_email_with_plain_text_and_html():
    _subj, text_body, html_body = smtp_client.render_decision_email_content(
        "info_requested",
        claim_reference="CLM-300",
        patient_name="Meera",
    )
    msg, msg_id = smtp_client.build_email_message(
        to_email="meera@example.com",
        subject="Test Subject",
        text_body=text_body,
        html_body=html_body,
        from_email="claims@claimwise.com",
        from_name="ClaimWise Operations",
    )
    assert msg_id
    assert msg.is_multipart()
    body_types = [part.get_content_type() for part in msg.walk()]
    assert "text/plain" in body_types
    assert "text/html" in body_types


def test_smtp_send_uses_starttls_and_hides_credentials():
    env = {
        "SMTP_HOST": "smtp.gmail.com",
        "SMTP_PORT": "587",
        "SMTP_USERNAME": "claims@gmail.com",
        "SMTP_PASSWORD": "super-secret-app-password",
        "SMTP_FROM_EMAIL": "claims@gmail.com",
        "SMTP_FROM_NAME": "ClaimWise Operations",
    }
    mock_server = MagicMock()
    mock_server.__enter__.return_value = mock_server

    with patch.dict(os.environ, env, clear=False), patch("smtplib.SMTP", return_value=mock_server) as smtp_cls:
        res = asyncio.run(
            smtp_client.send_smtp_email(
                to_email="customer@example.com",
                subject="Hello",
                text_body="Body text",
            )
        )
        smtp_cls.assert_called_once_with("smtp.gmail.com", 587, timeout=smtp_client.SMTP_TIMEOUT_SECONDS)
        mock_server.starttls.assert_called_once()
        mock_server.login.assert_called_once_with("claims@gmail.com", "super-secret-app-password")
        mock_server.send_message.assert_called_once()
        assert res["provider"] == "gmail_smtp"
        assert "super-secret-app-password" not in str(res)

    # Auth failure must never leak password
    mock_server.login.side_effect = smtplib.SMTPAuthenticationError(535, b"Bad credentials super-secret-app-password")
    with patch.dict(os.environ, env, clear=False), patch("smtplib.SMTP", return_value=mock_server):
        try:
            asyncio.run(smtp_client.verify_smtp_connection())
            raise AssertionError("Expected RuntimeError")
        except RuntimeError as exc:
            assert "super-secret-app-password" not in str(exc)
            assert "authentication failed" in str(exc).lower()


def test_send_communication_success_and_failure():
    now = datetime.now(timezone.utc)
    conn = AsyncMock()
    conn.fetchrow = AsyncMock(
        return_value={
            "id": "11111111-1111-1111-1111-111111111111",
            "claim_id": None,
            "channel": "email",
            "direction": "outbound",
            "sender_email": "claims@gmail.com",
            "recipient_email": "customer@example.com",
            "subject": "Claim Update",
            "message_text": "Update body",
            "provider": "gmail_smtp",
            "provider_message_id": "msg-123",
            "delivery_status": "sent",
            "created_at": now,
        }
    )
    conn.execute = AsyncMock()
    pool = _mock_pool(conn)

    with (
        patch("main.get_db_pool", AsyncMock(return_value=pool)),
        patch(
            "main.send_smtp_email",
            AsyncMock(
                return_value={
                    "provider": "gmail_smtp",
                    "provider_message_id": "msg-123",
                    "from_email": "claims@gmail.com",
                }
            ),
        ),
    ):
        ok = client.post(
            "/api/communications/send",
            headers=_headers(EMP_TOKEN),
            json={
                "recipient_email": "customer@example.com",
                "subject": "Claim Update",
                "body": "Update body",
            },
        )
        assert ok.status_code == 201
        assert ok.json()["communication"]["processing_status"] == "sent"

    # Failure records delivery_status='failed' and returns 502
    conn.execute.reset_mock()
    with (
        patch("main.get_db_pool", AsyncMock(return_value=pool)),
        patch("main.send_smtp_email", AsyncMock(side_effect=RuntimeError("SMTP authentication failed."))),
    ):
        fail = client.post(
            "/api/communications/send",
            headers=_headers(EMP_TOKEN),
            json={
                "recipient_email": "customer@example.com",
                "subject": "Claim Update",
                "body": "Update body",
            },
        )
        assert fail.status_code == 502
        inserted_sql = conn.execute.call_args[0][0]
        assert "'failed'" in inserted_sql


def test_review_decision_deduplicates_email():
    claim_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
    mock_sb = MagicMock()
    mock_sb.table.return_value.select.return_value.eq.return_value.limit.return_value.execute.return_value.data = [
        {"id": claim_id, "claim_reference": "CLM-100", "patient_name": "Aarav"}
    ]
    mock_sb.table.return_value.insert.return_value.execute.return_value.data = [
        {"id": "rev-1", "claim_id": claim_id, "final_decision": "approved"}
    ]
    mock_sb.table.return_value.update.return_value.eq.return_value.execute.return_value.data = [{}]

    conn = AsyncMock()
    # First call: customer_email; second call: already_sent=1 (duplicate retry!)
    conn.fetchval = AsyncMock(side_effect=["customer@example.com", 1])
    conn.execute = AsyncMock()
    pool = _mock_pool(conn)
    send_mock = AsyncMock()

    with (
        patch("main.get_supabase_client", return_value=mock_sb),
        patch("main.get_db_pool", AsyncMock(return_value=pool)),
        patch("main.send_smtp_email", send_mock),
    ):
        res = client.post(
            f"/api/claims/{claim_id}/reviews",
            headers=_headers(REV_TOKEN),
            json={"final_decision": "approved", "comments": "All good"},
        )
        assert res.status_code == 201
        assert res.json()["email_notification"]["status"] == "skipped"
        send_mock.assert_not_awaited()


def test_smtp_test_endpoint_rbac():
    assert client.get("/api/communications/smtp-test", headers=_headers(EMP_TOKEN)).status_code == 403
    assert client.get("/api/communications/smtp-test", headers=_headers(REV_TOKEN)).status_code == 403
    with patch(
        "main.verify_smtp_connection",
        AsyncMock(return_value={"status": "ok", "host": "smtp.gmail.com", "port": 587, "from_email": "a@b.com", "starttls": True}),
    ):
        ok = client.get("/api/communications/smtp-test", headers=_headers(ADMIN_TOKEN))
        assert ok.status_code == 200
        assert ok.json()["smtp"]["starttls"] is True


if __name__ == "__main__":
    test_decision_templates()
    test_html_escaping_and_missing_fields()
    test_multipart_email_with_plain_text_and_html()
    test_smtp_send_uses_starttls_and_hides_credentials()
    test_send_communication_success_and_failure()
    test_review_decision_deduplicates_email()
    test_smtp_test_endpoint_rbac()
    print("ALL GMAIL SMTP OUTBOUND TESTS PASSED")

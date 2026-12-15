"""Resend email delivery helper for ClaimWise communications."""

import os
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

RESEND_API_URL = "https://api.resend.com/emails"


def get_resend_config() -> tuple[str, str]:
    """Read Resend API key and sender address from environment variables."""
    api_key = os.getenv("RESEND_API_KEY", "").strip()
    from_email = os.getenv("RESEND_FROM_EMAIL", "onboarding@resend.dev").strip()
    if not api_key:
        raise RuntimeError("RESEND_API_KEY must be set in backend/.env.")
    return api_key, from_email or "onboarding@resend.dev"


async def send_email(
    *,
    to_email: str,
    subject: str,
    text_body: str,
) -> dict[str, Any]:
    """Send an outbound email via the Resend REST API."""
    api_key, from_email = get_resend_config()
    payload = {
        "from": f"ClaimWise Operations <{from_email}>",
        "to": [to_email],
        "subject": subject,
        "text": text_body,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.post(RESEND_API_URL, headers=headers, json=payload)
    except httpx.RequestError as exc:
        raise RuntimeError("Could not reach the Resend email service.") from exc

    data = response.json() if response.content else {}
    if response.status_code >= 400:
        detail = data.get("message") or data.get("name") or f"HTTP {response.status_code}"
        raise RuntimeError(f"Resend email failed: {detail}")

    return {
        "provider_message_id": str(data.get("id", "")),
        "from_email": from_email,
    }


async def fetch_received_emails() -> list[dict[str, Any]]:
    """Fetch received inbound emails from Resend's /emails/receiving endpoint."""
    api_key, _ = get_resend_config()
    headers = {"Authorization": f"Bearer {api_key}"}

    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.get(
            "https://api.resend.com/emails/receiving",
            headers=headers,
        )
        if response.status_code >= 400:
            return []
        payload = response.json()
        items = payload.get("data") if isinstance(payload, dict) else []
        return items if isinstance(items, list) else []


async def fetch_received_email_detail(email_id: str) -> dict[str, Any]:
    """Fetch full details (including text/html body) for a received Resend email."""
    api_key, _ = get_resend_config()
    headers = {"Authorization": f"Bearer {api_key}"}

    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.get(
            f"https://api.resend.com/emails/receiving/{email_id}",
            headers=headers,
        )
        if response.status_code >= 400:
            return {}
        data = response.json()
        return data if isinstance(data, dict) else {}


async def fetch_received_email_attachments(email_id: str) -> list[dict[str, Any]]:
    """Fetch attachment metadata and download URLs for a received Resend email."""
    api_key, _ = get_resend_config()
    headers = {"Authorization": f"Bearer {api_key}"}

    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.get(
            f"https://api.resend.com/emails/receiving/{email_id}/attachments",
            headers=headers,
        )
        if response.status_code >= 400:
            return []
        payload = response.json()
        items = payload.get("data") if isinstance(payload, dict) else []
        return items if isinstance(items, list) else []


async def download_attachment_bytes(download_url: str) -> bytes:
    """Download attachment bytes from a signed Resend CDN URL."""
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
        response = await client.get(download_url)
        if response.status_code >= 400:
            raise RuntimeError(f"Failed to download attachment (HTTP {response.status_code}).")
        return response.content

import base64
import json
import os
from pathlib import Path

import httpx
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

REQUEST_TIMEOUT_SECONDS = 120.0
WEBHOOK_NODE_ID = "Webhook-id0OZ"
SARVAM_OCR_NODE_ID = "SarvamOCR-u6VDk"


def get_agentiqx_config() -> tuple[str, str]:
    """Read AgentiQX URL and API key from environment variables."""
    api_url = os.getenv("AGENTIQX_API_URL", "").strip()
    api_key = os.getenv("AGENTIQX_API_KEY", "").strip()

    if not api_url or not api_key:
        raise RuntimeError("AGENTIQX_API_URL and AGENTIQX_API_KEY must be set.")

    return api_url, api_key


def build_payload(pdf_bytes: bytes, filename: str) -> dict:
    """Build the AgentiQX run payload so the uploaded PDF goes to Sarvam OCR."""
    encoded_pdf = base64.b64encode(pdf_bytes).decode("ascii")
    webhook_data = json.dumps({"content": encoded_pdf, "filename": filename})

    return {
        "output_type": "chat",
        "input_type": "text",
        "input_value": "Assess this hospital bill",
        "tweaks": {
            WEBHOOK_NODE_ID: {"data": webhook_data},
            # Clear the static sample file so Sarvam OCR uses webhook document_input.
            SARVAM_OCR_NODE_ID: {"file_path": ""},
        },
    }


def extract_assessment(response_data: dict) -> str:
    """Extract the generated assessment text from the AgentiQX response JSON."""
    try:
        message = response_data["outputs"][0]["outputs"][0]["results"]["message"]
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError("Unexpected response format from AgentiQX.") from exc

    if message.get("error"):
        raise RuntimeError("AgentiQX workflow returned an error.")

    text = message.get("text") or message.get("data", {}).get("text", "")
    text = str(text).strip()

    if not text:
        raise RuntimeError("AgentiQX returned an empty assessment.")

    return text


async def assess_hospital_bill(pdf_bytes: bytes, filename: str) -> str:
    """Send a hospital bill PDF to AgentiQX and return the ClaimWise assessment."""
    api_url, api_key = get_agentiqx_config()
    headers = {
        "Content-Type": "application/json",
        "x-api-key": api_key,
    }
    payload = build_payload(pdf_bytes, filename)

    try:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
            response = await client.post(api_url, headers=headers, json=payload)
    except httpx.TimeoutException as exc:
        raise RuntimeError("AgentiQX request timed out.") from exc
    except httpx.RequestError as exc:
        raise RuntimeError("Could not reach the AgentiQX service.") from exc

    if response.status_code >= 400:
        raise RuntimeError(f"AgentiQX request failed with status {response.status_code}.")

    try:
        response_data = response.json()
    except ValueError as exc:
        raise RuntimeError("AgentiQX returned invalid JSON.") from exc

    return extract_assessment(response_data)

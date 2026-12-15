import asyncio
import base64
import json
import os
from pathlib import Path

import httpx
from dotenv import load_dotenv

from assessment_optimizer import optimize_assessment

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


async def assess_hospital_bill_optimized(
    pdf_bytes: bytes, filename: str
) -> tuple[str, dict]:
    """Send a hospital bill PDF to AgentiQX and return (corrected_text, structured_data)."""
    api_url, api_key = get_agentiqx_config()
    headers = {
        "Content-Type": "application/json",
        "x-api-key": api_key,
    }
    payload = build_payload(pdf_bytes, filename)

    response: httpx.Response | None = None
    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
                response = await client.post(api_url, headers=headers, json=payload)
        except httpx.TimeoutException as exc:
            raise RuntimeError("AgentiQX request timed out.") from exc
        except httpx.RequestError as exc:
            raise RuntimeError("Could not reach the AgentiQX service.") from exc

        if response.status_code in (401, 502, 503, 504) and attempt == 0:
            await asyncio.sleep(1.0)
            continue
        break

    assert response is not None
    if response.status_code >= 400:
        detail = ""
        try:
            err_json = response.json()
            detail = str(err_json.get("detail") or err_json.get("message") or "").strip()
        except ValueError:
            detail = response.text.strip()
        suffix = f" ({detail[:200]})" if detail else ""
        raise RuntimeError(
            f"AgentiQX request failed with status {response.status_code}.{suffix}"
        )

    try:
        response_data = response.json()
    except ValueError as exc:
        raise RuntimeError("AgentiQX returned invalid JSON.") from exc

    raw_text = extract_assessment(response_data)
    return optimize_assessment(raw_text)


async def assess_hospital_bill(pdf_bytes: bytes, filename: str) -> str:
    """Send a hospital bill PDF to AgentiQX and return the arithmetic-verified assessment."""
    corrected_text, _ = await assess_hospital_bill_optimized(pdf_bytes, filename)
    return corrected_text

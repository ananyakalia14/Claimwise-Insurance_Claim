from datetime import date, datetime, timezone
from pathlib import Path
import re
from uuid import UUID, uuid4

from fastapi import FastAPI, File, Form, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator, model_validator

from agentiqx_client import assess_hospital_bill
from supabase_client import get_storage_bucket, get_supabase_client

MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024  # 20 MB
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

app = FastAPI(title="ClaimWise Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


def validate_pdf(file: UploadFile, pdf_bytes: bytes) -> str:
    """Validate that the uploaded file is a non-empty PDF within size limits."""
    filename = (file.filename or "").strip()
    if not filename.lower().endswith(".pdf"):
        raise ValueError("Only PDF files are allowed.")

    content_type = (file.content_type or "").lower()
    if content_type and content_type not in ("application/pdf", "application/octet-stream"):
        raise ValueError("Invalid content type. Please upload a PDF file.")

    if not pdf_bytes:
        raise ValueError("Uploaded PDF file is empty.")

    if len(pdf_bytes) > MAX_FILE_SIZE_BYTES:
        raise ValueError("PDF file exceeds the 20 MB size limit.")

    if not pdf_bytes.lstrip().startswith(b"%PDF-"):
        raise ValueError("Uploaded file is not a valid PDF document.")

    return filename


@app.get("/health")
def health_check() -> dict:
    """Return a simple status check confirming the backend is running."""
    return {
        "status": "success",
        "message": "ClaimWise backend is running",
    }


@app.post("/api/assess")
async def assess_claim(file: UploadFile = File(...)):
    """Accept a hospital bill PDF, send it to AgentiQX, and return the assessment."""
    try:
        pdf_bytes = await file.read()
        filename = validate_pdf(file, pdf_bytes)
    except ValueError as exc:
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": str(exc)},
        )
    finally:
        await file.close()

    try:
        assessment = await assess_hospital_bill(pdf_bytes, filename)
    except RuntimeError as exc:
        return JSONResponse(
            status_code=502,
            content={"status": "error", "message": str(exc)},
        )

    return {
        "status": "success",
        "message": "Claim assessment completed",
        "assessment": assessment,
    }


VALID_CLAIM_STATUSES = {
    "submitted",
    "under_review",
    "assessed",
    "approved",
    "rejected",
    "info_requested",
}


class ClaimCreate(BaseModel):
    """Payload for registering a new insurance claim."""

    patient_name: str = Field(..., min_length=1, max_length=200)
    patient_id: str | None = Field(default=None, max_length=100)
    policy_number: str = Field(..., min_length=1, max_length=100)
    hospital_name: str = Field(..., min_length=1, max_length=200)
    admission_date: date | None = None
    discharge_date: date | None = None
    diagnosis: str | None = Field(default=None, max_length=500)
    procedure: str | None = Field(default=None, max_length=500)
    claimed_amount: float = Field(..., gt=0)

    @field_validator(
        "patient_name",
        "policy_number",
        "hospital_name",
        mode="before",
    )
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        text = (value or "").strip()
        if not text:
            raise ValueError("This field is required.")
        return text

    @field_validator("patient_id", "diagnosis", "procedure", mode="before")
    @classmethod
    def strip_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        text = value.strip()
        return text or None

    @model_validator(mode="after")
    def validate_dates(self):
        if (
            self.admission_date
            and self.discharge_date
            and self.discharge_date < self.admission_date
        ):
            raise ValueError("Discharge date cannot be earlier than admission date.")
        return self


def generate_claim_reference() -> str:
    """Generate a unique human-readable claim reference."""
    date_part = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = uuid4().hex[:6].upper()
    return f"CLM-{date_part}-{suffix}"


def format_claim_record(row: dict) -> dict:
    """Flatten joined policy fields onto a claim dictionary."""
    claim = dict(row)
    policy_info = claim.pop("policies", None) or {}
    if isinstance(policy_info, dict):
        claim["policy_number"] = policy_info.get("policy_number")
        if "insurer" in policy_info:
            claim["insurer"] = policy_info.get("insurer")
        if "product_name" in policy_info:
            claim["product_name"] = policy_info.get("product_name")
        if "sum_insured" in policy_info:
            claim["sum_insured"] = policy_info.get("sum_insured")
    return claim


@app.post("/api/claims", status_code=201)
def register_claim(payload: ClaimCreate):
    """Register a new claim in Supabase after verifying the policy exists."""
    try:
        client = get_supabase_client()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    policy_res = (
        client.table("policies")
        .select("id, policy_number")
        .eq("policy_number", payload.policy_number)
        .limit(1)
        .execute()
    )
    if not policy_res.data:
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "message": f"Policy '{payload.policy_number}' does not exist.",
            },
        )

    policy = policy_res.data[0]
    record = {
        "claim_reference": generate_claim_reference(),
        "patient_name": payload.patient_name,
        "patient_id": payload.patient_id,
        "policy_id": policy["id"],
        "hospital_name": payload.hospital_name,
        "admission_date": (
            payload.admission_date.isoformat() if payload.admission_date else None
        ),
        "discharge_date": (
            payload.discharge_date.isoformat() if payload.discharge_date else None
        ),
        "diagnosis": payload.diagnosis,
        "procedure": payload.procedure,
        "claimed_amount": payload.claimed_amount,
        "status": "submitted",
    }

    insert_res = client.table("claims").insert(record).execute()
    if not insert_res.data:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": "Failed to save claim."},
        )

    saved_claim = dict(insert_res.data[0])
    saved_claim["policy_number"] = policy["policy_number"]
    return {
        "status": "success",
        "message": "Claim registered successfully.",
        "claim": saved_claim,
    }


@app.get("/api/claims")
def list_claims(
    status: str | None = Query(default=None),
    search: str | None = Query(default=None),
):
    """List saved claims with optional status filter and search."""
    try:
        client = get_supabase_client()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    query = (
        client.table("claims")
        .select("*, policies(policy_number, insurer, product_name)")
        .order("created_at", desc=True)
    )

    if status and status.strip().lower() != "all":
        normalized_status = status.strip().lower()
        if normalized_status not in VALID_CLAIM_STATUSES:
            return JSONResponse(
                status_code=400,
                content={"status": "error", "message": f"Invalid status '{status}'."},
            )
        query = query.eq("status", normalized_status)

    if search and search.strip():
        term = search.strip().replace(",", " ").replace("(", " ").replace(")", " ")
        query = query.or_(
            f"patient_name.ilike.%{term}%,claim_reference.ilike.%{term}%"
        )

    result = query.execute()
    claims = [format_claim_record(row) for row in (result.data or [])]
    return {"status": "success", "claims": claims}


@app.get("/api/claims/{claim_id}")
def get_claim(claim_id: str):
    """Return full details for a single claim by UUID."""
    try:
        UUID(claim_id)
    except ValueError:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Claim not found."},
        )

    try:
        client = get_supabase_client()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    result = (
        client.table("claims")
        .select("*, policies(policy_number, insurer, product_name, sum_insured)")
        .eq("id", claim_id)
        .limit(1)
        .execute()
    )
    if not result.data:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Claim not found."},
        )

    return {
        "status": "success",
        "claim": format_claim_record(result.data[0]),
    }


VALID_DOCUMENT_TYPES = {
    "hospital_bill",
    "discharge_summary",
    "prescription",
    "investigation_report",
    "payment_receipt",
    "other",
}


def sanitize_filename(filename: str) -> str:
    """Return a safe storage filename preserving the .pdf extension."""
    base = Path(filename).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned or "document.pdf"


@app.post("/api/claims/{claim_id}/documents", status_code=201)
async def upload_claim_documents(
    claim_id: str,
    files: list[UploadFile] = File(...),
    document_type: str = Form(default="hospital_bill"),
):
    """Validate and upload one or more PDF documents for an existing claim."""
    try:
        UUID(claim_id)
    except ValueError:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Claim not found."},
        )

    normalized_type = document_type.strip().lower()
    if normalized_type not in VALID_DOCUMENT_TYPES:
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "message": f"Invalid document_type '{document_type}'.",
            },
        )

    if not files:
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": "At least one PDF file is required."},
        )

    validated_files: list[tuple[str, bytes]] = []
    try:
        for upload in files:
            pdf_bytes = await upload.read()
            filename = validate_pdf(upload, pdf_bytes)
            validated_files.append((filename, pdf_bytes))
    except ValueError as exc:
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": str(exc)},
        )
    finally:
        for upload in files:
            await upload.close()

    try:
        client = get_supabase_client()
        bucket = get_storage_bucket()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    claim_check = (
        client.table("claims").select("id").eq("id", claim_id).limit(1).execute()
    )
    if not claim_check.data:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Claim not found."},
        )

    saved_documents: list[dict] = []
    for filename, pdf_bytes in validated_files:
        safe_name = sanitize_filename(filename)
        storage_path = f"claims/{claim_id}/{uuid4().hex}_{safe_name}"

        client.storage.from_(bucket).upload(
            path=storage_path,
            file=pdf_bytes,
            file_options={"content-type": "application/pdf"},
        )

        try:
            insert_res = (
                client.table("claim_documents")
                .insert(
                    {
                        "claim_id": claim_id,
                        "document_name": filename,
                        "document_type": normalized_type,
                        "storage_path": storage_path,
                    }
                )
                .execute()
            )
        except Exception:
            client.storage.from_(bucket).remove([storage_path])
            raise

        if insert_res.data:
            saved_documents.append(insert_res.data[0])

    return {
        "status": "success",
        "message": f"Uploaded {len(saved_documents)} document(s) successfully.",
        "documents": saved_documents,
    }


@app.get("/api/claims/{claim_id}/documents")
def list_claim_documents(claim_id: str):
    """List all uploaded document metadata records for a claim."""
    try:
        UUID(claim_id)
    except ValueError:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Claim not found."},
        )

    try:
        client = get_supabase_client()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    claim_check = (
        client.table("claims").select("id").eq("id", claim_id).limit(1).execute()
    )
    if not claim_check.data:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Claim not found."},
        )

    result = (
        client.table("claim_documents")
        .select("*")
        .eq("claim_id", claim_id)
        .order("uploaded_at", desc=True)
        .execute()
    )
    return {
        "status": "success",
        "documents": result.data or [],
    }


@app.get("/api/documents/{document_id}/url")
def get_document_signed_url(
    document_id: str,
    expires_in: int = Query(default=300, ge=60, le=3600),
):
    """Generate a short-lived signed URL for a private claim document."""
    try:
        UUID(document_id)
    except ValueError:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Document not found."},
        )

    try:
        client = get_supabase_client()
        bucket = get_storage_bucket()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    doc_res = (
        client.table("claim_documents")
        .select("id, document_name, storage_path")
        .eq("id", document_id)
        .limit(1)
        .execute()
    )
    if not doc_res.data:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Document not found."},
        )

    doc = doc_res.data[0]
    signed_res = client.storage.from_(bucket).create_signed_url(
        doc["storage_path"], expires_in
    )
    signed_url = (
        signed_res.get("signedURL")
        or signed_res.get("signedUrl")
        or signed_res.get("signed_url")
    )
    if not signed_url:
        return JSONResponse(
            status_code=502,
            content={"status": "error", "message": "Failed to generate signed URL."},
        )

    return {
        "status": "success",
        "document_id": document_id,
        "document_name": doc["document_name"],
        "signed_url": signed_url,
        "expires_in": expires_in,
    }


if FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")

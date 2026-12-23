import asyncio
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
import os
from pathlib import Path
import re
import time
from uuid import UUID, uuid4

import bcrypt
from fastapi import Depends, FastAPI, File, Form, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from agentiqx_client import assess_hospital_bill_optimized
from auth import (
    JWT_COOKIE_NAME,
    create_access_token,
    get_current_user,
    get_jwt_expire_minutes,
    require_roles,
    verify_password,
)
from db import close_db_pool, get_db_pool
from resend_client import (
    download_attachment_bytes,
    fetch_received_email_attachments,
    fetch_received_email_detail,
    fetch_received_emails,
)
from smtp_client import (
    get_smtp_config,
    render_decision_email_content,
    send_smtp_email,
    verify_smtp_connection,
)
from supabase_client import get_storage_bucket, get_supabase_client

MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024  # 20 MB


def is_cookie_secure() -> bool:
    """Return whether the JWT cookie requires HTTPS (defaults to True for production)."""
    raw = os.getenv("COOKIE_SECURE", "true").strip().lower()
    return raw not in ("false", "0", "no", "off")


LOGIN_FAILED_ATTEMPTS: dict[str, list[float]] = {}


def get_login_rate_limit_config() -> tuple[int, int]:
    """Return (max_attempts, window_seconds) for login brute-force protection."""
    try:
        max_attempts = int(os.getenv("LOGIN_MAX_ATTEMPTS", "5").strip())
    except ValueError:
        max_attempts = 5
    try:
        window_seconds = int(os.getenv("LOGIN_WINDOW_SECONDS", "300").strip())
    except ValueError:
        window_seconds = 300
    return max(1, max_attempts), max(1, window_seconds)


def get_login_rate_limit_key(request: Request, email: str) -> str:
    """Build a rate-limit key from client IP and normalized email."""
    client_ip = request.client.host if request.client else "unknown"
    return f"{client_ip}:{email.strip().lower()}"


def prune_login_attempts(key: str, now: float, window_seconds: int) -> list[float]:
    """Drop timestamps outside the active rate-limit window."""
    cutoff = now - window_seconds
    recent = [ts for ts in LOGIN_FAILED_ATTEMPTS.get(key, []) if ts > cutoff]
    if recent:
        LOGIN_FAILED_ATTEMPTS[key] = recent
    else:
        LOGIN_FAILED_ATTEMPTS.pop(key, None)
    return recent


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Manage application startup and shutdown resources."""
    yield
    await close_db_pool()


app = FastAPI(title="ClaimWise Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


class LoginRequest(BaseModel):
    """Credentials payload for operator login."""

    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned or "@" not in cleaned:
            raise ValueError("A valid email address is required.")
        return cleaned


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


@app.post("/api/auth/login")
async def login(payload: LoginRequest, request: Request, response: Response):
    """Authenticate an operator against PostgreSQL (session pooler) and issue a JWT."""
    max_attempts, window_seconds = get_login_rate_limit_config()
    rate_key = get_login_rate_limit_key(request, payload.email)
    now = time.monotonic()
    recent_attempts = prune_login_attempts(rate_key, now, window_seconds)
    if len(recent_attempts) >= max_attempts:
        return JSONResponse(
            status_code=429,
            content={
                "status": "error",
                "message": "Too many failed login attempts. Please try again later.",
            },
        )

    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    async with pool.acquire() as conn:
        user = await conn.fetchrow(
            """
            SELECT id, email, full_name, password_hash, role,
                   employment_type, department, expires_at, approval_status, is_active
            FROM users
            WHERE lower(email) = $1
            LIMIT 1
            """,
            payload.email,
        )
        if not user or not verify_password(payload.password, user["password_hash"]):
            LOGIN_FAILED_ATTEMPTS.setdefault(rate_key, []).append(time.monotonic())
            return JSONResponse(
                status_code=401,
                content={"status": "error", "message": "Invalid email or password."},
            )

        if user["approval_status"] != "approved":
            return JSONResponse(
                status_code=403,
                content={"status": "error", "message": "Account is pending admin approval."},
            )

        if not user["is_active"]:
            return JSONResponse(
                status_code=403,
                content={"status": "error", "message": "Account is disabled."},
            )

        if user["expires_at"] and user["expires_at"] <= datetime.now(timezone.utc):
            return JSONResponse(
                status_code=403,
                content={"status": "error", "message": "Account access has expired."},
            )

        await conn.execute(
            "UPDATE users SET last_login_at = now() WHERE id = $1",
            user["id"],
        )

    LOGIN_FAILED_ATTEMPTS.pop(rate_key, None)

    user_data = {
        "id": str(user["id"]),
        "email": user["email"],
        "full_name": user["full_name"],
        "role": user["role"],
        "employment_type": user["employment_type"],
        "department": user["department"] or "",
    }
    token = create_access_token(user_data)
    max_age = get_jwt_expire_minutes() * 60
    response.set_cookie(
        key=JWT_COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=is_cookie_secure(),
        path="/",
        max_age=max_age,
    )
    return {
        "status": "success",
        "access_token": token,
        "token_type": "bearer",
        "user": user_data,
    }


@app.get("/api/auth/me")
def get_me(current_user: dict = Depends(get_current_user)):
    """Return the currently authenticated user's profile from the JWT."""
    return {"status": "success", "user": current_user}


@app.post("/api/auth/logout")
def logout(response: Response):
    """Clear the JWT session cookie."""
    response.delete_cookie(
        key=JWT_COOKIE_NAME,
        path="/",
        samesite="lax",
        secure=is_cookie_secure(),
    )
    return {"status": "success", "message": "Signed out."}


async def assess_and_forward_pdf(
    pdf_bytes: bytes,
    filename: str,
    *,
    claim_id: str | None = None,
    actor_email: str = "system@claimwise.com",
    patient_hint: str | None = None,
) -> tuple[str, dict, str | None, str | None]:
    """Run AgentiQX + arithmetic optimizer on a PDF and forward the claim to Human Reviews."""
    assessment, structured_assessment = await assess_hospital_bill_optimized(
        pdf_bytes, filename
    )

    forwarded_claim_id: str | None = None
    forwarded_claim_ref: str | None = None
    clean_claim_id = claim_id.strip() if claim_id and claim_id.strip() else ""

    try:
        client = get_supabase_client()

        if not clean_claim_id:
            base_title = (
                patient_hint
                or Path(filename).stem.replace("_", " ").replace("-", " ").strip()
            )
            claim_ref = generate_claim_reference()
            new_claim_res = (
                client.table("claims")
                .insert(
                    {
                        "claim_reference": claim_ref,
                        "patient_name": base_title[:80] or "Hospital Bill Patient",
                        "hospital_name": "Pending Verification",
                        "claimed_amount": 0,
                        "status": "assessed",
                    }
                )
                .execute()
            )
            if new_claim_res.data:
                clean_claim_id = str(new_claim_res.data[0]["id"])
                forwarded_claim_ref = claim_ref
        else:
            UUID(clean_claim_id)
            upd = (
                client.table("claims")
                .update({"status": "assessed"})
                .eq("id", clean_claim_id)
                .execute()
            )
            if upd.data:
                forwarded_claim_ref = upd.data[0].get("claim_reference")

        if clean_claim_id:
            score_val = structured_assessment.get("eligibility_score")
            readiness_pct = (
                round(float(score_val) * 10, 2)
                if isinstance(score_val, (int, float))
                else None
            )
            client.table("claim_assessments").insert(
                {
                    "claim_id": clean_claim_id,
                    "ai_response": {
                        "raw_text": assessment,
                        "structured": structured_assessment,
                    },
                    "financial_summary": structured_assessment.get(
                        "financial_calculations", {}
                    ),
                    "readiness_score": readiness_pct,
                    "recommendation": structured_assessment.get(
                        "ai_recommendation", ""
                    ),
                }
            ).execute()

            client.table("claim_activity").insert(
                {
                    "claim_id": clean_claim_id,
                    "activity_type": "assessment_completed",
                    "description": f"AI hospital bill assessment completed for {filename} ({actor_email}) and forwarded to Human Review.",
                }
            ).execute()

            try:
                bucket = get_storage_bucket()
                safe_name = sanitize_filename(filename)
                storage_path = f"{clean_claim_id}/hospital_bill/{uuid4().hex}_{safe_name}"
                client.storage.from_(bucket).upload(
                    path=storage_path,
                    file=pdf_bytes,
                    file_options={"content-type": "application/pdf"},
                )
                client.table("claim_documents").insert(
                    {
                        "claim_id": clean_claim_id,
                        "document_name": filename,
                        "document_type": "hospital_bill",
                        "storage_path": storage_path,
                    }
                ).execute()
            except Exception as storage_exc:
                print(f"[assess] Warning: PDF storage upload failed: {storage_exc}")

            forwarded_claim_id = clean_claim_id
    except Exception as db_exc:
        print(f"[assess] Warning: Failed to forward claim to review queue: {db_exc}")

    return assessment, structured_assessment, forwarded_claim_id, forwarded_claim_ref


@app.post("/api/assess")
async def assess_claim(
    file: UploadFile = File(...),
    claim_id: str | None = Form(default=None),
    current_user: dict = Depends(require_roles("admin", "employee")),
):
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
        (
            assessment,
            structured_assessment,
            forwarded_claim_id,
            forwarded_claim_ref,
        ) = await assess_and_forward_pdf(
            pdf_bytes,
            filename,
            claim_id=claim_id,
            actor_email=current_user["email"],
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=502,
            content={"status": "error", "message": str(exc)},
        )

    return {
        "status": "success",
        "message": (
            "Claim assessment completed and forwarded to Human Reviews."
            if forwarded_claim_id
            else "Claim assessment completed"
        ),
        "assessment": assessment,
        "structured_assessment": structured_assessment,
        "forwarded_claim_id": forwarded_claim_id,
        "forwarded_claim_reference": forwarded_claim_ref,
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
def register_claim(
    payload: ClaimCreate,
    current_user: dict = Depends(require_roles("admin", "employee")),
):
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
    current_user: dict = Depends(get_current_user),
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
def get_claim(
    claim_id: str,
    current_user: dict = Depends(get_current_user),
):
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
    current_user: dict = Depends(require_roles("admin", "employee")),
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
def list_claim_documents(
    claim_id: str,
    current_user: dict = Depends(get_current_user),
):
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
    current_user: dict = Depends(get_current_user),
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


class PolicyCreate(BaseModel):
    """Payload for creating a new insurance policy."""

    policy_number: str = Field(..., min_length=2)
    insurer: str = Field(..., min_length=2)
    product_name: str = Field(..., min_length=2)
    start_date: date
    end_date: date
    sum_insured: float = Field(..., ge=0)

    @field_validator("policy_number", "insurer", "product_name")
    @classmethod
    def strip_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be empty.")
        return cleaned

    @model_validator(mode="after")
    def validate_dates(self) -> "PolicyCreate":
        if self.end_date < self.start_date:
            raise ValueError("End date cannot be earlier than start date.")
        return self


@app.get("/api/policies")
def list_policies(
    search: str | None = Query(default=None),
    insurer: str | None = Query(default=None),
    current_user: dict = Depends(get_current_user),
):
    """List insurance policies from Supabase."""
    try:
        client = get_supabase_client()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    query = client.table("policies").select("*").order("created_at", desc=True)
    if insurer and insurer.strip().lower() != "all":
        query = query.eq("insurer", insurer.strip())
    if search and search.strip():
        term = search.strip().replace(",", " ").replace("(", " ").replace(")", " ")
        query = query.or_(
            f"policy_number.ilike.%{term}%,insurer.ilike.%{term}%,product_name.ilike.%{term}%"
        )

    result = query.execute()
    return {"status": "success", "policies": result.data or []}


@app.post("/api/policies", status_code=201)
def create_policy(
    payload: PolicyCreate,
    current_user: dict = Depends(require_roles("admin")),
):
    """Create a new policy record in Supabase."""
    try:
        client = get_supabase_client()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": str(exc)},
        )

    existing = (
        client.table("policies")
        .select("id")
        .eq("policy_number", payload.policy_number)
        .limit(1)
        .execute()
    )
    if existing.data:
        return JSONResponse(
            status_code=400,
            content={
                "status": "error",
                "message": f"Policy '{payload.policy_number}' already exists.",
            },
        )

    res = (
        client.table("policies")
        .insert(
            {
                "policy_number": payload.policy_number,
                "insurer": payload.insurer,
                "product_name": payload.product_name,
                "start_date": payload.start_date.isoformat(),
                "end_date": payload.end_date.isoformat(),
                "sum_insured": payload.sum_insured,
            }
        )
        .execute()
    )
    if not res.data:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": "Failed to save policy."},
        )
    return {
        "status": "success",
        "message": "Policy created successfully.",
        "policy": res.data[0],
    }


VALID_REVIEW_DECISIONS = {"approved", "rejected", "partial", "info_requested"}


class ReviewCreate(BaseModel):
    """Payload for persisting a human adjudication decision."""

    final_decision: str
    comments: str | None = None
    reviewer_name: str | None = None
    customer_email: str | None = None

    @field_validator("customer_email")
    @classmethod
    def validate_customer_email(cls, value: str | None) -> str | None:
        cleaned = (value or "").strip().lower()
        if not cleaned:
            return None
        if "@" not in cleaned or "." not in cleaned.rsplit("@", 1)[-1]:
            raise ValueError("Enter a valid customer email address.")
        return cleaned

    @field_validator("final_decision")
    @classmethod
    def validate_decision(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in VALID_REVIEW_DECISIONS:
            raise ValueError(
                f"Invalid decision '{value}'. Must be one of: {', '.join(sorted(VALID_REVIEW_DECISIONS))}."
            )
        return cleaned


@app.get("/api/claims/{claim_id}/reviews")
def list_claim_reviews(
    claim_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return human review decisions for a claim."""
    try:
        UUID(claim_id)
        client = get_supabase_client()
    except ValueError:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Claim not found."}
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    res = (
        client.table("claim_reviews")
        .select("*")
        .eq("claim_id", claim_id)
        .order("decision_date", desc=True)
        .execute()
    )
    return {"status": "success", "reviews": res.data or []}


@app.post("/api/claims/{claim_id}/reviews", status_code=201)
async def create_claim_review(
    claim_id: str,
    payload: ReviewCreate,
    current_user: dict = Depends(require_roles("admin", "reviewer")),
):
    """Persist a human review decision, update claim status, and notify customer via Gmail SMTP."""
    try:
        UUID(claim_id)
        client = get_supabase_client()
    except ValueError:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Claim not found."}
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    claim_check = (
        client.table("claims")
        .select(
            "id, claim_reference, patient_name, hospital_name, claimed_amount, "
            "admission_date, discharge_date, policies(policy_number, insurer)"
        )
        .eq("id", claim_id)
        .limit(1)
        .execute()
    )
    if not claim_check.data:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Claim not found."}
        )

    claim_row = claim_check.data[0]
    reviewer_name = (
        (payload.reviewer_name or "").strip()
        or current_user.get("full_name")
        or current_user["email"]
    )
    review_res = (
        client.table("claim_reviews")
        .insert(
            {
                "claim_id": claim_id,
                "reviewer_name": reviewer_name,
                "final_decision": payload.final_decision,
                "comments": (payload.comments or "").strip() or None,
            }
        )
        .execute()
    )
    if not review_res.data:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": "Failed to save review."},
        )

    next_status = (
        "approved"
        if payload.final_decision in ("approved", "partial")
        else payload.final_decision
    )
    client.table("claims").update({"status": next_status}).eq("id", claim_id).execute()

    note_suffix = f" Note: {payload.comments.strip()}" if payload.comments and payload.comments.strip() else ""
    client.table("claim_activity").insert(
        {
            "claim_id": claim_id,
            "activity_type": "human_review",
            "description": f"Reviewer {reviewer_name} recorded decision '{payload.final_decision}'.{note_suffix}",
        }
    ).execute()

    # Best-effort customer notification via Gmail SMTP (never duplicate a sent decision email)
    email_notification: dict = {"status": "skipped", "reason": "No customer email found."}
    try:
        pool = await get_db_pool()
        async with pool.acquire() as conn:
            linked_customer_email = await conn.fetchval(
                """
                SELECT sender_email
                FROM claim_communications
                WHERE claim_id = $1
                  AND direction = 'inbound'
                  AND sender_email IS NOT NULL
                  AND sender_email <> ''
                ORDER BY created_at DESC
                LIMIT 1
                """,
                claim_id,
            )
            customer_email = payload.customer_email or linked_customer_email

            if customer_email:
                policy_info = claim_row.get("policies")
                if isinstance(policy_info, list):
                    policy_info = policy_info[0] if policy_info else {}
                elif not isinstance(policy_info, dict):
                    policy_info = {}

                subject, body, html_body = render_decision_email_content(
                    payload.final_decision,
                    claim_reference=str(claim_row.get("claim_reference") or claim_id),
                    patient_name=claim_row.get("patient_name"),
                    hospital_name=claim_row.get("hospital_name"),
                    claimed_amount=claim_row.get("claimed_amount"),
                    admission_date=claim_row.get("admission_date"),
                    discharge_date=claim_row.get("discharge_date"),
                    policy_number=policy_info.get("policy_number"),
                    insurer=policy_info.get("insurer"),
                )
                already_sent = await conn.fetchval(
                    """
                    SELECT 1
                    FROM claim_communications
                    WHERE claim_id = $1
                      AND direction = 'outbound'
                      AND delivery_status = 'sent'
                      AND subject = $2
                    LIMIT 1
                    """,
                    claim_id,
                    subject,
                )
                if already_sent:
                    email_notification = {
                        "status": "skipped",
                        "reason": "Notification already sent for this decision.",
                        "recipient_email": customer_email,
                    }
                else:
                    try:
                        delivery = await send_smtp_email(
                            to_email=customer_email,
                            subject=subject,
                            text_body=body,
                            html_body=html_body,
                        )
                        await conn.execute(
                            """
                            INSERT INTO claim_communications (
                                claim_id, channel, direction, sender_email, recipient_email,
                                subject, message_text, provider, provider_message_id, delivery_status
                            )
                            VALUES ($1, 'email', 'outbound', $2, $3, $4, $5, 'gmail_smtp', $6, 'sent')
                            """,
                            claim_id,
                            delivery["from_email"],
                            customer_email,
                            subject,
                            body,
                            delivery["provider_message_id"],
                        )
                        await conn.execute(
                            """
                            INSERT INTO claim_activity (claim_id, activity_type, description)
                            VALUES ($1, 'email_sent', $2)
                            """,
                            claim_id,
                            f"Decision email ({payload.final_decision}) sent to {customer_email} via Gmail SMTP.",
                        )
                        email_notification = {
                            "status": "sent",
                            "recipient_email": customer_email,
                            "provider": "gmail_smtp",
                        }
                    except RuntimeError as smtp_exc:
                        sender_fallback = ""
                        try:
                            sender_fallback = get_smtp_config()["from_email"]
                        except RuntimeError:
                            sender_fallback = os.getenv("SMTP_FROM_EMAIL", "").strip() or "unknown@sender"
                        await conn.execute(
                            """
                            INSERT INTO claim_communications (
                                claim_id, channel, direction, sender_email, recipient_email,
                                subject, message_text, provider, provider_message_id, delivery_status
                            )
                            VALUES ($1, 'email', 'outbound', $2, $3, $4, $5, 'gmail_smtp', NULL, 'failed')
                            """,
                            claim_id,
                            sender_fallback,
                            customer_email,
                            subject,
                            body,
                        )
                        await conn.execute(
                            """
                            INSERT INTO claim_activity (claim_id, activity_type, description)
                            VALUES ($1, 'email_failed', $2)
                            """,
                            claim_id,
                            f"Failed to send decision email ({payload.final_decision}) to {customer_email}: {smtp_exc}",
                        )
                        email_notification = {
                            "status": "failed",
                            "recipient_email": customer_email,
                            "error": str(smtp_exc),
                        }
    except Exception as notif_exc:
        email_notification = {
            "status": "failed",
            "error": f"Notification lookup failed ({notif_exc.__class__.__name__}).",
        }

    return {
        "status": "success",
        "message": "Review decision saved.",
        "review": review_res.data[0],
        "claim_status": next_status,
        "email_notification": email_notification,
    }


class ActivityCreate(BaseModel):
    """Payload for logging a claim activity or internal communication note."""

    activity_type: str = Field(default="note", min_length=1)
    description: str = Field(..., min_length=1)


@app.get("/api/claims/{claim_id}/activity")
def list_claim_activity(
    claim_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return activity log entries for a claim."""
    try:
        UUID(claim_id)
        client = get_supabase_client()
    except ValueError:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Claim not found."}
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    res = (
        client.table("claim_activity")
        .select("*")
        .eq("claim_id", claim_id)
        .order("created_at", desc=True)
        .execute()
    )
    return {"status": "success", "activity": res.data or []}


@app.post("/api/claims/{claim_id}/activity", status_code=201)
def create_claim_activity(
    claim_id: str,
    payload: ActivityCreate,
    current_user: dict = Depends(get_current_user),
):
    """Persist an activity or internal communication note for a claim."""
    try:
        UUID(claim_id)
        client = get_supabase_client()
    except ValueError:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Claim not found."}
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    res = (
        client.table("claim_activity")
        .insert(
            {
                "claim_id": claim_id,
                "activity_type": payload.activity_type.strip(),
                "description": payload.description.strip(),
            }
        )
        .execute()
    )
    if not res.data:
        return JSONResponse(
            status_code=500,
            content={"status": "error", "message": "Failed to log activity."},
        )
    return {"status": "success", "activity": res.data[0]}


@app.get("/api/claims/{claim_id}/assessments")
def list_claim_assessments(
    claim_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return saved AI assessments for a claim."""
    try:
        UUID(claim_id)
        client = get_supabase_client()
    except ValueError:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Claim not found."}
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    res = (
        client.table("claim_assessments")
        .select("*")
        .eq("claim_id", claim_id)
        .order("created_at", desc=True)
        .execute()
    )
    return {"status": "success", "assessments": res.data or []}


class CommunicationSendRequest(BaseModel):
    """Payload for sending an email via Resend and logging it to PostgreSQL."""

    recipient_email: str = Field(..., min_length=3)
    customer_name: str | None = None
    claim_reference: str | None = None
    subject: str = Field(..., min_length=1)
    body: str = Field(..., min_length=1)
    category: str = Field(default="Status Enquiry")

    @field_validator("recipient_email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        cleaned = value.strip()
        if "@" not in cleaned:
            raise ValueError("A valid recipient email address is required.")
        return cleaned


@app.get("/api/communications")
async def list_communications(
    category: str | None = Query(default=None),
    search: str | None = Query(default=None),
    current_user: dict = Depends(get_current_user),
):
    """Sync received emails from Resend and list all communications from PostgreSQL."""
    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    # Best-effort sync of inbound emails from Resend Receiving API
    try:
        received = await fetch_received_emails()
    except Exception:
        received = []

    new_comm_ids_to_process: list[str] = []
    async with pool.acquire() as conn:
        for mail in received:
            mail_id = str(mail.get("id") or "").strip()
            if not mail_id:
                continue
            exists = await conn.fetchval(
                "SELECT 1 FROM claim_communications WHERE provider_message_id = $1 LIMIT 1",
                mail_id,
            )
            if exists:
                continue

            sender = str(mail.get("from") or "unknown@sender").strip()
            to_list = mail.get("to") or []
            recipient = (
                ", ".join(str(x).strip() for x in to_list if x)
                if isinstance(to_list, list)
                else str(to_list).strip()
            ) or "claims@claimwise.com"
            subj = str(mail.get("subject") or "").strip() or "(No Subject)"
            attachments = mail.get("attachments") or []
            att_names = [
                str(a.get("filename"))
                for a in attachments
                if isinstance(a, dict) and a.get("filename")
            ]
            has_pdf = any(
                isinstance(a, dict)
                and (
                    str(a.get("content_type", "")).lower() == "application/pdf"
                    or str(a.get("filename", "")).lower().endswith(".pdf")
                )
                for a in attachments
            )
            body_text = (
                f"Attachments: {', '.join(att_names)}"
                if att_names
                else "(Received via Resend)"
            )

            claim_id = None
            ref_match = re.search(r"\bCLM-[A-Z0-9-]+\b", subj, re.IGNORECASE)
            if ref_match:
                claim_id = await conn.fetchval(
                    "SELECT id FROM claims WHERE upper(claim_reference) = upper($1) LIMIT 1",
                    ref_match.group(0),
                )

            inserted_id = await conn.fetchval(
                """
                INSERT INTO claim_communications (
                    claim_id, channel, direction, sender_email, recipient_email,
                    subject, message_text, provider, provider_message_id, delivery_status
                )
                VALUES ($1, 'email', 'inbound', $2, $3, $4, $5, 'resend', $6, 'received')
                RETURNING id
                """,
                claim_id,
                sender,
                recipient,
                subj,
                body_text,
                mail_id,
            )
            if inserted_id and has_pdf and not claim_id:
                new_comm_ids_to_process.append(str(inserted_id))

        rows = await conn.fetch(
            """
            SELECT cc.id, cc.claim_id, c.claim_reference, c.patient_name AS customer_name,
                   cc.channel, cc.direction, cc.sender_email, cc.recipient_email,
                   cc.subject, cc.message_text, cc.provider, cc.provider_message_id,
                   cc.delivery_status, cc.created_at
            FROM claim_communications cc
            LEFT JOIN claims c ON c.id = cc.claim_id
            ORDER BY cc.created_at DESC
            LIMIT 200
            """
        )

    items = []
    q = (search or "").strip().lower()
    cat_filter = (category or "").strip()
    for r in rows:
        item = {
            "id": str(r["id"]),
            "claim_id": str(r["claim_id"]) if r["claim_id"] else None,
            "claim_reference": r["claim_reference"],
            "recipient_email": r["recipient_email"] or "",
            "sender_email": r["sender_email"] or "",
            "customer_name": r["customer_name"],
            "subject": r["subject"] or "",
            "body": r["message_text"] or "",
            "category": r["channel"] or "email",
            "direction": r["direction"],
            "processing_status": r["delivery_status"],
            "provider_message_id": r["provider_message_id"],
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
        }
        if cat_filter and cat_filter.lower() != "all" and item["category"] != cat_filter:
            continue
        if q:
            haystack = " ".join(
                filter(
                    None,
                    [
                        item["recipient_email"],
                        item["sender_email"],
                        item["customer_name"],
                        item["claim_reference"],
                        item["subject"],
                    ],
                )
            ).lower()
            if q not in haystack:
                continue
        items.append(item)

    for cid in new_comm_ids_to_process:
        asyncio.create_task(process_inbound_communication_pipeline(cid))

    return {"status": "success", "communications": items}


PROCESSING_COMM_IDS: set[str] = set()


async def process_inbound_communication_pipeline(
    comm_id: str,
    actor_email: str = "automation@claimwise.com",
) -> dict:
    """Download an inbound email's PDF attachment, run AgentiQX, and forward to Human Reviews."""
    if comm_id in PROCESSING_COMM_IDS:
        return {"_error_status": 409, "_error_message": "This email is already being processed by AgentiQX. Please wait a moment and refresh."}
    PROCESSING_COMM_IDS.add(comm_id)

    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        PROCESSING_COMM_IDS.discard(comm_id)
        return {"_error_status": 500, "_error_message": str(exc)}

    try:
        async with pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT id, claim_id, sender_email, subject, provider, provider_message_id, delivery_status
                FROM claim_communications
                WHERE id = $1
                LIMIT 1
                """,
                comm_id,
            )
            if not row:
                return {"_error_status": 404, "_error_message": "Communication not found."}
            if not row["provider_message_id"]:
                return {"_error_status": 400, "_error_message": "Communication is missing a Resend message ID."}
            if row["claim_id"]:
                return {
                    "claim_id": str(row["claim_id"]),
                    "already_processed": True,
                }

        raw_atts = await fetch_received_email_attachments(row["provider_message_id"])
        pdf_att = next(
            (
                a
                for a in raw_atts
                if isinstance(a, dict)
                and a.get("download_url")
                and (
                    str(a.get("content_type", "")).lower() == "application/pdf"
                    or str(a.get("filename", "")).lower().endswith(".pdf")
                )
            ),
            None,
        )
        if not pdf_att:
            raise RuntimeError("No PDF attachment found on this email.")

        pdf_bytes = await download_attachment_bytes(str(pdf_att["download_url"]))
        filename = str(pdf_att.get("filename") or "hospital_bill.pdf")
        sender_hint = str(row["sender_email"] or "").split("@")[0].replace(".", " ").strip()
        patient_hint = sender_hint or Path(filename).stem

        (
            _assessment,
            structured_assessment,
            forwarded_claim_id,
            forwarded_claim_ref,
        ) = await assess_and_forward_pdf(
            pdf_bytes,
            filename,
            claim_id=str(row["claim_id"]) if row["claim_id"] else None,
            actor_email=actor_email,
            patient_hint=patient_hint,
        )
        if not forwarded_claim_id:
            raise RuntimeError("Failed to create or forward claim to Human Reviews.")

        async with pool.acquire() as conn:
            await conn.execute(
                """
                UPDATE claim_communications
                SET claim_id = $1
                WHERE id = $2
                """,
                forwarded_claim_id,
                comm_id,
            )

        return {
            "claim_id": forwarded_claim_id,
            "claim_reference": forwarded_claim_ref,
            "structured_assessment": structured_assessment,
        }
    finally:
        PROCESSING_COMM_IDS.discard(comm_id)


@app.post("/api/communications/{comm_id}/process")
async def process_communication_endpoint(
    comm_id: str,
    current_user: dict = Depends(require_roles("admin", "employee")),
):
    """Run the AgentiQX pipeline on an inbound email's PDF and forward to Human Reviews."""
    try:
        UUID(comm_id)
    except ValueError:
        return JSONResponse(
            status_code=404,
            content={"status": "error", "message": "Communication not found."},
        )

    try:
        result = await process_inbound_communication_pipeline(
            comm_id, actor_email=current_user["email"]
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=502,
            content={"status": "error", "message": str(exc)},
        )

    if "_error_status" in result:
        return JSONResponse(
            status_code=result["_error_status"],
            content={"status": "error", "message": result["_error_message"]},
        )

    return {
        "status": "success",
        "message": "Email PDF processed via AgentiQX and forwarded to Human Reviews.",
        **result,
    }


@app.get("/api/communications/{comm_id}/detail")
async def get_communication_detail(
    comm_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return full email body and attachment metadata (fetching from Resend if inbound)."""
    try:
        UUID(comm_id)
        pool = await get_db_pool()
    except ValueError:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Communication not found."}
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, provider, provider_message_id, direction, message_text
            FROM claim_communications
            WHERE id = $1
            LIMIT 1
            """,
            comm_id,
        )
    if not row:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Communication not found."}
        )

    body_text = row["message_text"] or ""
    attachments: list[dict] = []

    if row["provider"] == "resend" and row["direction"] == "inbound" and row["provider_message_id"]:
        mail_id = row["provider_message_id"]
        detail = await fetch_received_email_detail(mail_id)
        if detail:
            raw_text = str(detail.get("text") or "").strip()
            if raw_text:
                body_text = raw_text
        raw_atts = await fetch_received_email_attachments(mail_id)
        for att in raw_atts:
            if isinstance(att, dict) and att.get("id"):
                attachments.append(
                    {
                        "id": str(att["id"]),
                        "filename": str(att.get("filename") or "attachment.pdf"),
                        "content_type": str(att.get("content_type") or "application/pdf"),
                        "size": int(att.get("size") or 0),
                    }
                )

    return {
        "status": "success",
        "body": body_text,
        "attachments": attachments,
    }


@app.get("/api/communications/{comm_id}/attachments/{attachment_id}/view")
async def view_communication_attachment(
    comm_id: str,
    attachment_id: str,
    download: bool = Query(default=False),
    current_user: dict = Depends(get_current_user),
):
    """Stream a Resend email attachment inline (for in-browser PDF viewing) or as download."""
    try:
        UUID(comm_id)
        pool = await get_db_pool()
    except ValueError:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Communication not found."}
        )
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT provider, provider_message_id
            FROM claim_communications
            WHERE id = $1
            LIMIT 1
            """,
            comm_id,
        )
    if not row or not row["provider_message_id"]:
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Attachment not found."}
        )

    raw_atts = await fetch_received_email_attachments(row["provider_message_id"])
    target = next(
        (a for a in raw_atts if isinstance(a, dict) and str(a.get("id")) == attachment_id),
        None,
    )
    if not target or not target.get("download_url"):
        return JSONResponse(
            status_code=404, content={"status": "error", "message": "Attachment not found."}
        )

    try:
        file_bytes = await download_attachment_bytes(str(target["download_url"]))
    except RuntimeError as exc:
        return JSONResponse(
            status_code=502, content={"status": "error", "message": str(exc)}
        )

    filename = sanitize_filename(str(target.get("filename") or "attachment.pdf"))
    content_type = str(target.get("content_type") or "application/pdf")
    disposition = "attachment" if download else "inline"
    return Response(
        content=file_bytes,
        media_type=content_type,
        headers={
            "Content-Disposition": f'{disposition}; filename="{filename}"',
        },
    )


@app.get("/api/communications/smtp-test")
async def test_smtp_connectivity(
    current_user: dict = Depends(require_roles("admin")),
):
    """Admin-only safe SMTP STARTTLS connectivity check (does not send an email)."""
    try:
        result = await verify_smtp_connection()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=502,
            content={"status": "error", "message": str(exc)},
        )
    return {"status": "success", "smtp": result}


@app.post("/api/communications/send", status_code=201)
async def send_communication(
    payload: CommunicationSendRequest,
    current_user: dict = Depends(require_roles("admin", "employee", "merchant")),
):
    """Send an outbound email via Gmail SMTP (STARTTLS) and record status in PostgreSQL."""
    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    claim_ref = (payload.claim_reference or "").strip() or None
    claim_id = None
    customer_name = (payload.customer_name or "").strip() or None
    async with pool.acquire() as conn:
        if claim_ref:
            claim_row = await conn.fetchrow(
                "SELECT id, patient_name FROM claims WHERE claim_reference = $1 LIMIT 1",
                claim_ref,
            )
            if claim_row:
                claim_id = claim_row["id"]
                if not customer_name:
                    customer_name = claim_row["patient_name"]

    subject_clean = payload.subject.strip()
    body_clean = payload.body.strip()

    try:
        delivery = await send_smtp_email(
            to_email=payload.recipient_email,
            subject=subject_clean,
            text_body=body_clean,
        )
    except RuntimeError as exc:
        sender_fallback = os.getenv("SMTP_FROM_EMAIL", "").strip() or "unknown@sender"
        async with pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO claim_communications (
                    claim_id, channel, direction, sender_email, recipient_email,
                    subject, message_text, provider, provider_message_id, delivery_status
                )
                VALUES ($1, 'email', 'outbound', $2, $3, $4, $5, 'gmail_smtp', NULL, 'failed')
                """,
                claim_id,
                sender_fallback,
                payload.recipient_email,
                subject_clean,
                body_clean,
            )
            if claim_id:
                await conn.execute(
                    """
                    INSERT INTO claim_activity (claim_id, activity_type, description)
                    VALUES ($1, 'email_failed', $2)
                    """,
                    claim_id,
                    f"Failed to send email to {payload.recipient_email}: {exc}",
                )
        return JSONResponse(
            status_code=502, content={"status": "error", "message": str(exc)}
        )

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO claim_communications (
                claim_id, channel, direction, sender_email, recipient_email,
                subject, message_text, provider, provider_message_id, delivery_status
            )
            VALUES ($1, 'email', 'outbound', $2, $3, $4, $5, 'gmail_smtp', $6, 'sent')
            RETURNING id, claim_id, channel, direction, sender_email, recipient_email,
                      subject, message_text, provider, provider_message_id,
                      delivery_status, created_at
            """,
            claim_id,
            delivery["from_email"],
            payload.recipient_email,
            subject_clean,
            body_clean,
            delivery["provider_message_id"],
        )

        if claim_id:
            await conn.execute(
                """
                INSERT INTO claim_activity (claim_id, activity_type, description)
                VALUES ($1, 'email_sent', $2)
                """,
                claim_id,
                f"Email sent to {payload.recipient_email}: {subject_clean}",
            )

    return {
        "status": "success",
        "message": "Email sent via Gmail SMTP and logged.",
        "communication": {
            "id": str(row["id"]),
            "claim_id": str(row["claim_id"]) if row["claim_id"] else None,
            "claim_reference": claim_ref,
            "recipient_email": row["recipient_email"],
            "sender_email": row["sender_email"],
            "customer_name": customer_name,
            "subject": row["subject"],
            "body": row["message_text"],
            "category": row["channel"],
            "direction": row["direction"],
            "processing_status": row["delivery_status"],
            "provider_message_id": row["provider_message_id"],
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
        },
    }


VALID_ORG_ROLES = {"admin", "employee", "reviewer", "merchant"}
VALID_EMPLOYMENT_TYPES = {"permanent", "intern"}
VALID_APPROVAL_STATUSES = {"pending", "approved", "rejected"}


class UserCreate(BaseModel):
    """Admin-only payload for creating an employee, reviewer, or admin user."""

    email: str = Field(..., min_length=3)
    full_name: str = Field(..., min_length=2)
    password: str = Field(..., min_length=8)
    role: str = Field(default="employee")
    employment_type: str = Field(default="permanent")
    department: str | None = None
    expires_at: datetime | None = None
    approval_status: str = Field(default="approved")
    is_active: bool = True

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned:
            raise ValueError("A valid email address is required.")
        return cleaned

    @field_validator("role")
    @classmethod
    def validate_role(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in VALID_ORG_ROLES:
            raise ValueError("Role must be one of: admin, employee, reviewer, merchant.")
        return cleaned

    @field_validator("employment_type")
    @classmethod
    def validate_emp_type(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in VALID_EMPLOYMENT_TYPES:
            raise ValueError("employment_type must be 'permanent' or 'intern'.")
        return cleaned

    @field_validator("approval_status")
    @classmethod
    def validate_approval(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in VALID_APPROVAL_STATUSES:
            raise ValueError("approval_status must be pending, approved, or rejected.")
        return cleaned


class UserUpdate(BaseModel):
    """Admin-only payload for updating role, approval, activation, or expiry."""

    role: str | None = None
    employment_type: str | None = None
    department: str | None = None
    expires_at: datetime | None = None
    approval_status: str | None = None
    is_active: bool | None = None

    @field_validator("role")
    @classmethod
    def validate_role(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if cleaned not in VALID_ORG_ROLES:
            raise ValueError("Role must be one of: admin, employee, reviewer, merchant.")
        return cleaned

    @field_validator("employment_type")
    @classmethod
    def validate_emp_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if cleaned not in VALID_EMPLOYMENT_TYPES:
            raise ValueError("employment_type must be 'permanent' or 'intern'.")
        return cleaned

    @field_validator("approval_status")
    @classmethod
    def validate_approval(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if cleaned not in VALID_APPROVAL_STATUSES:
            raise ValueError("approval_status must be pending, approved, or rejected.")
        return cleaned


def _format_user_row(row) -> dict:
    return {
        "id": str(row["id"]),
        "email": row["email"],
        "full_name": row["full_name"],
        "role": row["role"],
        "employment_type": row["employment_type"],
        "department": row["department"] or "",
        "expires_at": row["expires_at"].isoformat() if row["expires_at"] else None,
        "approval_status": row["approval_status"],
        "is_active": bool(row["is_active"]),
        "last_login_at": row["last_login_at"].isoformat() if row["last_login_at"] else None,
        "created_at": row["created_at"].isoformat() if row["created_at"] else None,
    }


@app.get("/api/users")
async def list_users(
    current_user: dict = Depends(require_roles("admin")),
):
    """Admin-only: list all organization users."""
    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(exc)})

    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id, email, full_name, role, employment_type, department,
                   expires_at, approval_status, is_active, last_login_at, created_at
            FROM users
            ORDER BY created_at DESC
            """
        )
    return {"status": "success", "users": [_format_user_row(r) for r in rows]}


@app.post("/api/users", status_code=201)
async def create_user(
    payload: UserCreate,
    current_user: dict = Depends(require_roles("admin")),
):
    """Admin-only: create a new employee, reviewer, or admin account."""
    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(exc)})

    pw_hash = bcrypt.hashpw(
        payload.password.encode("utf-8"),
        bcrypt.gensalt(rounds=12),
    ).decode("utf-8")

    async with pool.acquire() as conn:
        existing = await conn.fetchval(
            "SELECT 1 FROM users WHERE lower(email) = $1 LIMIT 1",
            payload.email,
        )
        if existing:
            return JSONResponse(
                status_code=400,
                content={"status": "error", "message": f"User '{payload.email}' already exists."},
            )

        row = await conn.fetchrow(
            """
            INSERT INTO users (
                email, full_name, password_hash, role, employment_type,
                department, expires_at, approval_status, is_active
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING id, email, full_name, role, employment_type, department,
                      expires_at, approval_status, is_active, last_login_at, created_at
            """,
            payload.email,
            payload.full_name.strip(),
            pw_hash,
            payload.role,
            payload.employment_type,
            (payload.department or "").strip() or None,
            payload.expires_at,
            payload.approval_status,
            payload.is_active,
        )

    return {
        "status": "success",
        "message": "User created successfully.",
        "user": _format_user_row(row),
    }


@app.patch("/api/users/{user_id}")
async def update_user(
    user_id: str,
    payload: UserUpdate,
    current_user: dict = Depends(require_roles("admin")),
):
    """Admin-only: update role, approval status, activation, department, or expiry."""
    try:
        UUID(user_id)
        pool = await get_db_pool()
    except ValueError:
        return JSONResponse(status_code=404, content={"status": "error", "message": "User not found."})
    except RuntimeError as exc:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(exc)})

    async with pool.acquire() as conn:
        existing = await conn.fetchrow("SELECT * FROM users WHERE id = $1 LIMIT 1", user_id)
        if not existing:
            return JSONResponse(status_code=404, content={"status": "error", "message": "User not found."})

        row = await conn.fetchrow(
            """
            UPDATE users
            SET role = COALESCE($1, role),
                employment_type = COALESCE($2, employment_type),
                department = COALESCE($3, department),
                expires_at = COALESCE($4, expires_at),
                approval_status = COALESCE($5, approval_status),
                is_active = COALESCE($6, is_active)
            WHERE id = $7
            RETURNING id, email, full_name, role, employment_type, department,
                      expires_at, approval_status, is_active, last_login_at, created_at
            """,
            payload.role,
            payload.employment_type,
            payload.department.strip() if payload.department is not None else None,
            payload.expires_at,
            payload.approval_status,
            payload.is_active,
            user_id,
        )

    return {
        "status": "success",
        "message": "User updated successfully.",
        "user": _format_user_row(row),
    }


@app.post("/api/communications/inbound", status_code=201)
async def receive_inbound_communication(request: Request):
    """Receive inbound email payloads from Resend or AgentiQX webhook and store in PostgreSQL."""
    webhook_secret = os.getenv("INBOUND_WEBHOOK_SECRET", "").strip()
    if webhook_secret:
        provided = request.headers.get("x-webhook-secret", "").strip()
        if provided != webhook_secret:
            return JSONResponse(
                status_code=401,
                content={"status": "error", "message": "Invalid webhook secret."},
            )

    try:
        raw = await request.json()
    except Exception:
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": "Invalid JSON payload."},
        )

    # Support both Resend { type: "email.received", data: {...} } and direct AgentiQX JSON
    data = raw.get("data") if isinstance(raw, dict) and isinstance(raw.get("data"), dict) else raw
    if not isinstance(data, dict):
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": "Invalid payload object."},
        )

    sender_email = str(data.get("from") or data.get("sender_email") or "").strip()
    to_raw = data.get("to") or data.get("recipient_email") or ""
    if isinstance(to_raw, list):
        recipient_email = ", ".join(str(x).strip() for x in to_raw if x)
    else:
        recipient_email = str(to_raw).strip()

    subject = str(data.get("subject") or "(No Subject)").strip()
    body_text = str(
        data.get("text")
        or data.get("body")
        or data.get("message_text")
        or data.get("html")
        or ""
    ).strip()
    provider_id = str(data.get("email_id") or data.get("id") or data.get("provider_message_id") or "").strip() or None

    if not sender_email and not subject and not body_text:
        return JSONResponse(
            status_code=400,
            content={"status": "error", "message": "Empty inbound email payload."},
        )

    # Try to link to a claim by explicit claim_reference or CLM-... pattern in subject/body
    claim_ref = str(data.get("claim_reference") or "").strip() or None
    if not claim_ref:
        ref_match = re.search(r"\bCLM-[A-Z0-9-]+\b", f"{subject} {body_text}", re.IGNORECASE)
        if ref_match:
            claim_ref = ref_match.group(0).upper()

    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(
            status_code=500, content={"status": "error", "message": str(exc)}
        )

    claim_id = None
    customer_name = None
    async with pool.acquire() as conn:
        if claim_ref:
            claim_row = await conn.fetchrow(
                "SELECT id, patient_name FROM claims WHERE upper(claim_reference) = upper($1) LIMIT 1",
                claim_ref,
            )
            if claim_row:
                claim_id = claim_row["id"]
                customer_name = claim_row["patient_name"]

        row = await conn.fetchrow(
            """
            INSERT INTO claim_communications (
                claim_id, channel, direction, sender_email, recipient_email,
                subject, message_text, provider, provider_message_id, delivery_status
            )
            VALUES ($1, 'email', 'inbound', $2, $3, $4, $5, 'resend', $6, 'received')
            RETURNING id, claim_id, channel, direction, sender_email, recipient_email,
                      subject, message_text, provider, provider_message_id,
                      delivery_status, created_at
            """,
            claim_id,
            sender_email or "unknown@sender",
            recipient_email or "claims@claimwise.com",
            subject,
            body_text,
            provider_id,
        )

        if claim_id:
            await conn.execute(
                """
                INSERT INTO claim_activity (claim_id, activity_type, description)
                VALUES ($1, 'email_received', $2)
                """,
                claim_id,
                f"Inbound email received from {sender_email}: {subject}",
            )

    return {
        "status": "success",
        "message": "Inbound email recorded.",
        "communication": {
            "id": str(row["id"]),
            "claim_id": str(row["claim_id"]) if row["claim_id"] else None,
            "claim_reference": claim_ref,
            "recipient_email": row["recipient_email"],
            "sender_email": row["sender_email"],
            "customer_name": customer_name,
            "subject": row["subject"],
            "body": row["message_text"],
            "category": row["channel"],
            "direction": row["direction"],
            "processing_status": row["delivery_status"],
            "provider_message_id": row["provider_message_id"],
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
        },
    }


VALID_ORG_ROLES = {"admin", "employee", "reviewer", "merchant"}
VALID_EMPLOYMENT_TYPES = {"permanent", "intern"}
VALID_APPROVAL_STATUSES = {"pending", "approved", "rejected"}


class UserCreate(BaseModel):
    """Admin-only payload for creating an employee, reviewer, or admin user."""

    email: str = Field(..., min_length=3)
    full_name: str = Field(..., min_length=2)
    password: str = Field(..., min_length=8)
    role: str = Field(default="employee")
    employment_type: str = Field(default="permanent")
    department: str | None = None
    expires_at: datetime | None = None
    approval_status: str = Field(default="approved")
    is_active: bool = True

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned:
            raise ValueError("A valid email address is required.")
        return cleaned

    @field_validator("role")
    @classmethod
    def validate_role(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in VALID_ORG_ROLES:
            raise ValueError("Role must be one of: admin, employee, reviewer, merchant.")
        return cleaned

    @field_validator("employment_type")
    @classmethod
    def validate_emp_type(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in VALID_EMPLOYMENT_TYPES:
            raise ValueError("employment_type must be 'permanent' or 'intern'.")
        return cleaned

    @field_validator("approval_status")
    @classmethod
    def validate_approval(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in VALID_APPROVAL_STATUSES:
            raise ValueError("approval_status must be pending, approved, or rejected.")
        return cleaned


class UserUpdate(BaseModel):
    """Admin-only payload for updating role, approval, activation, or expiry."""

    role: str | None = None
    employment_type: str | None = None
    department: str | None = None
    expires_at: datetime | None = None
    approval_status: str | None = None
    is_active: bool | None = None

    @field_validator("role")
    @classmethod
    def validate_role(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if cleaned not in VALID_ORG_ROLES:
            raise ValueError("Role must be one of: admin, employee, reviewer, merchant.")
        return cleaned

    @field_validator("employment_type")
    @classmethod
    def validate_emp_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if cleaned not in VALID_EMPLOYMENT_TYPES:
            raise ValueError("employment_type must be 'permanent' or 'intern'.")
        return cleaned

    @field_validator("approval_status")
    @classmethod
    def validate_approval(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if cleaned not in VALID_APPROVAL_STATUSES:
            raise ValueError("approval_status must be pending, approved, or rejected.")
        return cleaned


def _format_user_row(row) -> dict:
    return {
        "id": str(row["id"]),
        "email": row["email"],
        "full_name": row["full_name"],
        "role": row["role"],
        "employment_type": row["employment_type"],
        "department": row["department"] or "",
        "expires_at": row["expires_at"].isoformat() if row["expires_at"] else None,
        "approval_status": row["approval_status"],
        "is_active": bool(row["is_active"]),
        "last_login_at": row["last_login_at"].isoformat() if row["last_login_at"] else None,
        "created_at": row["created_at"].isoformat() if row["created_at"] else None,
    }


@app.get("/api/users")
async def list_users(
    current_user: dict = Depends(require_roles("admin")),
):
    """Admin-only: list all organization users."""
    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(exc)})

    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id, email, full_name, role, employment_type, department,
                   expires_at, approval_status, is_active, last_login_at, created_at
            FROM users
            ORDER BY created_at DESC
            """
        )
    return {"status": "success", "users": [_format_user_row(r) for r in rows]}


@app.post("/api/users", status_code=201)
async def create_user(
    payload: UserCreate,
    current_user: dict = Depends(require_roles("admin")),
):
    """Admin-only: create a new employee, reviewer, or admin account."""
    try:
        pool = await get_db_pool()
    except RuntimeError as exc:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(exc)})

    pw_hash = bcrypt.hashpw(
        payload.password.encode("utf-8"),
        bcrypt.gensalt(rounds=12),
    ).decode("utf-8")

    async with pool.acquire() as conn:
        existing = await conn.fetchval(
            "SELECT 1 FROM users WHERE lower(email) = $1 LIMIT 1",
            payload.email,
        )
        if existing:
            return JSONResponse(
                status_code=400,
                content={"status": "error", "message": f"User '{payload.email}' already exists."},
            )

        row = await conn.fetchrow(
            """
            INSERT INTO users (
                email, full_name, password_hash, role, employment_type,
                department, expires_at, approval_status, is_active
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING id, email, full_name, role, employment_type, department,
                      expires_at, approval_status, is_active, last_login_at, created_at
            """,
            payload.email,
            payload.full_name.strip(),
            pw_hash,
            payload.role,
            payload.employment_type,
            (payload.department or "").strip() or None,
            payload.expires_at,
            payload.approval_status,
            payload.is_active,
        )

    return {
        "status": "success",
        "message": "User created successfully.",
        "user": _format_user_row(row),
    }


@app.patch("/api/users/{user_id}")
async def update_user(
    user_id: str,
    payload: UserUpdate,
    current_user: dict = Depends(require_roles("admin")),
):
    """Admin-only: update role, approval status, activation, department, or expiry."""
    try:
        UUID(user_id)
        pool = await get_db_pool()
    except ValueError:
        return JSONResponse(status_code=404, content={"status": "error", "message": "User not found."})
    except RuntimeError as exc:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(exc)})

    async with pool.acquire() as conn:
        existing = await conn.fetchrow("SELECT * FROM users WHERE id = $1 LIMIT 1", user_id)
        if not existing:
            return JSONResponse(status_code=404, content={"status": "error", "message": "User not found."})

        row = await conn.fetchrow(
            """
            UPDATE users
            SET role = COALESCE($1, role),
                employment_type = COALESCE($2, employment_type),
                department = COALESCE($3, department),
                expires_at = COALESCE($4, expires_at),
                approval_status = COALESCE($5, approval_status),
                is_active = COALESCE($6, is_active)
            WHERE id = $7
            RETURNING id, email, full_name, role, employment_type, department,
                      expires_at, approval_status, is_active, last_login_at, created_at
            """,
            payload.role,
            payload.employment_type,
            payload.department.strip() if payload.department is not None else None,
            payload.expires_at,
            payload.approval_status,
            payload.is_active,
            user_id,
        )

    return {
        "status": "success",
        "message": "User updated successfully.",
        "user": _format_user_row(row),
    }

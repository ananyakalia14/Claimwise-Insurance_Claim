"""Tests for ClaimWise document upload, listing, and signed URL endpoints."""

import sys
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx

from auth import create_access_token
from main import app
from supabase_client import get_storage_bucket, get_supabase_client

SAMPLE_PDF_1 = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n"
SAMPLE_PDF_2 = b"%PDF-1.4\n1 0 obj\n<< /Type /Pages /Count 0 >>\nendobj\n%%EOF\n"


def run_tests() -> int:
    supabase = get_supabase_client()
    bucket = get_storage_bucket()
    token = create_access_token({"id": "00000000-0000-0000-0000-000000000001", "email": "test-admin@claimwise.com", "full_name": "Synthetic Test Admin", "role": "admin"})
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})

    suffix = uuid4().hex[:6].upper()
    policy_number = f"SYNTH-DOC-POL-{suffix}"
    created_policy_id = None
    created_claim_id = None
    uploaded_storage_paths: list[str] = []

    try:
        # Setup synthetic policy + claim
        pol_res = (
            supabase.table("policies")
            .insert(
                {
                    "policy_number": policy_number,
                    "insurer": "Synthetic Test Insurer",
                    "product_name": "Health Shield Test",
                    "start_date": "2026-01-01",
                    "end_date": "2026-12-31",
                    "sum_insured": 500000.00,
                }
            )
            .execute()
        )
        created_policy_id = pol_res.data[0]["id"]

        claim_res = client.post(
            "/api/claims",
            json={
                "patient_name": f"Doc Test Patient {suffix}",
                "policy_number": policy_number,
                "hospital_name": "Synthetic Hospital",
                "claimed_amount": 15000.00,
            },
        )
        assert claim_res.status_code == 201, claim_res.text
        created_claim_id = claim_res.json()["claim"]["id"]
        print(f"Setup: Created synthetic claim {created_claim_id}")

        # 1. Reject non-PDF file extension
        bad_ext = client.post(
            f"/api/claims/{created_claim_id}/documents",
            files=[("files", ("notes.txt", b"hello", "text/plain"))],
            data={"document_type": "hospital_bill"},
        )
        assert bad_ext.status_code == 400, bad_ext.text
        print("1. Rejected non-PDF file extension (HTTP 400).")

        # 2. Reject invalid PDF signature
        bad_sig = client.post(
            f"/api/claims/{created_claim_id}/documents",
            files=[("files", ("fake.pdf", b"not a pdf", "application/pdf"))],
            data={"document_type": "hospital_bill"},
        )
        assert bad_sig.status_code == 400, bad_sig.text
        print("2. Rejected invalid PDF signature (HTTP 400).")

        # 3. Reject invalid document_type
        bad_type = client.post(
            f"/api/claims/{created_claim_id}/documents",
            files=[("files", ("bill.pdf", SAMPLE_PDF_1, "application/pdf"))],
            data={"document_type": "invalid_type"},
        )
        assert bad_type.status_code == 400, bad_type.text
        print("3. Rejected invalid document_type (HTTP 400).")

        # 4. Upload multiple PDFs to private Storage & claim_documents table
        upload_res = client.post(
            f"/api/claims/{created_claim_id}/documents",
            files=[
                ("files", ("hospital_bill.pdf", SAMPLE_PDF_1, "application/pdf")),
                ("files", ("discharge_summary.pdf", SAMPLE_PDF_2, "application/pdf")),
            ],
            data={"document_type": "hospital_bill"},
        )
        assert upload_res.status_code == 201, upload_res.text
        docs = upload_res.json()["documents"]
        assert len(docs) == 2
        uploaded_storage_paths = [d["storage_path"] for d in docs]
        print(f"4. Uploaded {len(docs)} PDF documents to private Storage & claim_documents.")

        # 5. List documents for claim
        list_res = client.get(f"/api/claims/{created_claim_id}/documents")
        assert list_res.status_code == 200, list_res.text
        listed_docs = list_res.json()["documents"]
        assert len(listed_docs) == 2
        print(f"5. Listed {len(listed_docs)} document(s) for claim.")

        # 6. Generate signed URL and verify PDF download
        doc_id = listed_docs[0]["id"]
        url_res = client.get(f"/api/documents/{doc_id}/url")
        assert url_res.status_code == 200, url_res.text
        signed_url = url_res.json()["signed_url"]
        assert "token=" in signed_url

        download_res = httpx.get(signed_url, timeout=15.0)
        assert download_res.status_code == 200
        assert download_res.content.startswith(b"%PDF-")
        print("6. Generated signed URL and verified PDF download.")

        print("All document management tests passed.")
        return 0
    finally:
        if uploaded_storage_paths:
            supabase.storage.from_(bucket).remove(uploaded_storage_paths)
            print(f"Cleanup: Removed {len(uploaded_storage_paths)} storage object(s).")
        if created_claim_id:
            supabase.table("claims").delete().eq("id", created_claim_id).execute()
            print(f"Cleanup: Deleted synthetic claim {created_claim_id}.")
        if created_policy_id:
            supabase.table("policies").delete().eq("id", created_policy_id).execute()
            print(f"Cleanup: Deleted synthetic policy {created_policy_id}.")


if __name__ == "__main__":
    sys.exit(run_tests())

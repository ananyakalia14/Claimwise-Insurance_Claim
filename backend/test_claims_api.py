"""Phase 2 verification tests for ClaimWise claim registration and retrieval."""

import sys
from uuid import uuid4

from fastapi.testclient import TestClient

from auth import create_access_token
from main import app
from supabase_client import get_supabase_client


def run_tests() -> int:
    supabase = get_supabase_client()
    token = create_access_token({"id": "00000000-0000-0000-0000-000000000001", "email": "test-admin@claimwise.com", "full_name": "Synthetic Test Admin", "role": "admin"})
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})

    suffix = uuid4().hex[:6].upper()
    test_policy_number = f"SYNTH-POL-{suffix}"
    test_patient_name = f"Synthetic Patient {suffix}"
    created_policy_id = None
    created_claim_id = None
    created_claim_ref = None

    try:
        # Insert a synthetic policy required for foreign-key verification
        policy_res = (
            supabase.table("policies")
            .insert(
                {
                    "policy_number": test_policy_number,
                    "insurer": "Synthetic Test Insurer",
                    "product_name": "Health Shield Test",
                    "start_date": "2026-01-01",
                    "end_date": "2026-12-31",
                    "sum_insured": 500000.00,
                }
            )
            .execute()
        )
        created_policy_id = policy_res.data[0]["id"]
        print(f"Setup: Created synthetic policy {test_policy_number} ({created_policy_id})")

        # 1. Register a synthetic claim
        claim_payload = {
            "patient_name": test_patient_name,
            "patient_id": f"PAT-{suffix}",
            "policy_number": test_policy_number,
            "hospital_name": "Synthetic General Hospital",
            "admission_date": "2026-12-01",
            "discharge_date": "2026-12-04",
            "diagnosis": "Acute Appendicitis",
            "procedure": "Laparoscopic Appendectomy",
            "claimed_amount": 45250.50,
        }
        reg_res = client.post("/api/claims", json=claim_payload)
        assert reg_res.status_code == 201, reg_res.text
        reg_body = reg_res.json()
        assert reg_body["status"] == "success"
        created_claim_id = reg_body["claim"]["id"]
        created_claim_ref = reg_body["claim"]["claim_reference"]
        assert reg_body["claim"]["status"] == "submitted"
        print(f"1. Registered synthetic claim: {created_claim_ref} ({created_claim_id})")

        # 2. Confirm the claim is saved in Supabase
        db_check = (
            supabase.table("claims")
            .select("id, claim_reference, status")
            .eq("id", created_claim_id)
            .execute()
        )
        assert len(db_check.data) == 1
        assert db_check.data[0]["claim_reference"] == created_claim_ref
        print("2. Confirmed claim is saved in Supabase.")

        # 3. Retrieve the claims list
        list_res = client.get("/api/claims")
        assert list_res.status_code == 200, list_res.text
        claims_list = list_res.json()["claims"]
        assert any(c["id"] == created_claim_id for c in claims_list)
        print(f"3. Retrieved claims list ({len(claims_list)} record(s)).")

        # 4. Retrieve an individual claim
        detail_res = client.get(f"/api/claims/{created_claim_id}")
        assert detail_res.status_code == 200, detail_res.text
        detail_claim = detail_res.json()["claim"]
        assert detail_claim["id"] == created_claim_id
        assert detail_claim["policy_number"] == test_policy_number
        print(f"4. Retrieved individual claim {created_claim_id}.")

        # 5. Search by patient name and claim reference
        search_name_res = client.get("/api/claims", params={"search": test_patient_name})
        assert search_name_res.status_code == 200
        assert any(c["id"] == created_claim_id for c in search_name_res.json()["claims"])

        search_ref_res = client.get("/api/claims", params={"search": created_claim_ref})
        assert search_ref_res.status_code == 200
        assert any(c["id"] == created_claim_id for c in search_ref_res.json()["claims"])
        print("5. Search by patient name and claim reference passed.")

        # 6. Filter by status
        submitted_res = client.get("/api/claims", params={"status": "SUBMITTED"})
        assert submitted_res.status_code == 200
        assert any(c["id"] == created_claim_id for c in submitted_res.json()["claims"])

        approved_res = client.get("/api/claims", params={"status": "approved"})
        assert approved_res.status_code == 200
        assert not any(c["id"] == created_claim_id for c in approved_res.json()["claims"])
        print("6. Filter by status passed.")

        # 7. Reject invalid or non-existent policy references
        invalid_res = client.post(
            "/api/claims",
            json={**claim_payload, "policy_number": "NON-EXISTENT-POL-999"},
        )
        assert invalid_res.status_code == 400, invalid_res.text
        assert invalid_res.json()["status"] == "error"
        print("7. Rejected non-existent policy reference (HTTP 400).")

        print("All Phase 2 claims API tests passed.")
        return 0
    finally:
        if created_claim_id:
            supabase.table("claims").delete().eq("id", created_claim_id).execute()
            print(f"Cleanup: Deleted synthetic claim {created_claim_id}")
        if created_policy_id:
            supabase.table("policies").delete().eq("id", created_policy_id).execute()
            print(f"Cleanup: Deleted synthetic policy {created_policy_id}")


if __name__ == "__main__":
    sys.exit(run_tests())

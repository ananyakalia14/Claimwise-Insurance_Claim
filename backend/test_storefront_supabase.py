"""Read-only Supabase checks for the Next.js policy storefront migration."""

import asyncio
import pytest
from uuid import uuid4

from db import close_db_pool, get_db_pool
from postgrest.exceptions import APIError

from supabase_client import get_supabase_client


def test_storefront_tables_and_policy_columns_exist():
    client = get_supabase_client()
    client.table("storefront_customers").select("id").limit(0).execute()
    client.table("policy_applications").select("id").limit(0).execute()
    client.table("payment_attempts").select("order_id").limit(0).execute()
    client.table("storefront_webhook_deliveries").select("delivery_id").limit(0).execute()
    client.table("policies").select(
        "customer_name,customer_email,premium_amount,coverage_tier,storefront_application_id,storefront_customer_id"
    ).limit(0).execute()


def test_storefront_verification_rpc_is_installed():
    client = get_supabase_client()
    with pytest.raises(APIError, match="Payment not found"):
        client.rpc(
            "verify_storefront_payment",
            {
                "p_order_id": "CW-NONEXISTENT-SMOKE-TEST",
                "p_reviewer": "00000000-0000-0000-0000-000000000001",
            },
        ).execute()


def test_storefront_application_and_payment_round_trip():
    client = get_supabase_client()
    customer_id = application_id = order_id = None
    email = f"storefront-test-{uuid4().hex}@example.invalid"
    try:
        customer = client.table("storefront_customers").insert(
            {
                "full_name": "Synthetic Storefront Test",
                "email": email,
                "mobile_number": "9876543210",
                "date_of_birth": "1990-01-01",
                "city": "Test City",
            }
        ).execute()
        customer_id = customer.data[0]["id"]
        application = client.table("policy_applications").insert(
            {
                "customer_id": customer_id,
                "product_id": "health",
                "product_title": "ClaimWise Health Guard",
                "coverage_tier": "standard",
                "sum_insured": 500000,
                "premium_amount": 640,
            }
        ).execute()
        application_id = application.data[0]["id"]
        order_id = f"CW-SYNTH-{uuid4().hex}"
        client.table("payment_attempts").insert(
            {"order_id": order_id, "application_id": application_id, "amount_paise": 64000}
        ).execute()
        saved = (
            client.table("payment_attempts")
            .select("order_id,amount_paise,policy_applications(product_title)")
            .eq("order_id", order_id)
            .single()
            .execute()
        )
        assert saved.data["amount_paise"] == 64000
        assert saved.data["policy_applications"]["product_title"] == "ClaimWise Health Guard"
    finally:
        if order_id:
            client.table("payment_attempts").delete().eq("order_id", order_id).execute()
        if application_id:
            client.table("policy_applications").delete().eq("id", application_id).execute()
        if customer_id:
            client.table("storefront_customers").delete().eq("id", customer_id).execute()


def test_merchant_role_is_allowed_by_postgres_constraint():
    async def read_role_constraint():
        pool = await get_db_pool()
        try:
            async with pool.acquire() as connection:
                return await connection.fetchval(
                    "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'users_role_check'"
                )
        finally:
            await close_db_pool()

    constraint = asyncio.run(read_role_constraint())
    assert constraint and "merchant" in constraint


def test_manual_verification_creates_portal_policy_and_updates_purchase():
    client = get_supabase_client()
    customer_id = application_id = policy_id = None
    order_id = f"CW-SYNTH-VERIFY-{uuid4().hex}"
    email = f"storefront-verify-{uuid4().hex}@example.invalid"
    reviewer = client.table("users").select("id").eq("role", "admin").limit(1).execute().data
    assert reviewer, "A ClaimWise admin user is required for verification." 
    try:
        customer = client.table("storefront_customers").insert(
            {
                "full_name": "Synthetic Verification Test",
                "email": email,
                "mobile_number": "9876543210",
                "date_of_birth": "1990-01-01",
            }
        ).execute()
        customer_id = customer.data[0]["id"]
        application = client.table("policy_applications").insert(
            {
                "customer_id": customer_id,
                "product_id": "health",
                "product_title": "ClaimWise Health Guard",
                "coverage_tier": "standard",
                "sum_insured": 500000,
                "premium_amount": 640,
                "status": "PAYMENT_PENDING",
            }
        ).execute()
        application_id = application.data[0]["id"]
        client.table("payment_attempts").insert(
            {
                "order_id": order_id,
                "application_id": application_id,
                "amount_paise": 64000,
                "status": "PENDING",
            }
        ).execute()

        verified = client.rpc(
            "verify_storefront_payment",
            {"p_order_id": order_id, "p_reviewer": reviewer[0]["id"]},
        ).execute().data
        policy = verified["policy"]
        policy_id = policy["id"]
        assert policy["customer_email"] == email
        assert policy["premium_amount"] == 640
        assert policy["coverage_tier"] == "standard"
        assert policy["storefront_application_id"] == application_id
        assert client.table("payment_attempts").select("status").eq("order_id", order_id).single().execute().data["status"] == "MANUALLY_VERIFIED"
        assert client.table("policy_applications").select("status").eq("id", application_id).single().execute().data["status"] == "PAID_VERIFIED"
    finally:
        if policy_id:
            client.table("policies").delete().eq("id", policy_id).execute()
        if order_id:
            client.table("payment_attempts").delete().eq("order_id", order_id).execute()
        if application_id:
            client.table("policy_applications").delete().eq("id", application_id).execute()
        if customer_id:
            client.table("storefront_customers").delete().eq("id", customer_id).execute()


def test_manual_rejection_records_reason_and_rejects_application():
    client = get_supabase_client()
    customer_id = application_id = None
    order_id = f"CW-SYNTH-REJECT-{uuid4().hex}"
    email = f"storefront-reject-{uuid4().hex}@example.invalid"
    reviewer = client.table("users").select("id").eq("role", "admin").limit(1).execute().data
    assert reviewer, "A ClaimWise admin user is required for rejection."
    try:
        customer = client.table("storefront_customers").insert(
            {
                "full_name": "Synthetic Rejection Test",
                "email": email,
                "mobile_number": "9876543210",
                "date_of_birth": "1990-01-01",
            }
        ).execute()
        customer_id = customer.data[0]["id"]
        application = client.table("policy_applications").insert(
            {
                "customer_id": customer_id,
                "product_id": "health",
                "product_title": "ClaimWise Health Guard",
                "coverage_tier": "standard",
                "sum_insured": 500000,
                "premium_amount": 640,
                "status": "PAYMENT_PENDING",
            }
        ).execute()
        application_id = application.data[0]["id"]
        client.table("payment_attempts").insert(
            {"order_id": order_id, "application_id": application_id, "amount_paise": 64000, "status": "PENDING"}
        ).execute()
        rejected = client.rpc(
            "reject_storefront_payment",
            {"p_order_id": order_id, "p_reviewer": reviewer[0]["id"], "p_reason": "Payment not present in merchant statement."},
        ).execute().data
        assert rejected["payment"]["status"] == "REJECTED"
        assert rejected["payment"]["rejection_reason"] == "Payment not present in merchant statement."
        assert client.table("policy_applications").select("status").eq("id", application_id).single().execute().data["status"] == "PAYMENT_REJECTED"
        assert client.table("policies").select("id").eq("storefront_application_id", application_id).execute().data == []
    finally:
        client.table("payment_attempts").delete().eq("order_id", order_id).execute()
        if application_id:
            client.table("policy_applications").delete().eq("id", application_id).execute()
        if customer_id:
            client.table("storefront_customers").delete().eq("id", customer_id).execute()

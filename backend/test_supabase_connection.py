"""Verify Supabase database and storage connectivity without modifying data."""

import sys


def run_connection_test() -> int:
    try:
        from supabase_client import get_storage_bucket, get_supabase_client
    except ImportError as exc:
        print(f"IMPORT ERROR: {exc}")
        print("Install backend dependencies first: python -m pip install -r requirements.txt")
        return 1

    try:
        client = get_supabase_client()
        bucket_name = get_storage_bucket()
        print("1. Supabase client initialized.")
    except Exception as exc:
        print(f"1. Supabase configuration/client failed: {exc}")
        return 1

    try:
        client.table("claims").select("id").limit(1).execute()
        print("2. 'claims' table is accessible.")
    except Exception as exc:
        print(f"2. 'claims' table check failed: {exc}")
        return 1

    try:
        client.table("policies").select("id").limit(1).execute()
        print("3. 'policies' table is accessible.")
    except Exception as exc:
        print(f"3. 'policies' table check failed: {exc}")
        return 1

    try:
        buckets = client.storage.list_buckets()
        bucket_names = [
            b.get("name") if isinstance(b, dict) else getattr(b, "name", None)
            for b in buckets
        ]
        if bucket_name not in bucket_names:
            print(f"4. Storage bucket '{bucket_name}' not found.")
            return 1
        print(f"4. Storage bucket '{bucket_name}' is available.")
    except Exception as exc:
        print(f"4. Storage bucket check failed: {exc}")
        return 1

    print("All Supabase Phase 1 connection checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(run_connection_test())

from functools import lru_cache
import os
from pathlib import Path

from dotenv import load_dotenv
from supabase import Client, create_client

load_dotenv(Path(__file__).with_name(".env"))

DEFAULT_BUCKET = "claim-documents"
PLACEHOLDER_PREFIX = "YOUR_"


def get_supabase_config() -> tuple[str, str, str]:
    """Read and validate Supabase URL, service-role key, and bucket name."""
    url = os.getenv("SUPABASE_URL", "").strip()
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    bucket = os.getenv("SUPABASE_BUCKET", DEFAULT_BUCKET).strip() or DEFAULT_BUCKET

    if not url or url.startswith(PLACEHOLDER_PREFIX):
        raise RuntimeError("SUPABASE_URL must be set to your Supabase project HTTPS URL.")

    if not url.startswith("https://"):
        raise RuntimeError(
            "SUPABASE_URL must be an https://<project-ref>.supabase.co URL "
            "(not a postgresql:// connection string)."
        )

    if not key or key.startswith(PLACEHOLDER_PREFIX):
        raise RuntimeError("SUPABASE_SERVICE_ROLE_KEY must be set in backend/.env.")

    return url, key, bucket


@lru_cache(maxsize=1)
def get_supabase_client() -> Client:
    """Return a cached Supabase client for backend operations."""
    url, key, _ = get_supabase_config()
    return create_client(url, key)


def get_storage_bucket() -> str:
    """Return the configured private Supabase Storage bucket name."""
    _, _, bucket = get_supabase_config()
    return bucket

import os
from pathlib import Path
import urllib.parse

import asyncpg
from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

_pool: asyncpg.Pool | None = None


def get_session_pooler_url() -> str:
    """Read and normalize SUPABASE_DB_URL for asyncpg session pooler connections."""
    raw_url = os.getenv("SUPABASE_DB_URL", "").strip()
    if not raw_url:
        raise RuntimeError("SUPABASE_DB_URL must be set in backend/.env.")

    if "://" not in raw_url or "@" not in raw_url:
        raise RuntimeError("SUPABASE_DB_URL is not a valid PostgreSQL connection string.")

    prefix, rest = raw_url.split("://", 1)
    creds, host_part = rest.rsplit("@", 1)
    if ":" not in creds:
        return raw_url

    user, pwd = creds.split(":", 1)
    if pwd.startswith("[") and pwd.endswith("]"):
        pwd = pwd[1:-1]

    encoded_pwd = urllib.parse.quote(pwd, safe="")
    return f"{prefix}://{user}:{encoded_pwd}@{host_part}"


async def get_db_pool() -> asyncpg.Pool:
    """Return a shared asyncpg connection pool connected to the Supabase session pooler."""
    global _pool
    if _pool is None:
        dsn = get_session_pooler_url()
        _pool = await asyncpg.create_pool(
            dsn=dsn,
            min_size=1,
            max_size=5,
            statement_cache_size=0,
        )
    return _pool


async def close_db_pool() -> None:
    """Close the shared asyncpg connection pool."""
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None

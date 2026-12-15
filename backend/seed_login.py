"""Seed default ClaimWise login credentials into PostgreSQL via the session pooler."""

import asyncio
import os

import bcrypt

from db import close_db_pool, get_db_pool

DEFAULT_EMAIL = os.getenv("SEED_LOGIN_EMAIL", "admin@claimwise.com").strip().lower()
DEFAULT_PASSWORD = os.getenv("SEED_LOGIN_PASSWORD", "ClaimWise@123")
DEFAULT_NAME = os.getenv("SEED_LOGIN_NAME", "ClaimWise Operator")
DEFAULT_ROLE = os.getenv("SEED_LOGIN_ROLE", "admin")

CREATE_USERS_TABLE_SQL = """
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'operator' CHECK (
        role IN ('admin', 'operator', 'reviewer')
    ),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
"""


async def seed_login() -> None:
    """Ensure the users table exists and upsert the seeded operator login."""
    pool = await get_db_pool()
    password_hash = bcrypt.hashpw(
        DEFAULT_PASSWORD.encode("utf-8"),
        bcrypt.gensalt(rounds=12),
    ).decode("utf-8")

    async with pool.acquire() as conn:
        await conn.execute(CREATE_USERS_TABLE_SQL)
        row = await conn.fetchrow(
            """
            INSERT INTO users (email, full_name, password_hash, role, is_active)
            VALUES ($1, $2, $3, $4, TRUE)
            ON CONFLICT (email) DO UPDATE
            SET full_name = EXCLUDED.full_name,
                password_hash = EXCLUDED.password_hash,
                role = EXCLUDED.role,
                is_active = TRUE
            RETURNING id, email, full_name, role, is_active, created_at
            """,
            DEFAULT_EMAIL,
            DEFAULT_NAME,
            password_hash,
            DEFAULT_ROLE,
        )

    await close_db_pool()
    print(f"Seeded login user: {row['email']} (role={row['role']}, id={row['id']})")


if __name__ == "__main__":
    asyncio.run(seed_login())

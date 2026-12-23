"""Unit tests for login brute-force rate limiting in backend/main.py."""

import os
from unittest.mock import AsyncMock, MagicMock, patch

import bcrypt
from fastapi.testclient import TestClient

import main

client = TestClient(main.app)


def _mock_pool(user_row):
    conn = AsyncMock()
    conn.fetchrow = AsyncMock(return_value=user_row)
    conn.execute = AsyncMock()

    acquire_cm = MagicMock()
    acquire_cm.__aenter__ = AsyncMock(return_value=conn)
    acquire_cm.__aexit__ = AsyncMock(return_value=False)

    pool = MagicMock()
    pool.acquire.return_value = acquire_cm
    return pool


def test_failed_attempts_and_rate_limit():
    main.LOGIN_FAILED_ATTEMPTS.clear()
    os.environ["LOGIN_MAX_ATTEMPTS"] = "3"
    os.environ["LOGIN_WINDOW_SECONDS"] = "60"

    pool = _mock_pool(None)
    with patch("main.get_db_pool", AsyncMock(return_value=pool)):
        for _ in range(3):
            res = client.post(
                "/api/auth/login",
                json={"email": "unknown@claimwise.com", "password": "WrongPassword1!"},
            )
            assert res.status_code == 401
            assert res.json()["message"] == "Invalid email or password."

        blocked = client.post(
            "/api/auth/login",
            json={"email": "unknown@claimwise.com", "password": "WrongPassword1!"},
        )
        assert blocked.status_code == 429
        assert "Too many failed login attempts" in blocked.json()["message"]


def test_successful_login_clears_attempts():
    main.LOGIN_FAILED_ATTEMPTS.clear()
    os.environ["LOGIN_MAX_ATTEMPTS"] = "3"
    os.environ["LOGIN_WINDOW_SECONDS"] = "60"

    pw_hash = bcrypt.hashpw(b"ClaimWise@123", bcrypt.gensalt()).decode("utf-8")
    user_row = {
        "id": "00000000-0000-0000-0000-000000000001",
        "email": "admin@claimwise.com",
        "full_name": "Admin",
        "password_hash": pw_hash,
        "role": "admin",
        "employment_type": "permanent",
        "department": "",
        "expires_at": None,
        "approval_status": "approved",
        "is_active": True,
    }
    pool = _mock_pool(user_row)

    with patch("main.get_db_pool", AsyncMock(return_value=pool)):
        # 2 failed attempts
        for _ in range(2):
            res = client.post(
                "/api/auth/login",
                json={"email": "admin@claimwise.com", "password": "WrongPassword1!"},
            )
            assert res.status_code == 401

        # 1 successful attempt clears counter
        ok = client.post(
            "/api/auth/login",
            json={"email": "admin@claimwise.com", "password": "ClaimWise@123"},
        )
        assert ok.status_code == 200
        assert ok.json()["status"] == "success"
        assert "access_token" in ok.json()
        assert len(main.LOGIN_FAILED_ATTEMPTS) == 0


if __name__ == "__main__":
    test_failed_attempts_and_rate_limit()
    test_successful_login_clears_attempts()
    print("ALL LOGIN RATE LIMIT TESTS PASSED")

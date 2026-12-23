from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
from typing import Any

import bcrypt
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request, status
import jwt

load_dotenv(Path(__file__).with_name(".env"))

JWT_COOKIE_NAME = "claimwise_token"
JWT_ALGORITHM = "HS256"


def get_jwt_secret() -> str:
    """Return the configured JWT signing secret."""
    secret = os.getenv("JWT_SECRET", "").strip()
    if not secret:
        raise RuntimeError("JWT_SECRET must be set in backend/.env.")
    return secret


def get_jwt_expire_minutes() -> int:
    """Return JWT expiration duration in minutes."""
    raw = os.getenv("JWT_EXPIRE_MINUTES", "480").strip()
    try:
        minutes = int(raw)
        return minutes if minutes > 0 else 480
    except ValueError:
        return 480


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored bcrypt hash."""
    if not plain_password or not password_hash:
        return False
    return bcrypt.checkpw(
        plain_password.encode("utf-8"),
        password_hash.encode("utf-8"),
    )


def create_access_token(user: dict[str, Any]) -> str:
    """Create a signed HS256 JWT for the authenticated user."""
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=get_jwt_expire_minutes())
    payload = {
        "sub": str(user["id"]),
        "email": user["email"],
        "name": user["full_name"],
        "role": user["role"],
        "employment_type": user.get("employment_type", "permanent"),
        "department": user.get("department") or "",
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, get_jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and validate an HS256 JWT."""
    try:
        payload = jwt.decode(
            token,
            get_jwt_secret(),
            algorithms=[JWT_ALGORITHM],
            options={"require": ["sub", "email", "exp"]},
        )
        return payload
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


def extract_token_from_request(request: Request) -> str | None:
    """Extract JWT from Authorization Bearer header or HttpOnly cookie."""
    auth_header = request.headers.get("Authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        if token:
            return token

    cookie_token = request.cookies.get(JWT_COOKIE_NAME, "").strip()
    return cookie_token or None


async def get_current_user(request: Request) -> dict[str, Any]:
    """FastAPI dependency that enforces a valid JWT session on protected routes."""
    token = extract_token_from_request(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(token)
    role = str(payload.get("role", "")).strip().lower()
    if role not in ("admin", "employee", "reviewer", "merchant"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or unrecognized user role.",
        )

    return {
        "id": payload["sub"],
        "email": payload["email"],
        "full_name": payload.get("name", ""),
        "role": role,
        "employment_type": payload.get("employment_type", "permanent"),
        "department": payload.get("department", ""),
    }


def require_roles(*allowed_roles: str):
    """FastAPI dependency factory enforcing server-side RBAC on protected routes."""
    normalized_allowed = {r.strip().lower() for r in allowed_roles}

    async def _role_checker(
        current_user: dict[str, Any] = Depends(get_current_user),
    ) -> dict[str, Any]:
        user_role = str(current_user.get("role", "")).strip().lower()
        if user_role not in normalized_allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Access denied for role '{user_role}'. "
                    f"Required role: {', '.join(sorted(normalized_allowed))}."
                ),
            )
        return current_user

    return _role_checker

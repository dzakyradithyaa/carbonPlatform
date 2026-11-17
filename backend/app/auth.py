import hashlib
import hmac
import os
import secrets
from datetime import datetime, timezone
from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session
from .db import get_db
from .models import LoginSession, Membership, Site, User

SESSION_COOKIE = "primestep_session"
CSRF_COOKIE = "primestep_csrf"
ALLOWED_ORIGINS = set(os.environ.get("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000").split(","))
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "false").lower() == "true"


def digest(value: str):
    return hashlib.sha256(value.encode()).hexdigest()


def password_hash(password: str):
    salt = secrets.token_bytes(16)
    value = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1).hex()
    return f"scrypt${salt.hex()}${value}"


def verify_password(password: str, value: str):
    try:
        algorithm, salt, expected = value.split("$")
        if algorithm != "scrypt":
            return False
        actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
        return hmac.compare_digest(expected, actual)
    except (ValueError, TypeError):
        return False


def check_origin(request: Request):
    origin = request.headers.get("origin")
    if origin and origin not in ALLOWED_ORIGINS:
        raise HTTPException(403, "Origin is not authorized for this application")
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Cross-site mutations are not permitted")


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    raw = request.cookies.get(SESSION_COOKIE)
    session = db.get(LoginSession, digest(raw)) if raw else None
    if not session or session.expires_at <= datetime.now(timezone.utc).isoformat():
        raise HTTPException(401, "Please sign in to continue")
    user = db.get(User, session.user_id)
    if not user or not user.active:
        raise HTTPException(401, "Account is inactive")
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        check_origin(request)
        csrf = request.headers.get("x-csrf-token", "")
        if not csrf or not hmac.compare_digest(digest(csrf), session.csrf_hash):
            raise HTTPException(403, "Refresh your session and retry: missing or invalid CSRF token")
    return user


def require_editor(user: User = Depends(current_user)) -> User:
    if user.role not in {"admin", "researcher", "surveyor"}:
        raise HTTPException(403, "An editor role is required")
    return user


def require_reviewer(user: User = Depends(current_user)) -> User:
    if user.role not in {"admin", "researcher"}:
        raise HTTPException(403, "A researcher or administrator is required")
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "An administrator role is required")
    return user


def ensure_site_access(db: Session, user: User, site_id: str):
    site = db.get(Site, site_id)
    if not site:
        raise HTTPException(404, "Site not found")
    if user.role != "admin" and not db.get(Membership, (user.id, site_id)):
        raise HTTPException(403, "You do not have access to this site")
    return site

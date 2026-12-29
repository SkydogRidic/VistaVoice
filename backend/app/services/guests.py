# -*- coding: utf-8 -*-
"""游客账号：注册、登录、刷新令牌、登出、管理员禁用/重置密码。

游客与管理员是两套独立的账号表、令牌 scope 与权限校验；邮箱只做标识，不验证、
不发验证码，也不提供自助找回密码。密码使用与管理员相同的 PBKDF2-HMAC-SHA256。
"""
from __future__ import annotations

import re
import sqlite3
import uuid
from datetime import datetime, timedelta

from app.config import get_config
from app.security import make_token, verify_token
from app.services import accounts

_TIME_FMT = "%Y-%m-%d %H:%M:%S"
_USERNAME_RE = re.compile(r"^[^\s\x00-\x1f]{2,40}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_FAILED_ATTEMPTS = 5
LOCK_MINUTES = 15


class GuestError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _now() -> datetime:
    return datetime.now()


def _now_text() -> str:
    return _now().strftime(_TIME_FMT)


def normalize_username(value: str | None) -> str:
    return (value or "").strip().casefold()


def normalize_email(value: str | None) -> str | None:
    text = (value or "").strip().lower()
    return text or None


def _validate_username(value: str) -> str:
    username = (value or "").strip()
    if not _USERNAME_RE.match(username):
        raise GuestError("用户名需为 2–40 个字符，且不能包含空白或控制字符")
    return username


def _validate_email(value: str | None) -> str | None:
    email = (value or "").strip()
    if not email:
        return None
    if len(email) > 254 or not _EMAIL_RE.match(email):
        raise GuestError("邮箱格式不正确")
    return email


def _validate_password(password: str) -> None:
    if not isinstance(password, str) or len(password) < 8:
        raise GuestError("密码至少 8 位")
    if len(password) > 128:
        raise GuestError("密码不能超过 128 位")


def public_user(row: dict) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "email": row.get("email"),
        "status": row["status"],
        "created_at": row.get("created_at"),
        "last_login_at": row.get("last_login_at"),
    }


def _audit(conn, actor: str, action: str, *, target_id: str = "",
           detail: str = "", ip: str = "") -> None:
    accounts.audit(conn, actor, action, role="visitor", target_type="guest_user",
                   target_id=target_id, detail=detail, ip=ip)


def get_guest(conn, user_id: int) -> dict | None:
    found = conn.execute("SELECT * FROM guest_user WHERE id=?", (user_id,)).fetchone()
    return dict(found) if found else None


def get_guest_by_account(conn, account: str) -> dict | None:
    norm = normalize_username(account)
    if not norm:
        return None
    found = conn.execute(
        "SELECT * FROM guest_user WHERE username_norm=? OR email_norm=?",
        (norm, norm)).fetchone()
    return dict(found) if found else None


def register(conn, *, username: str | None, password: str, email: str | None = None,
             ip: str = "") -> dict:
    email_value = _validate_email(email)
    raw_username = (username or "").strip() or (email_value or "")
    username_value = _validate_username(raw_username)
    _validate_password(password)
    username_norm = normalize_username(username_value)
    email_norm = normalize_email(email_value)
    if conn.execute("SELECT 1 FROM guest_user WHERE username_norm=?",
                    (username_norm,)).fetchone():
        raise GuestError("用户名已被注册", status=409)
    if email_norm and conn.execute("SELECT 1 FROM guest_user WHERE email_norm=?",
                                   (email_norm,)).fetchone():
        raise GuestError("邮箱已被注册", status=409)
    password_hash, salt = accounts.hash_password(password)
    try:
        cur = conn.execute(
            """INSERT INTO guest_user
               (username, username_norm, email, email_norm, password_hash, salt)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (username_value, username_norm, email_value, email_norm, password_hash, salt))
    except sqlite3.IntegrityError as exc:
        raise GuestError("用户名或邮箱已被注册", status=409) from exc
    user_id = int(cur.lastrowid)
    _audit(conn, username_value, "guest.register", target_id=str(user_id),
           detail=f"注册游客账号 {username_value}", ip=ip)
    return get_guest(conn, user_id) or {}


def login(conn, *, account: str, password: str, ip: str = "") -> dict:
    user = get_guest_by_account(conn, account)
    if not user:
        _audit(conn, account, "guest.login_failed", detail="账号不存在", ip=ip)
        raise GuestError("账号或密码错误", status=401)
    if user["status"] != "active":
        _audit(conn, user["username"], "guest.login_failed", target_id=str(user["id"]),
               detail="账号已停用", ip=ip)
        raise GuestError("账号已停用", status=403)
    locked_until = user.get("locked_until")
    if locked_until:
        try:
            locked_at = datetime.strptime(locked_until, _TIME_FMT)
        except ValueError:
            locked_at = None
        if locked_at and locked_at > _now():
            _audit(conn, user["username"], "guest.login_locked", target_id=str(user["id"]),
                   detail=f"锁定至 {locked_until}", ip=ip)
            raise GuestError(f"连续登录失败，账号锁定至 {locked_until}", status=423)
    if not accounts.verify_password(password, user["password_hash"], user["salt"]):
        attempts = int(user.get("failed_attempts") or 0) + 1
        locked = None
        if attempts >= MAX_FAILED_ATTEMPTS:
            locked = (_now() + timedelta(minutes=LOCK_MINUTES)).strftime(_TIME_FMT)
        conn.execute("UPDATE guest_user SET failed_attempts=?, locked_until=? WHERE id=?",
                     (attempts, locked, user["id"]))
        _audit(conn, user["username"], "guest.login_failed", target_id=str(user["id"]),
               detail=f"第 {attempts} 次口令错误" + (f"，锁定至 {locked}" if locked else ""), ip=ip)
        if locked:
            raise GuestError(
                f"连续登录失败 {MAX_FAILED_ATTEMPTS} 次，账号锁定 {LOCK_MINUTES} 分钟", status=423)
        raise GuestError("账号或密码错误", status=401)
    conn.execute(
        """UPDATE guest_user SET failed_attempts=0, locked_until=NULL,
               last_login_at=? WHERE id=?""", (_now_text(), user["id"]))
    _audit(conn, user["username"], "guest.login", target_id=str(user["id"]),
           detail="游客登录", ip=ip)
    return get_guest(conn, user["id"]) or user


def _issue_tokens(conn, user: dict) -> dict:
    app = get_config().app
    access_hours = float(getattr(app, "token_hours", 2))
    refresh_hours = float(getattr(
        app, "guest_refresh_token_hours", getattr(app, "refresh_token_hours", 168)))
    jti = uuid.uuid4().hex
    extra = {"uid": user["id"], "ver": int(user.get("token_version") or 0)}
    access = make_token(user["username"], "visitor", "access", access_hours,
                        scope="visitor", extra=extra)
    refresh = make_token(user["username"], "visitor", "refresh", refresh_hours,
                         scope="visitor", extra={**extra, "jti": jti})
    expires_at = (_now() + timedelta(hours=refresh_hours)).strftime(_TIME_FMT)
    conn.execute(
        "INSERT INTO guest_refresh_token (jti, user_id, expires_at) VALUES (?, ?, ?)",
        (jti, user["id"], expires_at))
    return {
        "access_token": access,
        "token": access,
        "refresh_token": refresh,
        "token_type": "bearer",
        "expires_in": int(access_hours * 3600),
        "user": public_user(user),
        "role": "visitor",
        "scope": "visitor",
        "_jti": jti,
    }


def issue_tokens(conn, user: dict) -> dict:
    bundle = _issue_tokens(conn, user)
    bundle.pop("_jti", None)
    return bundle


def refresh(conn, refresh_token: str, ip: str = "") -> dict:
    identity = verify_token(refresh_token, kind="refresh")
    if not identity or identity.get("scope") != "visitor" or not identity.get("jti"):
        raise GuestError("刷新令牌无效或已过期", status=401)
    jti = str(identity["jti"])
    try:
        user_id = int(identity.get("uid"))
        token_ver = int(identity.get("ver"))
    except (TypeError, ValueError):
        raise GuestError("刷新令牌无效或已过期", status=401) from None
    stored = conn.execute(
        "SELECT jti, user_id, expires_at, revoked_at FROM guest_refresh_token WHERE jti=?",
        (jti,)).fetchone()
    if not stored or stored["revoked_at"] or stored["expires_at"] <= _now_text():
        raise GuestError("刷新令牌无效或已过期", status=401)
    user = get_guest(conn, int(stored["user_id"]))
    if not user or user["id"] != user_id or user["status"] != "active":
        raise GuestError("账号不存在或已停用", status=401)
    if token_ver != int(user.get("token_version") or 0):
        raise GuestError("登录已失效，请重新登录", status=401)
    # 先原子撤销旧令牌，避免同一个刷新令牌被并发重放
    cur = conn.execute(
        """UPDATE guest_refresh_token SET revoked_at=?
           WHERE jti=? AND revoked_at IS NULL""", (_now_text(), jti))
    if cur.rowcount != 1:
        raise GuestError("刷新令牌无效或已过期", status=401)
    bundle = _issue_tokens(conn, user)
    new_jti = bundle.pop("_jti")
    conn.execute("UPDATE guest_refresh_token SET replaced_by=? WHERE jti=?", (new_jti, jti))
    _audit(conn, user["username"], "guest.refresh", target_id=str(user["id"]),
           detail="刷新令牌", ip=ip)
    return bundle


def logout(conn, user: dict, ip: str = "") -> None:
    """登出：访问令牌版本 +1 全部失效，同时撤销全部刷新令牌。"""
    conn.execute(
        "UPDATE guest_user SET token_version=token_version+1, updated_at=? WHERE id=?",
        (_now_text(), user["id"]))
    conn.execute(
        """UPDATE guest_refresh_token SET revoked_at=?
           WHERE user_id=? AND revoked_at IS NULL""", (_now_text(), user["id"]))
    _audit(conn, user["username"], "guest.logout", target_id=str(user["id"]),
           detail="游客登出", ip=ip)


def list_guests(conn, *, q: str | None = None, status: str | None = None,
                limit: int = 50, offset: int = 0) -> dict:
    clauses: list[str] = []
    params: list = []
    if q and q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(username LIKE ? OR email LIKE ?)")
        params.extend([like, like])
    if status:
        clauses.append("status=?")
        params.append(status)
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    total = int(conn.execute(
        f"SELECT COUNT(*) FROM guest_user {where}", params).fetchone()[0])
    limit = max(1, min(int(limit), 200))
    offset = max(0, int(offset))
    items = [public_user(dict(row)) for row in conn.execute(
        f"""SELECT id, username, email, status, created_at, last_login_at
            FROM guest_user {where} ORDER BY id DESC LIMIT ? OFFSET ?""",
        params + [limit, offset])]
    return {"items": items, "total": total, "limit": limit, "offset": offset}


def admin_update_guest(conn, user_id: int, *, status: str | None = None,
                       password: str | None = None, actor: str = "", ip: str = "") -> dict:
    user = get_guest(conn, user_id)
    if not user:
        raise GuestError("游客账号不存在", status=404)
    changes: list[str] = []
    params: list = []
    revoke = False
    if status is not None:
        if status not in ("active", "disabled"):
            raise GuestError("状态只能是 active / disabled")
        changes.append("status=?")
        params.append(status)
        if status == "disabled":
            revoke = True
    if password is not None:
        _validate_password(password)
        password_hash, salt = accounts.hash_password(password)
        changes.extend(["password_hash=?", "salt=?", "failed_attempts=0", "locked_until=NULL"])
        params.extend([password_hash, salt])
        revoke = True
    if not changes:
        return public_user(user)
    if revoke:
        changes.append("token_version=token_version+1")
    changes.append("updated_at=?")
    params.extend([_now_text(), user_id])
    conn.execute(f"UPDATE guest_user SET {', '.join(changes)} WHERE id=?", params)
    if revoke:
        conn.execute(
            """UPDATE guest_refresh_token SET revoked_at=?
               WHERE user_id=? AND revoked_at IS NULL""", (_now_text(), user_id))
    _audit(conn, actor, "guest.update", target_id=str(user_id),
           detail=f"更新游客账号 {user['username']}：{', '.join(c for c in changes if '=?' in c and not c.startswith('password_hash') and not c.startswith('salt'))}",
           ip=ip)
    return public_user(get_guest(conn, user_id) or user)


def reset_password(conn, user_id: int, password: str, actor: str = "", ip: str = "") -> dict:
    return admin_update_guest(conn, user_id, password=password, actor=actor, ip=ip)

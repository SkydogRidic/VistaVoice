# -*- coding: utf-8 -*-
"""管理端：游客账号列表/搜索/启停/重置密码 + 匿名试聊额度配置。"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.db import session
from app.security import require_role
from app.services import guests, trial

router = APIRouter(prefix="/api/admin", tags=["管理端 · 游客账号"])


class GuestPatch(BaseModel):
    status: str | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)


class ResetPasswordIn(BaseModel):
    password: str = Field(min_length=8, max_length=128)


class TrialLimitIn(BaseModel):
    daily_limit: int = Field(ge=0, le=100000)


def _ip(request: Request) -> str:
    return request.client.host if request.client else ""


@router.get("/guest-users")
def list_guest_users(
    q: str | None = None, status: str | None = None,
    limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
    _: dict = Depends(require_role("admin")),
):
    with session() as conn:
        return guests.list_guests(conn, q=q, status=status, limit=limit, offset=offset)


@router.patch("/guest-users/{user_id}")
def patch_guest_user(
    user_id: int, body: GuestPatch, request: Request,
    identity: dict = Depends(require_role("admin")),
):
    try:
        with session() as conn:
            return guests.admin_update_guest(
                conn, user_id, status=body.status, password=body.password,
                actor=identity["username"], ip=_ip(request))
    except guests.GuestError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from None


@router.post("/guest-users/{user_id}/reset-password")
def reset_guest_password(
    user_id: int, body: ResetPasswordIn, request: Request,
    identity: dict = Depends(require_role("admin")),
):
    try:
        with session() as conn:
            return guests.reset_password(
                conn, user_id, body.password, actor=identity["username"], ip=_ip(request))
    except guests.GuestError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from None


@router.get("/settings/trial")
def get_trial_setting(_: dict = Depends(require_role("admin"))):
    with session() as conn:
        limit = trial.daily_limit(conn)
        found = conn.execute(
            "SELECT updated_by, updated_at FROM system_setting WHERE key=?",
            (trial.SETTING_KEY,)).fetchone()
    return {
        "daily_limit": limit,
        "source": "database" if found else "config",
        "updated_by": found["updated_by"] if found else "",
        "updated_at": found["updated_at"] if found else "",
        "default_limit": trial.DEFAULT_LIMIT,
    }


@router.patch("/settings/trial")
def patch_trial_setting(
    body: TrialLimitIn, identity: dict = Depends(require_role("admin")),
):
    with session() as conn:
        try:
            limit = trial.set_daily_limit(conn, body.daily_limit, actor=identity["username"])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from None
        found = conn.execute(
            "SELECT updated_by, updated_at FROM system_setting WHERE key=?",
            (trial.SETTING_KEY,)).fetchone()
    return {
        "daily_limit": limit,
        "source": "database",
        "updated_by": found["updated_by"] if found else identity["username"],
        "updated_at": found["updated_at"] if found else "",
    }

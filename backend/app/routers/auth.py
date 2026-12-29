# -*- coding: utf-8 -*-
"""游客端账号 API：注册 / 登录 / 刷新 / 登出 / 当前账号。"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.db import session
from app.security import require_visitor
from app.services import guests

router = APIRouter(prefix="/api/auth/guest", tags=["游客账号"])


class RegisterIn(BaseModel):
    username: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=254)
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    account: str = Field(min_length=1, max_length=254, description="用户名或邮箱")
    password: str = Field(min_length=1, max_length=128)


class RefreshIn(BaseModel):
    refresh_token: str = Field(min_length=1)


def _ip(request: Request) -> str:
    return request.client.host if request.client else ""


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request):
    error = None
    user = None
    with session() as conn:
        try:
            user = guests.register(
                conn, username=body.username, password=body.password,
                email=body.email, ip=_ip(request))
        except guests.GuestError as exc:
            error = exc
    if error:
        raise HTTPException(status_code=error.status, detail=str(error))
    with session() as conn:
        return guests.issue_tokens(conn, user)


@router.post("/login")
def login(body: LoginIn, request: Request):
    error = None
    bundle = None
    # 失败计数与审计必须提交，所以捕获错误后先出事务再转 HTTPException
    with session() as conn:
        try:
            user = guests.login(conn, account=body.account, password=body.password,
                                ip=_ip(request))
            bundle = guests.issue_tokens(conn, user)
        except guests.GuestError as exc:
            error = exc
    if error:
        raise HTTPException(status_code=error.status, detail=str(error))
    return bundle


@router.post("/refresh")
def refresh(body: RefreshIn, request: Request):
    try:
        with session() as conn:
            return guests.refresh(conn, body.refresh_token, ip=_ip(request))
    except guests.GuestError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from None


@router.post("/logout")
def logout(request: Request, user: dict = Depends(require_visitor)):
    with session() as conn:
        guests.logout(conn, user, ip=_ip(request))
    return {"logged_out": True}


@router.get("/me")
def me(user: dict = Depends(require_visitor)):
    return guests.public_user(user)

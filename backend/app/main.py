# -*- coding: utf-8 -*-
"""VistaVoice 后台入口。

    uvicorn app.main:app --reload --port 8765
    接口文档：http://127.0.0.1:8765/docs
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_config
from app.db import database_url, init_db, is_postgres, session
from app.routers import (
    admin, admin_ext, admin_guide, admin_guests, admin_imports, auth, guide_public, ops,
    public, visitor,
)
from app.security import verify_token
from app.services import accounts, imports, local_tts_launcher, ratelimit
from app.services.embedding import embedding_info
from app.services.llm import llm_info

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("xiaojuan")


@asynccontextmanager
async def lifespan(_: FastAPI):
    db_path = init_db()
    logger.info("数据库就绪：%s", db_path)
    logger.info("向量化：%s", embedding_info())
    # 问答是模型生成还是抽取式，启动时说清楚：密钥没读到时不至于到演示才发现
    model = llm_info()
    logger.info("答案生成：%s", f"{model['model']}，{model['message']}" if model["model"] else model["message"])
    if local_tts_launcher.enabled():
        local_tts_launcher.start_worker()
    if imports.start_worker():
        logger.info("资料导入后台 worker 已启动")
    try:
        yield
    finally:
        imports.stop_worker()
        if local_tts_launcher.enabled():
            local_tts_launcher.stop_worker()


app = FastAPI(
    title="VistaVoice · 后台 API",
    description=(
        "景区知识 RAG 数据库与数字人导览后端：问答 / 检索 / 路线 / 讲解 / 情绪 / 报告 / 大屏。\n\n"
        "接口同时支持 `/api/...` 与 `/api/v1/...` 两种路径（SRS 3.1.4 版本化要求）。"
    ),
    version="0.5.0",
    lifespan=lifespan,
)

def _cors_origins() -> list[str]:
    raw = getattr(get_config().app, "cors_origins", ["*"])
    if isinstance(raw, str):
        raw = [item.strip() for item in raw.split(",") if item.strip()]
    origins = [str(item).strip() for item in (raw or []) if str(item).strip()]
    return origins or ["*"]


app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_methods=["*"],
    allow_headers=["*"],
)

# 上传媒体（景区背景图等）统一走 /media/<相对路径>；目录由 VV_UPLOAD_DIR 配置。
_media_dir = Path(get_config().app.upload_dir)
_media_dir.mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=str(_media_dir)), name="media")


@app.middleware("http")
async def media_cache_headers(request: Request, call_next):
    """景区背景等静态媒体允许客户端缓存 1 天。"""
    response = await call_next(request)
    if request.scope.get("path", "").startswith("/media/") and response.status_code == 200:
        response.headers.setdefault("Cache-Control", "public, max-age=86400")
    return response


@app.middleware("http")
async def public_rate_limit(request: Request, call_next):
    """SRS 3.1.4（6）：对外接口令牌桶限流（进程内滑动窗口）。"""
    path = request.scope.get("path", "")
    if path.startswith("/api/public/"):
        limits = getattr(get_config(), "limits", None)
        ask_path = path.endswith("/ask") or path.endswith("/ask/stream")
        limit = int(getattr(limits, "ask_per_minute", 60) if ask_path
                    else getattr(limits, "public_per_minute", 300))
        ip = request.client.host if request.client else "unknown"
        allowed, retry = ratelimit.allow(f"{ip}:{'ask' if ask_path else 'public'}", limit)
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"detail": "请求过于频繁，请稍后再试"},
                headers={"Retry-After": str(retry)})
    return await call_next(request)


@app.middleware("http")
async def admin_audit(request: Request, call_next):
    """管理端写操作自动审计（SRS FR-11 / 3.3.2（5））：登录与刷新由账号模块自己记。"""
    response = await call_next(request)
    path = request.scope.get("path", "")
    method = request.method.upper()
    if (path.startswith("/api/admin/") and method in {"POST", "PUT", "PATCH", "DELETE"}
            and path not in {"/api/admin/login", "/api/admin/refresh"}):
        try:
            identity = verify_token(
                (request.headers.get("authorization") or "").split(" ", 1)[-1].strip())
            if identity and identity.get("scope") != "admin":
                identity = None
            actor = identity["username"] if identity else ""
            role = identity["role"] if identity else ""
            with session() as conn:
                accounts.audit(
                    conn, actor, f"{method} {path}", role=role, target_type="api",
                    detail=f"HTTP {response.status_code}",
                    ip=request.client.host if request.client else "")
        except Exception:  # noqa: BLE001 审计失败不能影响业务响应
            logger.exception("写审计日志失败：%s %s", method, path)
    return response


# 放在最后注册 = 最外层：先把 /api/v1/... 重写成 /api/...，限流与审计才能看到统一路径。
@app.middleware("http")
async def api_version_alias(request: Request, call_next):
    """SRS 3.1.4：统一前缀 /api/v1。内部仍按 /api/... 路由，这里做等价重写。"""
    path = request.scope.get("path", "")
    if path.startswith("/api/v1/"):
        request.scope["path"] = "/api" + path[len("/api/v1"):]
    return await call_next(request)


app.include_router(admin.router)
app.include_router(admin_ext.router)
app.include_router(admin_guide.router)
app.include_router(admin_guests.router)
app.include_router(admin_imports.router)
app.include_router(auth.router)
app.include_router(ops.router)
app.include_router(public.router)
app.include_router(visitor.router)
app.include_router(guide_public.router)


@app.get("/health")
def health():
    app_cfg = get_config().app
    database_ok = True
    try:
        with session() as conn:
            conn.execute("SELECT 1").fetchone()
    except Exception:  # noqa: BLE001 健康检查要返回可诊断结果而不是裸 500
        logger.exception("健康检查：数据库连接失败")
        database_ok = False
    return {
        "ok": database_ok,
        "service": "VistaVoice 后台",
        "version": app.version,
        "database": "postgresql" if is_postgres(database_url()) else "sqlite",
        "database_ok": database_ok,
        "public_base_url": str(getattr(app_cfg, "public_base_url", "") or ""),
        "embedding": embedding_info(),
        "llm": llm_info(),
    }


@app.get("/")
def root():
    return RedirectResponse(url="/docs")

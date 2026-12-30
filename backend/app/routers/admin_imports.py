# -*- coding: utf-8 -*-
"""管理端：资料自动导入（上传 → 解析 → LLM 草稿 → 人工审核 → 发布）。第三阶段第 19–21 项。"""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, Field

from app.db import session
from app.security import require_role
from app.services import imports

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/admin", tags=["管理端 · 资料导入"])


class DraftPatchIn(BaseModel):
    title: str | None = Field(default=None, max_length=160)
    content: str | None = Field(default=None, max_length=5000)
    fields: dict | None = None


class SplitIn(BaseModel):
    at: int
    title: str | None = Field(default=None, max_length=120)


class MergeIn(BaseModel):
    draft_ids: list[int] = Field(min_length=2, max_length=50)
    title: str | None = Field(default=None, max_length=120)


class PublishIn(BaseModel):
    draft_ids: list[int] | None = Field(default=None, max_length=500)


@router.get("/imports/meta")
def import_meta(_: dict = Depends(require_role("viewer"))):
    """支持的格式、大小上限与当前大模型配置状态（不返回密钥）。"""
    return imports.import_meta()


@router.get("/imports")
def list_imports(area_id: str | None = None, status: str | None = None,
                 limit: int = Query(50, ge=1, le=200),
                 _: dict = Depends(require_role("viewer"))):
    if status and status not in imports.TASK_STATUSES:
        raise HTTPException(status_code=422, detail="任务状态取值不合法")
    with session() as conn:
        return {"items": imports.list_tasks(conn, area_id=area_id, status=status, limit=limit)}


@router.post("/imports", status_code=201)
async def upload_import(
    response: Response,
    area_id: str = Form(...),
    file: UploadFile = File(...),
    identity: dict = Depends(require_role("operator")),
):
    """上传资料并创建后台解析任务。校验/解析失败在创建任务前就拒绝，不产生脏任务。"""
    filename = imports.safe_filename(file.filename or "upload")
    data = await file.read(imports.max_upload_bytes() + 1)
    if not data:
        raise HTTPException(status_code=400, detail="文件为空")
    if len(data) > imports.max_upload_bytes():
        raise HTTPException(
            status_code=413,
            detail=f"文件超过 {imports.max_upload_bytes() // (1024 * 1024)}MB 上限")
    try:
        parsed = imports.detect_and_parse(filename, data)
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    try:
        with session() as conn:
            task, created = imports.create_task(
                conn, area_id=area_id, filename=filename, data=data,
                created_by=identity.get("username", ""), parsed=parsed)
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None
    if not created:
        response.status_code = 200
        task = {**task, "reused": True}
    else:
        imports.notify_worker()
    return task


@router.get("/imports/{task_id}")
def get_import(task_id: int, _: dict = Depends(require_role("viewer"))):
    with session() as conn:
        task = imports._task_row(conn, task_id)
        payload = imports.task_payload(conn, task, with_drafts=True)
    return payload


@router.get("/imports/{task_id}/drafts")
def list_import_drafts(task_id: int, kind: str | None = None, status: str | None = None,
                       _: dict = Depends(require_role("viewer"))):
    if kind and kind not in imports.DRAFT_KINDS:
        raise HTTPException(status_code=422, detail="草稿类型取值不合法")
    if status and status not in ("pending", "published", "discarded"):
        raise HTTPException(status_code=422, detail="草稿状态取值不合法")
    with session() as conn:
        imports._task_row(conn, task_id)
        return {"items": imports._draft_rows(conn, task_id, kind=kind, status=status)}


@router.post("/imports/{task_id}/retry")
def retry_import(task_id: int, identity: dict = Depends(require_role("operator"))):
    try:
        with session() as conn:
            task = imports.retry_task(conn, task_id, identity.get("username", ""))
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None
    imports.notify_worker()
    return task


@router.post("/imports/{task_id}/publish")
def publish_import(task_id: int, body: PublishIn,
                   identity: dict = Depends(require_role("operator"))):
    """人工确认发布：单事务写入知识库/景点/演出并向量化；失败回滚，重复调用幂等。"""
    try:
        with session() as conn:
            return imports.publish_task(
                conn, task_id, actor=identity.get("username", ""), draft_ids=body.draft_ids)
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 事务已回滚，返回可读错误
        logger.exception("发布导入任务失败 task=%s", task_id)
        raise HTTPException(status_code=500, detail=f"发布失败，已回滚：{str(exc)[:200]}") from None


@router.post("/imports/{task_id}/discard")
def discard_import(task_id: int, identity: dict = Depends(require_role("operator"))):
    try:
        with session() as conn:
            return imports.discard_task(conn, task_id, identity.get("username", ""))
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None


@router.patch("/drafts/{draft_id}")
def patch_import_draft(draft_id: int, body: DraftPatchIn,
                       _: dict = Depends(require_role("operator"))):
    try:
        with session() as conn:
            return imports.update_draft(conn, draft_id, body.model_dump(exclude_unset=True))
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None


@router.post("/drafts/{draft_id}/discard")
def discard_import_draft(draft_id: int, _: dict = Depends(require_role("operator"))):
    try:
        with session() as conn:
            return imports.discard_draft(conn, draft_id)
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None


@router.post("/drafts/{draft_id}/restore")
def restore_import_draft(draft_id: int, _: dict = Depends(require_role("operator"))):
    try:
        with session() as conn:
            return imports.restore_draft(conn, draft_id)
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None


@router.post("/drafts/{draft_id}/split")
def split_import_draft(draft_id: int, body: SplitIn,
                       _: dict = Depends(require_role("operator"))):
    try:
        with session() as conn:
            return imports.split_knowledge_draft(conn, draft_id, body.at, body.title)
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None


@router.post("/drafts/merge")
def merge_import_drafts(body: MergeIn, _: dict = Depends(require_role("operator"))):
    try:
        with session() as conn:
            return imports.merge_knowledge_drafts(conn, body.draft_ids, body.title)
    except imports.ImportFailure as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None

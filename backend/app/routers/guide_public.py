# -*- coding: utf-8 -*-
"""游客端：景区导游选项、我的导游配置、声线试听与按账号聊天历史（第二阶段）。"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.db import rows, session
from app.security import optional_visitor, require_visitor
from app.services import chat, guide, voice

router = APIRouter(prefix="/api/public", tags=["游客端 · 我的导游"])


class GuideConfigIn(BaseModel):
    avatar_id: str = Field(min_length=1, max_length=80)
    voice_id: str = Field(default="", max_length=80)
    persona_id: str = Field(min_length=1, max_length=80)


class VoiceSampleIn(BaseModel):
    area_id: str
    voice_id: str
    text: str = Field(default="你好，我是你的景区 AI 导游，欢迎来到景区。", max_length=120)


class VoiceAnswerIn(BaseModel):
    area_id: str
    text: str = Field(min_length=1, max_length=2000)
    voice_id: str | None = Field(default=None, max_length=80)
    speed: float | None = Field(default=None, ge=0.8, le=1.5)


@router.get("/areas/{area_id}/guide-options")
def guide_options(area_id: str):
    with session() as conn:
        try:
            return guide.public_options(conn, area_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None


@router.get("/areas/{area_id}/guide-config")
def guide_config(area_id: str, visitor: dict | None = Depends(optional_visitor)):
    with session() as conn:
        try:
            return guide.effective_guide(
                conn, area_id, guest_id=int(visitor["id"]) if visitor else None)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None


@router.put("/areas/{area_id}/guide-config")
def save_guide_config(area_id: str, body: GuideConfigIn,
                      visitor: dict = Depends(require_visitor)):
    with session() as conn:
        try:
            return guide.save_guest_config(
                conn, int(visitor["id"]), area_id,
                body.avatar_id, body.voice_id, body.persona_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from None


@router.post("/voice/sample")
def voice_sample(body: VoiceSampleIn, _: dict = Depends(require_visitor)):
    """声线试听：只允许试听该景区可用且已启用的声线，返回真实音频字节。"""
    with session() as conn:
        try:
            guide.public_area(conn, body.area_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None
        available = {item["id"]: item for item in guide.available_voice_rows(conn, body.area_id)}
        row = available.get(body.voice_id)
        if not row:
            raise HTTPException(status_code=422, detail="该声线不在当前景区可用范围、已停用或尚未就绪")
    try:
        audio, content_type = voice.synthesize(
            body.text, row, speed=1.0, fmt="wav" if row.get("provider") == "local_f5" else "mp3",
            max_chars=120)
    except voice.VoiceError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from None
    return Response(content=audio, media_type=content_type,
                    headers={"Cache-Control": "no-store"})


@router.post("/voice/answer")
def voice_answer(body: VoiceAnswerIn, visitor: dict = Depends(require_visitor)):
    """回答语音合成（第三阶段）：用游客当前生效声线（账号配置/景区默认）合成完整回答。

    - 仅登录游客可调用；
    - 文本超过 `voice.max_answer_chars` 时在句末截断，并返回响应头
      `X-VistaVoice-Truncated: 1`（客户端仍展示完整文字回答）；
    - 按声线档案的 provider 选择 F5-TTS（本机测试，audio/wav）或豆包（audio/mpeg）；
    - 供应商未就绪/超时/繁忙返回可读的 4xx/5xx（`{"detail": "..."}`），不返回空音频。
    """
    with session() as conn:
        try:
            guide.public_area(conn, body.area_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None
        effective = guide.effective_guide(
            conn, body.area_id, guest_id=int(visitor["id"]))
        voice_id = (body.voice_id or effective.get("voice_id") or "").strip()
        if not voice_id:
            raise HTTPException(
                status_code=409,
                detail="当前景区还没有可用声线，请先在「我的导游」选择声线或联系管理员配置")
        allowed = {item["id"] for item in guide.available_voice_rows(conn, body.area_id)}
        if voice_id not in allowed:
            raise HTTPException(
                status_code=422, detail="该声线不在当前景区可用范围、已停用或尚未就绪")
        try:
            row = voice.get_voice_row(conn, voice_id)
        except LookupError:
            raise HTTPException(status_code=422, detail="声线不存在") from None
    text, truncated = voice.prepare_answer_text(body.text)
    if not text:
        raise HTTPException(status_code=422, detail="回答文本为空，无法合成语音")
    try:
        audio, content_type = voice.synthesize(
            text, row, speed=float(body.speed if body.speed is not None else 1.0),
            fmt=None, max_chars=2000)
    except voice.VoiceError as exc:
        headers = {"Retry-After": "2"} if exc.status in (503, 504) else None
        raise HTTPException(
            status_code=exc.status, detail=exc.message, headers=headers) from None
    return Response(
        content=audio, media_type=content_type,
        headers={
            "Cache-Control": "no-store",
            "X-VistaVoice-Truncated": "1" if truncated else "0",
            "X-VistaVoice-Voice-Id": voice_id,
        })


@router.get("/chat/history")
def chat_history(area_id: str | None = None, limit: int = Query(50, ge=1, le=100),
                 visitor: dict = Depends(require_visitor)):
    clause, params = ("AND q.area_id=?", [area_id]) if area_id else ("", [])
    sql = f"""
        SELECT s.*, (SELECT x.question FROM qa_log x WHERE x.id=s.last_id) AS last_question,
               (SELECT COALESCE(a.name, '') FROM scenic_area a WHERE a.id=s.area_id) AS area_name
        FROM (
            SELECT q.session_id, q.area_id, MAX(q.id) AS last_id,
                   MIN(q.created_at) AS started_at, MAX(q.created_at) AS updated_at,
                   COUNT(*) AS turns
            FROM qa_log q
            WHERE q.guest_user_id=? AND q.answer IS NOT NULL AND length(q.answer)>0
              {clause}
            GROUP BY q.session_id, q.area_id
            ORDER BY last_id DESC LIMIT ?
        ) s
        ORDER BY s.last_id DESC
    """
    with session() as conn:
        return {"items": rows(conn, sql, [int(visitor["id"]), *params, limit])}


def _check_owned(conn, session_id: str, area_id: str, guest_id: int) -> None:
    if not chat.SESSION_ID.fullmatch(session_id):
        raise HTTPException(status_code=422, detail="session_id 格式不正确")
    found = conn.execute(
        "SELECT 1 FROM qa_log WHERE guest_user_id=? AND session_id=? AND area_id=? LIMIT 1",
        (guest_id, session_id, area_id)).fetchone()
    if not found:
        raise HTTPException(status_code=404, detail="聊天记录不存在")


@router.get("/chat/history/{session_id}")
def chat_history_turns(session_id: str, area_id: str,
                       visitor: dict = Depends(require_visitor)):
    with session() as conn:
        _check_owned(conn, session_id, area_id, int(visitor["id"]))
        return {"session_id": session_id, "area_id": area_id,
                "turns": chat.session_turns(
                    conn, session_id, area_id, guest_user_id=int(visitor["id"]))}


@router.delete("/chat/history/{session_id}")
def delete_chat_history(session_id: str, area_id: str,
                        visitor: dict = Depends(require_visitor)):
    with session() as conn:
        if not chat.SESSION_ID.fullmatch(session_id):
            raise HTTPException(status_code=422, detail="session_id 格式不正确")
        cur = conn.execute(
            "DELETE FROM qa_log WHERE guest_user_id=? AND session_id=? AND area_id=?",
            (int(visitor["id"]), session_id, area_id))
        return {"deleted": int(cur.rowcount or 0), "session_id": session_id}

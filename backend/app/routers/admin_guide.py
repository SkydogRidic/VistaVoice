# -*- coding: utf-8 -*-
"""管理端：景区背景/主题、素材目录、景区可用范围与默认组合、声线启停。"""
from __future__ import annotations

import re
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.db import session
from app.security import require_role
from app.services import areas, guide, voice

router = APIRouter(prefix="/api/admin", tags=["管理端 · 景区与素材"])

MAX_BACKGROUND_READ = areas.MAX_BACKGROUND_BYTES + 1


class AreaPatch(BaseModel):
    name: str | None = Field(default=None, max_length=60)
    tag: str | None = Field(default=None, max_length=100)
    level: str | None = Field(default=None, max_length=40)
    intro: str | None = Field(default=None, max_length=2000)
    theme_color: str | None = Field(default=None, max_length=7)


class AvatarCatalogPatch(BaseModel):
    name: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, max_length=500)
    gender: str | None = Field(default=None, max_length=20)
    style: str | None = Field(default=None, max_length=60)
    preview_url: str | None = Field(default=None, max_length=500)
    enabled: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=100000)


class PersonaIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    description: str = Field(default="", max_length=500)
    system_prompt: str = Field(min_length=1, max_length=8000)
    tags: str = Field(default="", max_length=200)
    enabled: bool = True
    sort_order: int = Field(default=0, ge=0, le=100000)


class PersonaPatch(BaseModel):
    name: str | None = Field(default=None, max_length=60)
    description: str | None = Field(default=None, max_length=500)
    system_prompt: str | None = Field(default=None, max_length=8000)
    tags: str | None = Field(default=None, max_length=200)
    enabled: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=100000)


class MaterialsIn(BaseModel):
    avatar_ids: list[str] = Field(default_factory=list)
    voice_ids: list[str] = Field(default_factory=list)
    persona_ids: list[str] = Field(default_factory=list)
    default: dict = Field(default_factory=dict)


class VoicePatch(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    enabled: bool | None = None


def _normalize_url(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    if re.match(r"^https?://", text, re.I) or text.startswith("/"):
        return text[:500]
    raise HTTPException(status_code=422, detail="图片地址必须是 http(s):// 或 / 开头的相对地址")


def _other_enabled_count(conn, table: str, exclude_id: str) -> int:
    return int(conn.execute(
        f"SELECT COUNT(*) FROM {table} WHERE enabled=1 AND id<>?", (exclude_id,)).fetchone()[0])


# ---------------- 景区 ----------------

@router.patch("/areas/{area_id}")
def patch_area(area_id: str, body: AreaPatch, _: dict = Depends(require_role("admin"))):
    with session() as conn:
        try:
            return areas.update_area(conn, area_id, body.model_dump())
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None
        except areas.AreaError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.message) from None


@router.post("/areas/{area_id}/background")
async def upload_area_background(area_id: str, file: UploadFile = File(...),
                                 _: dict = Depends(require_role("admin"))):
    data = await file.read(MAX_BACKGROUND_READ)
    with session() as conn:
        try:
            return areas.set_background(conn, area_id, file.filename or "", data)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None
        except areas.AreaError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.message) from None


@router.delete("/areas/{area_id}/background")
def delete_area_background(area_id: str, _: dict = Depends(require_role("admin"))):
    with session() as conn:
        try:
            return areas.clear_background(conn, area_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None


# ---------------- 形象目录 ----------------

@router.get("/avatar-catalog")
def list_avatar_catalog(_: dict = Depends(require_role("admin"))):
    with session() as conn:
        return {"items": guide.avatar_catalog(conn, include_disabled=True)}


@router.patch("/avatar-catalog/{avatar_id:path}")
def patch_avatar_catalog(avatar_id: str, body: AvatarCatalogPatch,
                         _: dict = Depends(require_role("admin"))):
    fields = body.model_dump(exclude_unset=True)
    with session() as conn:
        found = conn.execute("SELECT * FROM avatar_catalog WHERE id=?", (avatar_id,)).fetchone()
        if not found:
            raise HTTPException(status_code=404, detail="形象不存在")
        updates, params = [], []
        for key in ("name", "description", "gender", "style"):
            if key in fields and fields[key] is not None:
                value = str(fields[key]).strip()
                if key == "name" and not value:
                    raise HTTPException(status_code=422, detail="形象名称不能为空")
                updates.append(f"{key}=?")
                params.append(value)
        if "preview_url" in fields and fields["preview_url"] is not None:
            updates.append("preview_url=?")
            params.append(_normalize_url(fields["preview_url"]))
        if "enabled" in fields and fields["enabled"] is not None:
            if fields["enabled"] is False and _other_enabled_count(
                    conn, "avatar_catalog", avatar_id) == 0:
                raise HTTPException(status_code=409, detail="至少保留一款启用的官方形象")
            updates.append("enabled=?")
            params.append(1 if fields["enabled"] else 0)
        if "sort_order" in fields and fields["sort_order"] is not None:
            updates.append("sort_order=?")
            params.append(int(fields["sort_order"]))
        if updates:
            updates.append("updated_at=datetime('now','localtime')")
            params.append(avatar_id)
            conn.execute(f"UPDATE avatar_catalog SET {', '.join(updates)} WHERE id=?", params)
        guide.reconcile_defaults(conn)
        item = conn.execute("SELECT * FROM avatar_catalog WHERE id=?", (avatar_id,)).fetchone()
        data = dict(item)
        data["enabled"] = bool(data["enabled"])
        data["model_url"] = guide.public_url(data.get("model_url"))
        data["preview_url"] = guide.public_url(data.get("preview_url"))
        return data


# ---------------- 性格目录 ----------------

@router.get("/personas")
def list_personas(_: dict = Depends(require_role("admin"))):
    with session() as conn:
        return {"items": guide.persona_list(conn, include_disabled=True, include_prompt=True)}


@router.post("/personas", status_code=201)
def create_persona(body: PersonaIn, _: dict = Depends(require_role("admin"))):
    name = body.name.strip()
    prompt = body.system_prompt.strip()
    if not name or not prompt:
        raise HTTPException(status_code=422, detail="名称和系统提示词不能为空")
    persona_id = "persona_" + uuid.uuid4().hex[:10]
    with session() as conn:
        conn.execute(
            """INSERT INTO persona
               (id, name, description, system_prompt, tags, enabled, is_preset, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, 0, ?)""",
            (persona_id, name[:60], body.description.strip()[:500], prompt[:8000],
             body.tags.strip()[:200], 1 if body.enabled else 0, int(body.sort_order)))
        guide.reconcile_defaults(conn)
        return guide.persona_row(conn, persona_id)


@router.patch("/personas/{persona_id}")
def patch_persona(persona_id: str, body: PersonaPatch,
                  _: dict = Depends(require_role("admin"))):
    fields = body.model_dump(exclude_unset=True)
    with session() as conn:
        found = conn.execute("SELECT * FROM persona WHERE id=?", (persona_id,)).fetchone()
        if not found:
            raise HTTPException(status_code=404, detail="性格不存在")
        updates, params = [], []
        for key in ("name", "description", "tags", "system_prompt"):
            if key in fields and fields[key] is not None:
                value = str(fields[key]).strip()
                if key in ("name", "system_prompt") and not value:
                    raise HTTPException(
                        status_code=422,
                        detail="性格名称不能为空" if key == "name" else "系统提示词不能为空")
                updates.append(f"{key}=?")
                params.append(value)
        if "enabled" in fields and fields["enabled"] is not None:
            if fields["enabled"] is False and _other_enabled_count(conn, "persona", persona_id) == 0:
                raise HTTPException(status_code=409, detail="至少保留一条启用的性格")
            updates.append("enabled=?")
            params.append(1 if fields["enabled"] else 0)
        if "sort_order" in fields and fields["sort_order"] is not None:
            updates.append("sort_order=?")
            params.append(int(fields["sort_order"]))
        if updates:
            updates.append("updated_at=datetime('now','localtime')")
            params.append(persona_id)
            conn.execute(f"UPDATE persona SET {', '.join(updates)} WHERE id=?", params)
        guide.reconcile_defaults(conn)
        return guide.persona_row(conn, persona_id)


@router.delete("/personas/{persona_id}")
def delete_persona(persona_id: str, _: dict = Depends(require_role("admin"))):
    with session() as conn:
        found = conn.execute("SELECT * FROM persona WHERE id=?", (persona_id,)).fetchone()
        if not found:
            raise HTTPException(status_code=404, detail="性格不存在")
        if int(found["is_preset"] or 0):
            raise HTTPException(status_code=409, detail="预置性格不能删除，可以停用")
        conn.execute(
            "DELETE FROM area_material WHERE kind='persona' AND material_id=?", (persona_id,))
        conn.execute("DELETE FROM persona WHERE id=?", (persona_id,))
        guide.reconcile_defaults(conn)
        return {"deleted": persona_id}


# ---------------- 景区可用范围与默认组合 ----------------

@router.get("/areas/{area_id}/materials")
def area_materials(area_id: str, _: dict = Depends(require_role("admin"))):
    with session() as conn:
        try:
            return guide.area_materials_admin(conn, area_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None


@router.put("/areas/{area_id}/materials")
def save_area_materials(area_id: str, body: MaterialsIn,
                        _: dict = Depends(require_role("admin"))):
    with session() as conn:
        try:
            return guide.save_area_materials(conn, area_id, body.model_dump())
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from None


# ---------------- 声线启停 ----------------

@router.patch("/voices/{voice_id}")
def patch_voice(voice_id: str, body: VoicePatch, _: dict = Depends(require_role("admin"))):
    with session() as conn:
        try:
            item = voice.update_voice(conn, voice_id, name=body.name, enabled=body.enabled)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from None
        except voice.VoiceError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.message) from None
        guide.reconcile_defaults(conn)
        return item

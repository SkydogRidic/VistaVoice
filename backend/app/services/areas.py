# -*- coding: utf-8 -*-
"""景区基础信息、背景图与主题色（第二阶段第 7 项）。"""
from __future__ import annotations

import re
import sqlite3
import uuid
from pathlib import Path

from app.config import get_config
from app.services import guide

THEME_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_BACKGROUND_BYTES = 5 * 1024 * 1024
_BACKGROUND_DIR = "areas"


class AreaError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def upload_root() -> Path:
    return Path(get_config().app.upload_dir)


def _area(conn: sqlite3.Connection, area_id: str) -> dict:
    found = conn.execute("SELECT * FROM scenic_area WHERE id=?", (area_id,)).fetchone()
    if not found:
        raise LookupError("景区不存在")
    return dict(found)


def update_area(conn: sqlite3.Connection, area_id: str, data: dict) -> dict:
    current = _area(conn, area_id)
    updates, params = [], []
    if data.get("name") is not None:
        name = str(data["name"]).strip()[:60]
        if not name:
            raise AreaError("景区名称不能为空")
        duplicate = conn.execute(
            "SELECT id FROM scenic_area WHERE name=? AND id<>?", (name, area_id)).fetchone()
        if duplicate:
            raise AreaError("已存在同名景区", 409)
        updates.append("name=?")
        params.append(name)
    for key, limit in (("tag", 100), ("level", 40), ("intro", 2000)):
        if data.get(key) is not None:
            updates.append(f"{key}=?")
            params.append(str(data[key]).strip()[:limit])
    if data.get("theme_color") is not None:
        color = str(data["theme_color"]).strip()
        if color and not THEME_COLOR.fullmatch(color):
            raise AreaError("主题色必须是 #RRGGBB 格式，或留空使用内置主题")
        updates.append("theme_color=?")
        params.append(color.lower())
    if updates:
        params.append(area_id)
        conn.execute(f"UPDATE scenic_area SET {', '.join(updates)} WHERE id=?", params)
        # 景区名称变化时，刷新旧场景设置的默认标签（仅当它原来等于旧名称）。
        if data.get("name") is not None and str(current.get("name") or "") != str(
                data["name"]).strip()[:60]:
            new_name = str(data["name"]).strip()[:60]
            conn.execute(
                "UPDATE scene_setting SET scene_label=? WHERE area_id=? AND scene_label=?",
                (new_name, area_id, current.get("name") or ""))
    return guide.public_area(conn, area_id)


def _detect_image(data: bytes) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return ""


def _remove_local(url: str, area_id: str) -> None:
    prefix = f"/media/{_BACKGROUND_DIR}/{area_id}/"
    if not str(url or "").startswith(prefix):
        return
    path = (upload_root() / _BACKGROUND_DIR / area_id / Path(url).name).resolve()
    target = (upload_root() / _BACKGROUND_DIR / area_id).resolve()
    if target in path.parents and path.is_file():
        try:
            path.unlink()
        except OSError:
            pass


def set_background(conn: sqlite3.Connection, area_id: str, filename: str,
                   data: bytes) -> dict:
    """保存景区背景图（PNG/JPEG/WebP，≤5 MiB），返回公开地址与可缓存 URL。"""
    current = _area(conn, area_id)
    if not data:
        raise AreaError("请选择要上传的图片", 422)
    if len(data) > MAX_BACKGROUND_BYTES:
        raise AreaError("背景图不能超过 5 MB", 422)
    suffix = _detect_image(data)
    if not suffix:
        raise AreaError("只支持 PNG、JPEG、WebP 图片", 422)
    directory = upload_root() / _BACKGROUND_DIR / area_id
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"bg-{uuid.uuid4().hex[:12]}{suffix}"
    target.write_bytes(data)
    _remove_local(str(current.get("background_url") or ""), area_id)
    url = f"/media/{_BACKGROUND_DIR}/{area_id}/{target.name}"
    conn.execute("UPDATE scenic_area SET background_url=? WHERE id=?", (url, area_id))
    return {"area_id": area_id, "background_url": guide.public_url(url),
            "stored_url": url, "bytes": len(data),
            "filename": str(filename or target.name)[:200]}


def clear_background(conn: sqlite3.Connection, area_id: str) -> dict:
    current = _area(conn, area_id)
    _remove_local(str(current.get("background_url") or ""), area_id)
    conn.execute("UPDATE scenic_area SET background_url='' WHERE id=?", (area_id,))
    return {"area_id": area_id, "background_url": ""}

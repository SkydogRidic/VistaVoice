# -*- coding: utf-8 -*-
"""第二阶段：景区素材目录、可用范围、默认组合与游客“我的导游”配置。

目录（avatar_catalog / persona / voice_profile）是全局素材库；
area_material 决定某景区可用哪些素材，area_default_guide 保存该景区默认组合；
guest_guide_config 保存登录游客按“账号 + 景区”选择的组合。

所有写入都先校验、再由 reconcile_defaults 兜底：任何景区只要还有可用素材，
默认组合就始终合法（启用、可用、声线就绪）。
"""
from __future__ import annotations

import sqlite3
from typing import Any

from app.config import get_config
from app.db import rows

KINDS = ("avatar", "voice", "persona")
GUIDE_PERSONA_ID = "guide-persona"
_PERSONA_MIGRATION_KEY = "migration.phase2_personas"


def public_url(value: Any) -> str:
    """把 /media/... 相对地址补成 PUBLIC_BASE_URL 绝对地址；未配置时保持相对路径。"""
    text = str(value or "")
    if not text:
        return ""
    base = str(getattr(get_config().app, "public_base_url", "") or "").rstrip("/")
    if base and text.startswith("/media/"):
        return base + text
    return text


def _area_row(conn: sqlite3.Connection, area_id: str) -> dict:
    found = conn.execute("SELECT * FROM scenic_area WHERE id=?", (area_id,)).fetchone()
    if not found:
        raise LookupError("景区不存在")
    return dict(found)


def public_area(conn: sqlite3.Connection, area_id: str) -> dict:
    area = _area_row(conn, area_id)
    return {
        "id": area["id"], "name": area["name"], "tag": area.get("tag") or "",
        "level": area.get("level") or "", "intro": area.get("intro") or "",
        "background_url": public_url(area.get("background_url")),
        "theme_color": area.get("theme_color") or "",
    }


def _bool(value: Any) -> bool:
    return bool(int(value or 0))


# ---------------- 目录 ----------------

def avatar_catalog(conn: sqlite3.Connection, include_disabled: bool = False) -> list[dict]:
    where = "" if include_disabled else "WHERE enabled=1"
    found = rows(conn, f"SELECT * FROM avatar_catalog {where} ORDER BY sort_order, id")
    for item in found:
        item["enabled"] = _bool(item.get("enabled"))
        item["model_url"] = public_url(item.get("model_url"))
        item["preview_url"] = public_url(item.get("preview_url"))
    return found


def persona_list(conn: sqlite3.Connection, include_disabled: bool = False,
                 include_prompt: bool = True) -> list[dict]:
    where = "" if include_disabled else "WHERE enabled=1"
    found = rows(conn, f"SELECT * FROM persona {where} ORDER BY sort_order, id")
    for item in found:
        item["enabled"] = _bool(item.get("enabled"))
        item["is_preset"] = _bool(item.get("is_preset"))
        if not include_prompt:
            item.pop("system_prompt", None)
    return found


def persona_row(conn: sqlite3.Connection, persona_id: str) -> dict | None:
    if not persona_id:
        return None
    found = conn.execute("SELECT * FROM persona WHERE id=?", (persona_id,)).fetchone()
    if not found:
        return None
    item = dict(found)
    item["enabled"] = _bool(item.get("enabled"))
    item["is_preset"] = _bool(item.get("is_preset"))
    return item


def voice_usage(row: dict) -> tuple[str, str]:
    """声线用途：F5 仅本机测试；豆包用于正式/手动验证。"""
    if str(row.get("provider") or "") == "local_f5":
        return "test", "本机测试"
    return "production", "对外/手动验证"


def voice_public(row: dict) -> dict:
    usage, label = voice_usage(row)
    return {
        "id": row["id"], "name": row.get("name") or "", "provider": row.get("provider") or "",
        "model": row.get("model") or "", "speaker_id": row.get("speaker_id") or "",
        "status": row.get("status") or "", "enabled": _bool(row.get("enabled", 1)),
        "usage": usage, "usage_label": label,
    }


def _voice_rows(conn: sqlite3.Connection, include_disabled: bool = True) -> list[dict]:
    rows_ = rows(conn, "SELECT * FROM voice_profile WHERE status != 'archived' ORDER BY name, id")
    result = []
    for row in rows_:
        item = dict(row)
        usage, label = voice_usage(item)
        item["usage"] = usage
        item["usage_label"] = label
        item["enabled"] = _bool(item.get("enabled", 1))
        item["authorized"] = _bool(item.get("authorized", 1))
        item["sample_attached"] = bool(item.get("sample_file"))
        item.pop("sample_file", None)
        result.append(item)
    return result


# ---------------- 景区可用范围 ----------------

def _material_count(conn: sqlite3.Connection, area_id: str) -> int:
    return int(conn.execute(
        "SELECT COUNT(*) FROM area_material WHERE area_id=?", (area_id,)).fetchone()[0])


def _add_material(conn: sqlite3.Connection, area_id: str, kind: str,
                  material_id: str, sort_order: int = 0) -> None:
    if not material_id:
        return
    conn.execute(
        """INSERT INTO area_material (area_id, kind, material_id, enabled, sort_order)
           VALUES (?, ?, ?, 1, ?)
           ON CONFLICT(area_id, kind, material_id) DO NOTHING""",
        (area_id, kind, material_id, sort_order))


def ensure_area_materials(conn: sqlite3.Connection, area_id: str) -> None:
    """新景区（尚无任何 area_material）自动勾选当前已启用目录；已有配置不覆盖。"""
    _area_row(conn, area_id)
    if _material_count(conn, area_id) > 0:
        return
    for index, item in enumerate(avatar_catalog(conn), start=1):
        _add_material(conn, area_id, "avatar", item["id"], index)
    for index, item in enumerate(persona_list(conn, include_prompt=False), start=1):
        _add_material(conn, area_id, "persona", item["id"], index)
    voices = rows(conn, """SELECT id FROM voice_profile
                           WHERE status='ready' AND enabled=1 ORDER BY name, id""")
    for index, item in enumerate(voices, start=1):
        _add_material(conn, area_id, "voice", item["id"], index)


def migrate_persona_availability(conn: sqlite3.Connection) -> int:
    """一次性把第二阶段新增预置性格勾选给已有景区；之后管理端的增删不再被启动种子覆盖。"""
    found = conn.execute(
        "SELECT value FROM system_setting WHERE key=?", (_PERSONA_MIGRATION_KEY,)).fetchone()
    if found:
        return 0
    added = 0
    personas = persona_list(conn, include_prompt=False)
    area_ids = [item["id"] for item in rows(conn, "SELECT id FROM scenic_area ORDER BY id")]
    for area_id in area_ids:
        existing = {item["material_id"] for item in rows(
            conn, "SELECT material_id FROM area_material WHERE area_id=? AND kind='persona'",
            (area_id,))}
        for index, item in enumerate(personas, start=1):
            if item["id"] in existing:
                continue
            _add_material(conn, area_id, "persona", item["id"], index)
            added += 1
    conn.execute(
        """INSERT INTO system_setting (key, value, updated_by, updated_at)
           VALUES (?, 'done', 'migration', datetime('now','localtime'))
           ON CONFLICT(key) DO UPDATE SET value=excluded.value,
             updated_by=excluded.updated_by, updated_at=excluded.updated_at""",
        (_PERSONA_MIGRATION_KEY,))
    return added


def available_avatars(conn: sqlite3.Connection, area_id: str) -> list[dict]:
    found = rows(conn, """
        SELECT c.* FROM avatar_catalog c
        JOIN area_material m ON m.area_id=? AND m.kind='avatar'
                            AND m.material_id=c.id AND m.enabled=1
        WHERE c.enabled=1
        ORDER BY c.sort_order, m.sort_order, c.id
    """, (area_id,))
    for item in found:
        item["enabled"] = True
        item["model_url"] = public_url(item.get("model_url"))
        item["preview_url"] = public_url(item.get("preview_url"))
    return found


def available_personas(conn: sqlite3.Connection, area_id: str) -> list[dict]:
    found = rows(conn, """
        SELECT p.* FROM persona p
        JOIN area_material m ON m.area_id=? AND m.kind='persona'
                            AND m.material_id=p.id AND m.enabled=1
        WHERE p.enabled=1
        ORDER BY p.sort_order, m.sort_order, p.id
    """, (area_id,))
    for item in found:
        item["enabled"] = True
        item["is_preset"] = _bool(item.get("is_preset"))
    return found


def available_voice_rows(conn: sqlite3.Connection, area_id: str) -> list[dict]:
    return rows(conn, """
        SELECT v.* FROM voice_profile v
        JOIN area_material m ON m.area_id=? AND m.kind='voice'
                            AND m.material_id=v.id AND m.enabled=1
        WHERE v.enabled=1 AND v.status='ready'
        ORDER BY v.name, v.id
    """, (area_id,))


def available_voices(conn: sqlite3.Connection, area_id: str) -> list[dict]:
    return [voice_public(item) for item in available_voice_rows(conn, area_id)]


def get_default(conn: sqlite3.Connection, area_id: str) -> dict | None:
    found = conn.execute(
        "SELECT * FROM area_default_guide WHERE area_id=?", (area_id,)).fetchone()
    return dict(found) if found else None


def validate_combo(conn: sqlite3.Connection, area_id: str, avatar_id: str,
                   voice_id: str, persona_id: str) -> list[str]:
    """返回可直接展示的中文校验错误；空列表表示组合合法。"""
    errors: list[str] = []
    avatar_ids = {item["id"] for item in available_avatars(conn, area_id)}
    persona_ids = {item["id"] for item in available_personas(conn, area_id)}
    voice_ids = {item["id"] for item in available_voice_rows(conn, area_id)}
    if not avatar_id or avatar_id not in avatar_ids:
        errors.append("所选形象不在本景区可用范围、已停用或不存在")
    if not persona_id or persona_id not in persona_ids:
        errors.append("所选性格不在本景区可用范围、已停用或不存在")
    if voice_id:
        if voice_id not in voice_ids:
            errors.append("所选声线不在本景区可用范围、未就绪或已停用")
    elif voice_ids:
        errors.append("本景区有可用声线，请选择一条声线")
    return errors


def _default_fallback(conn: sqlite3.Connection, area_id: str,
                      avatars: list[dict], personas: list[dict],
                      voices: list[dict]) -> dict:
    """为缺失/失效的默认组合挑一个合法兜底，必要时给景区补上可用范围。"""
    if not avatars:
        first = conn.execute(
            "SELECT id FROM avatar_catalog WHERE enabled=1 ORDER BY sort_order, id LIMIT 1"
        ).fetchone()
        if first:
            _add_material(conn, area_id, "avatar", first["id"], 1)
            avatars = available_avatars(conn, area_id)
    if not personas:
        first = conn.execute(
            "SELECT id FROM persona WHERE enabled=1 ORDER BY sort_order, id LIMIT 1"
        ).fetchone()
        if first:
            _add_material(conn, area_id, "persona", first["id"], 1)
            personas = available_personas(conn, area_id)
    if not voices:
        first = conn.execute(
            "SELECT id FROM voice_profile WHERE status='ready' AND enabled=1 "
            "ORDER BY name, id LIMIT 1"
        ).fetchone()
        if first:
            _add_material(conn, area_id, "voice", first["id"], 1)
            voices = available_voice_rows(conn, area_id)
    return {
        "avatar_id": avatars[0]["id"] if avatars else "",
        "voice_id": voices[0]["id"] if voices else "",
        "persona_id": personas[0]["id"] if personas else "",
    }


def ensure_default_guide(conn: sqlite3.Connection, area_id: str) -> dict:
    """读取合法默认组合；没有就建一个，缺失项用可用素材兜底。"""
    _area_row(conn, area_id)
    ensure_area_materials(conn, area_id)
    current = get_default(conn, area_id)
    avatars = available_avatars(conn, area_id)
    personas = available_personas(conn, area_id)
    voices = available_voice_rows(conn, area_id)
    avatar_ids = {item["id"] for item in avatars}
    persona_ids = {item["id"] for item in personas}
    voice_ids = {item["id"] for item in voices}
    fallback = _default_fallback(conn, area_id, avatars, personas, voices)
    if not avatars:
        avatars = available_avatars(conn, area_id)
        avatar_ids = {item["id"] for item in avatars}
    if not personas:
        personas = available_personas(conn, area_id)
        persona_ids = {item["id"] for item in personas}
    if not voices:
        voices = available_voice_rows(conn, area_id)
        voice_ids = {item["id"] for item in voices}
    wanted = {
        "avatar_id": current["avatar_id"] if current and current.get("avatar_id") in avatar_ids
        else fallback["avatar_id"],
        "voice_id": current["voice_id"] if current and str(current.get("voice_id") or "") in voice_ids
        else fallback["voice_id"],
        "persona_id": current["persona_id"] if current and current.get("persona_id") in persona_ids
        else fallback["persona_id"],
    }
    if not voices:
        wanted["voice_id"] = ""
    if (not current or any(str(current.get(key) or "") != str(value)
                           for key, value in wanted.items())):
        conn.execute(
            """INSERT INTO area_default_guide (area_id, avatar_id, voice_id, persona_id, updated_at)
               VALUES (?, ?, ?, ?, datetime('now','localtime'))
               ON CONFLICT(area_id) DO UPDATE SET
                 avatar_id=excluded.avatar_id, voice_id=excluded.voice_id,
                 persona_id=excluded.persona_id, updated_at=excluded.updated_at""",
            (area_id, wanted["avatar_id"], wanted["voice_id"], wanted["persona_id"]))
    return {"area_id": area_id, **wanted}


def reconcile_defaults(conn: sqlite3.Connection, area_id: str | None = None) -> int:
    """目录/可用范围变化后，把所有（或指定）景区的默认组合修复为合法值。"""
    if area_id:
        area_ids = [area_id]
    else:
        area_ids = [item["id"] for item in rows(conn, "SELECT id FROM scenic_area ORDER BY id")]
    changed = 0
    for current in area_ids:
        before = get_default(conn, current)
        after = ensure_default_guide(conn, current)
        before_tuple = tuple(str((before or {}).get(key) or "")
                             for key in ("avatar_id", "voice_id", "persona_id"))
        after_tuple = tuple(str(after.get(key) or "")
                            for key in ("avatar_id", "voice_id", "persona_id"))
        if before_tuple != after_tuple:
            changed += 1
    return changed


# ---------------- 管理端：素材范围 ----------------

def area_materials_admin(conn: sqlite3.Connection, area_id: str) -> dict:
    _area_row(conn, area_id)
    ensure_area_materials(conn, area_id)
    default = ensure_default_guide(conn, area_id)
    chosen = {(row["kind"], row["material_id"]) for row in rows(
        conn, "SELECT kind, material_id FROM area_material WHERE area_id=? AND enabled=1",
        (area_id,))}
    avatars, voices, personas = [], [], []
    for item in avatar_catalog(conn, include_disabled=True):
        avatars.append({**item, "available": (item["id"] in {
            row["id"] for row in available_avatars(conn, area_id)}), "selected": ("avatar", item["id"]) in chosen})
    for item in _voice_rows(conn):
        voices.append({**item, "available": (
            item["status"] == "ready" and item["enabled"]
            and ("voice", item["id"]) in chosen),
            "selected": ("voice", item["id"]) in chosen})
    for item in persona_list(conn, include_disabled=True):
        personas.append({**item, "available": item["id"] in {
            row["id"] for row in available_personas(conn, area_id)},
            "selected": ("persona", item["id"]) in chosen})
    return {
        "area_id": area_id, "area": public_area(conn, area_id),
        "avatars": avatars, "voices": voices, "personas": personas,
        "default": {"avatar_id": default["avatar_id"], "voice_id": default["voice_id"],
                    "persona_id": default["persona_id"]},
    }


def save_area_materials(conn: sqlite3.Connection, area_id: str, data: dict) -> dict:
    """整体替换某景区可用素材与默认组合；先校验再写入，非法组合抛 ValueError。"""
    _area_row(conn, area_id)
    groups = {
        "avatar": list(dict.fromkeys(str(item) for item in (data.get("avatar_ids") or []) if item)),
        "voice": list(dict.fromkeys(str(item) for item in (data.get("voice_ids") or []) if item)),
        "persona": list(dict.fromkeys(str(item) for item in (data.get("persona_ids") or []) if item)),
    }
    catalog = {
        "avatar": {item["id"]: item for item in avatar_catalog(conn, include_disabled=True)},
        "voice": {item["id"]: item for item in _voice_rows(conn)},
        "persona": {item["id"]: item for item in persona_list(conn, include_disabled=True)},
    }
    label = {"avatar": "形象", "voice": "声线", "persona": "性格"}
    for kind, ids in groups.items():
        for material_id in ids:
            item = catalog[kind].get(material_id)
            if not item:
                raise ValueError(f"{label[kind]}「{material_id}」不存在")
            if kind == "voice" and (not item["enabled"] or item["status"] != "ready"):
                raise ValueError(f"声线「{item['name']}」未启用或尚未就绪，不能设为景区可用")
            if kind != "voice" and not item["enabled"]:
                raise ValueError(f"{label[kind]}「{item['name']}」已停用，不能设为景区可用")
    for kind, ids in groups.items():
        conn.execute("DELETE FROM area_material WHERE area_id=? AND kind=?", (area_id, kind))
        for index, material_id in enumerate(ids, start=1):
            conn.execute(
                """INSERT INTO area_material
                   (area_id, kind, material_id, enabled, sort_order) VALUES (?, ?, ?, 1, ?)""",
                (area_id, kind, material_id, index))
    default = data.get("default") or {}
    avatar_id = str(default.get("avatar_id") or "")
    voice_id = str(default.get("voice_id") or "")
    persona_id = str(default.get("persona_id") or "")
    errors = validate_combo(conn, area_id, avatar_id, voice_id, persona_id)
    if errors:
        raise ValueError("；".join(errors))
    conn.execute("DELETE FROM area_default_guide WHERE area_id=?", (area_id,))
    conn.execute(
        """INSERT INTO area_default_guide (area_id, avatar_id, voice_id, persona_id, updated_at)
           VALUES (?, ?, ?, ?, datetime('now','localtime'))""",
        (area_id, avatar_id, voice_id, persona_id))
    return area_materials_admin(conn, area_id)


# ---------------- 游客：配置 ----------------

def _default_ids(conn: sqlite3.Connection, area_id: str) -> dict:
    default = ensure_default_guide(conn, area_id)
    return {"avatar_id": default["avatar_id"], "voice_id": default["voice_id"],
            "persona_id": default["persona_id"]}


def _normalize_candidate(conn: sqlite3.Connection, area_id: str, candidate: dict,
                         default: dict) -> dict:
    avatar_ids = {item["id"] for item in available_avatars(conn, area_id)}
    persona_ids = {item["id"] for item in available_personas(conn, area_id)}
    voice_ids = {item["id"] for item in available_voice_rows(conn, area_id)}
    avatar_id = str(candidate.get("avatar_id") or "")
    voice_id = str(candidate.get("voice_id") or "")
    persona_id = str(candidate.get("persona_id") or "")
    return {
        "avatar_id": avatar_id if avatar_id in avatar_ids else default["avatar_id"],
        "voice_id": voice_id if (voice_id in voice_ids or (not voice_id and not voice_ids))
        else default["voice_id"],
        "persona_id": persona_id if persona_id in persona_ids else default["persona_id"],
    }


def guest_config_row(conn: sqlite3.Connection, guest_id: int, area_id: str) -> dict | None:
    found = conn.execute(
        "SELECT * FROM guest_guide_config WHERE guest_user_id=? AND area_id=?",
        (int(guest_id), area_id)).fetchone()
    return dict(found) if found else None


def expand_config(conn: sqlite3.Connection, area_id: str, combo: dict,
                  *, source: str = "default", saved: bool = False) -> dict:
    avatar = conn.execute(
        "SELECT * FROM avatar_catalog WHERE id=?", (combo.get("avatar_id"),)).fetchone()
    persona = persona_row(conn, str(combo.get("persona_id") or ""))
    voice_row = None
    if combo.get("voice_id"):
        voice_row = conn.execute(
            "SELECT * FROM voice_profile WHERE id=?", (combo.get("voice_id"),)).fetchone()
    avatar_data = None
    if avatar:
        avatar_data = dict(avatar)
        avatar_data["enabled"] = _bool(avatar_data.get("enabled"))
        avatar_data["model_url"] = public_url(avatar_data.get("model_url"))
        avatar_data["preview_url"] = public_url(avatar_data.get("preview_url"))
    persona_data = None
    if persona:
        persona_data = {key: value for key, value in persona.items()
                        if key != "system_prompt"}
    return {
        "area_id": area_id,
        "avatar_id": combo.get("avatar_id") or "",
        "voice_id": combo.get("voice_id") or "",
        "persona_id": combo.get("persona_id") or "",
        "source": source, "saved": saved,
        "avatar": avatar_data, "voice": voice_public(dict(voice_row)) if voice_row else None,
        "persona": persona_data,
    }


def public_options(conn: sqlite3.Connection, area_id: str) -> dict:
    _area_row(conn, area_id)
    default = ensure_default_guide(conn, area_id)
    return {
        "area": public_area(conn, area_id),
        "default": expand_config(conn, area_id, default, source="default"),
        "avatars": [{key: value for key, value in item.items()}
                    for item in available_avatars(conn, area_id)],
        "voices": available_voices(conn, area_id),
        "personas": [{key: value for key, value in item.items() if key != "system_prompt"}
                     for item in available_personas(conn, area_id)],
    }


def effective_guide(conn: sqlite3.Connection, area_id: str, guest_id: int | None = None,
                    requested: dict | None = None) -> dict:
    """解析游客当前生效组合：账号已保存 > 请求携带（已校验） > 景区默认。"""
    _area_row(conn, area_id)
    default = _default_ids(conn, area_id)
    if guest_id:
        saved = guest_config_row(conn, guest_id, area_id)
        if saved:
            normalized = _normalize_candidate(conn, area_id, saved, default)
            if any(str(saved.get(key) or "") != value for key, value in normalized.items()):
                conn.execute(
                    """UPDATE guest_guide_config
                       SET avatar_id=?, voice_id=?, persona_id=?,
                           updated_at=datetime('now','localtime')
                       WHERE guest_user_id=? AND area_id=?""",
                    (normalized["avatar_id"], normalized["voice_id"], normalized["persona_id"],
                     int(guest_id), area_id))
            return expand_config(conn, area_id, normalized, source="account", saved=True)
    if requested:
        candidate = {
            "avatar_id": requested.get("avatar_id") or default["avatar_id"],
            "voice_id": (requested.get("voice_id")
                         if requested.get("voice_id") is not None else default["voice_id"]),
            "persona_id": requested.get("persona_id") or default["persona_id"],
        }
        errors = validate_combo(conn, area_id, candidate["avatar_id"], candidate["voice_id"],
                                candidate["persona_id"])
        if errors:
            raise ValueError("；".join(errors))
        return expand_config(conn, area_id, candidate, source="request", saved=False)
    return expand_config(conn, area_id, default, source="default", saved=False)


def save_guest_config(conn: sqlite3.Connection, guest_id: int, area_id: str,
                      avatar_id: str, voice_id: str, persona_id: str) -> dict:
    _area_row(conn, area_id)
    errors = validate_combo(conn, area_id, avatar_id, voice_id, persona_id)
    if errors:
        raise ValueError("；".join(errors))
    conn.execute(
        """INSERT INTO guest_guide_config
           (guest_user_id, area_id, avatar_id, voice_id, persona_id, updated_at)
           VALUES (?, ?, ?, ?, ?, datetime('now','localtime'))
           ON CONFLICT(guest_user_id, area_id) DO UPDATE SET
             avatar_id=excluded.avatar_id, voice_id=excluded.voice_id,
             persona_id=excluded.persona_id, updated_at=excluded.updated_at""",
        (int(guest_id), area_id, avatar_id, voice_id, persona_id))
    return effective_guide(conn, area_id, guest_id=guest_id)


# ---------------- 性格提示词 ----------------

def compose_persona_prompt(conn: sqlite3.Connection, persona: dict | None,
                           mode: str = "chat") -> str | None:
    """把所选性格的服务端提示词与全局讲解/安全规则叠加。未选性格时返回 None。"""
    if not persona:
        return None
    prompt = str(persona.get("system_prompt") or "").strip()
    if persona.get("id") == GUIDE_PERSONA_ID:
        return prompt or None
    from app.services import skills
    base = skills.persona_text(mode, conn)
    if not base:
        return prompt or None
    return (
        (prompt + "\n\n" if prompt else "")
        + "【全局讲解与安全规则（必须遵守，优先级高于上面的性格设定）】\n" + base
    )


def chat_persona(conn: sqlite3.Connection, area_id: str, guest_id: int | None = None,
                 persona_id: str | None = None, avatar_id: str | None = None,
                 voice_id: str | None = None) -> tuple[dict, dict]:
    """返回 (生效导游配置, 所选性格行或 None)；请求携带的非法搭配抛 ValueError。"""
    requested: dict | None = None
    fields = {"persona_id": persona_id, "avatar_id": avatar_id, "voice_id": voice_id}
    if any(value not in (None, "") for value in fields.values()):
        requested = {key: value for key, value in fields.items() if value not in (None, "")}
    config = effective_guide(conn, area_id, guest_id=guest_id, requested=requested)
    persona = persona_row(conn, str(config.get("persona_id") or ""))
    return config, persona

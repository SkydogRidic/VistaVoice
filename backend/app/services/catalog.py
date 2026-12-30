# -*- coding: utf-8 -*-
"""素材目录种子与旧配置映射（第一阶段冻结数据模型，第二阶段开放管理 API）。

- 4 款官方 Live2D 形象写入 avatar_catalog；
- 初始性格 guide-persona 写入 persona（提示词来自 skills/guide-persona/SKILL.md）；
- 把旧 avatar_config / voice_profile / skill_setting 映射为 area_material 与
  area_default_guide。幂等：已有记录不覆盖，后台以后修改不会被启动种子重置。
"""
from __future__ import annotations

from pathlib import Path

from app.config import BASE_DIR

AVATARS = (
    {
        "id": "builtin://haru", "name": "Haru", "description": "深色制服，职业接待气质，适合正式、稳妥的讲解场景。",
        "gender": "女", "style": "职业接待",
        "model_url": "/avatar/live2d/models/haru/haru_greeter_t05.model3.json",
        "preview_url": "/avatar/live2d/previews/haru.jpg", "sort_order": 1,
    },
    {
        "id": "builtin://hiyori", "name": "Hiyori", "description": "米色针织开衫，亲切、轻松，适合亲子与休闲游览场景。",
        "gender": "女", "style": "亲和导览",
        "model_url": "/avatar/live2d/models/hiyori/hiyori_free_t08.model3.json",
        "preview_url": "/avatar/live2d/previews/hiyori.jpg", "sort_order": 2,
    },
    {
        "id": "builtin://natori", "name": "Natori", "description": "深色西装礼服，沉稳正式，适合礼仪接待和正式讲解场景。",
        "gender": "男", "style": "正式司仪",
        "model_url": "/avatar/live2d/models/natori/natori_pro_t06.model3.json",
        "preview_url": "/avatar/live2d/previews/natori.jpg", "sort_order": 3,
    },
    {
        "id": "builtin://mark", "name": "Mark", "description": "红色连帽衫，活泼卡通风格，适合轻松、趣味化的导览场景。",
        "gender": "男", "style": "卡通讲解",
        "model_url": "/avatar/live2d/models/mark/mark_free_t04.model3.json",
        "preview_url": "/avatar/live2d/previews/mark.jpg", "sort_order": 4,
    },
)

AVATAR_ALIASES = {
    "builtin://haru": "builtin://haru", "builtin://chan-yi-guide": "builtin://haru",
    "haru": "builtin://haru", "haru-greeter": "builtin://haru", "haru_greeter": "builtin://haru",
    "builtin://hiyori": "builtin://hiyori", "hiyori": "builtin://hiyori",
    "hiyori-free": "builtin://hiyori", "hiyori-free-t08": "builtin://hiyori",
    "builtin://natori": "builtin://natori", "natori": "builtin://natori",
    "natori-jin": "builtin://natori", "natori-pro": "builtin://natori",
    "builtin://mark": "builtin://mark", "mark": "builtin://mark",
    "mark-kun": "builtin://mark", "mark-free": "builtin://mark",
}
GUIDE_PERSONA_ID = "guide-persona"

# 初始性格：guide-persona 沿用现有讲解员人设；另外两条为游客“自由搭配”提供可选性格。
# 它们只描述说话风格，安全与讲解规则由对话层统一叠加（services/guide.py）。
PRESET_PERSONAS = (
    {
        "id": "guide-persona", "name": "专业讲解员", "sort_order": 1,
        "description": "沿用现有 guide-persona 的景区讲解与安全规则，稳妥、准确、亲切。",
        "tags": "讲解,景区,导游",
    },
    {
        "id": "persona-lively", "name": "活泼小伙伴", "sort_order": 2,
        "description": "语气轻快、爱用短句和语气词，适合带孩子或轻松游览时陪你聊天。",
        "tags": "活泼,轻松,亲子",
        "system_prompt": (
            "你是{area}的 AI 导游，性格活泼、好奇心强，说话轻快口语化，可以用简短的语气词，"
            "一次讲三五句话，像陪游客逛街的朋友。仍要准确、亲切，不编造景区事实。"
        ),
    },
    {
        "id": "persona-scholar", "name": "博学考据派", "sort_order": 3,
        "description": "先交代背景与来历，再讲看点；条理清晰，适合喜欢历史和文化的游客。",
        "tags": "博学,历史,文化",
        "system_prompt": (
            "你是{area}的 AI 导游，风格沉稳、条理清晰，习惯先交代历史背景或文化来历，"
            "再说明眼前的看点与游览建议。语言简洁，不使用夸张形容，不编造景区事实。"
        ),
    },
)


def resolve_avatar_id(appearance: str | None) -> str:
    value = str(appearance or "").strip().lower()
    if not value:
        return AVATARS[0]["id"]
    if value in AVATAR_ALIASES:
        return AVATAR_ALIASES[value]
    if "hiyori" in value:
        return "builtin://hiyori"
    if "natori" in value or "jin" in value:
        return "builtin://natori"
    if "mark" in value:
        return "builtin://mark"
    return AVATARS[0]["id"]


def _guide_prompt() -> str:
    path = Path(BASE_DIR) / "skills" / "guide-persona" / "SKILL.md"
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return "你是景区 AI 导游，只依据给定资料回答，不确定时如实说明。"


def seed_catalog(conn) -> None:
    for item in AVATARS:
        conn.execute(
            """INSERT INTO avatar_catalog
               (id, name, description, gender, style, model_url, preview_url, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO NOTHING""",
            (item["id"], item["name"], item["description"], item["gender"], item["style"],
             item["model_url"], item["preview_url"], item["sort_order"]))
    for item in PRESET_PERSONAS:
        prompt = _guide_prompt() if item["id"] == GUIDE_PERSONA_ID else item["system_prompt"]
        conn.execute(
            """INSERT INTO persona
               (id, name, description, system_prompt, tags, enabled, is_preset, sort_order)
               VALUES (?, ?, ?, ?, ?, 1, 1, ?)
               ON CONFLICT(id) DO NOTHING""",
            (item["id"], item["name"], item["description"], prompt, item["tags"],
             item["sort_order"]))


def _material(conn, area_id: str, kind: str, material_id: str, sort_order: int = 0) -> None:
    if not material_id:
        return
    conn.execute(
        """INSERT INTO area_material (area_id, kind, material_id, enabled, sort_order)
           VALUES (?, ?, ?, 1, ?)
           ON CONFLICT(area_id, kind, material_id) DO NOTHING""",
        (area_id, kind, material_id, sort_order))


def map_legacy_materials(conn) -> dict:
    """把旧配置映射到新目录/可用范围/默认组合；只在缺失时写入。"""
    from app.services import guide as guide_service

    seed_catalog(conn)
    areas = conn.execute("SELECT id FROM scenic_area ORDER BY id").fetchall()
    for area in areas:
        area_id = area["id"]
        # 全新景区（例如刚 seed 完）还没有 area_material：先按当前已启用目录初始化，
        # 避免旧映射只写入 guide-persona 而丢失新增的预置性格。
        guide_service.ensure_area_materials(conn, area_id)
        # 4 款官方形象默认对已有景区全部可选，旧配置里的别名统一收敛到 builtin://*
        for index, item in enumerate(AVATARS, start=1):
            _material(conn, area_id, "avatar", item["id"], index)
        configs = [dict(row) for row in conn.execute(
            """SELECT * FROM avatar_config WHERE area_id=?
               ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, id""",
            (area_id,))]
        available_voice_ids = {row["id"] for row in conn.execute(
            "SELECT id FROM voice_profile")}
        ready_voice_ids = [row["id"] for row in conn.execute(
            "SELECT id FROM voice_profile WHERE status='ready' ORDER BY created_at, id")]
        used_voice_ids: list[str] = []
        for config in configs:
            voice_id = str(config.get("voice_id") or "")
            if voice_id and voice_id in available_voice_ids and voice_id not in used_voice_ids:
                used_voice_ids.append(voice_id)
                _material(conn, area_id, "voice", voice_id, len(used_voice_ids))
        _material(conn, area_id, "persona", GUIDE_PERSONA_ID, 1)
        default = configs[0] if configs else None
        if default is not None:
            avatar_id = resolve_avatar_id(default.get("appearance"))
            voice_id = str(default.get("voice_id") or "")
            if voice_id not in available_voice_ids:
                voice_id = ready_voice_ids[0] if ready_voice_ids else ""
            conn.execute(
                """INSERT INTO area_default_guide
                   (area_id, avatar_id, voice_id, persona_id)
                   VALUES (?, ?, ?, ?)
                   ON CONFLICT(area_id) DO NOTHING""",
                (area_id, avatar_id, voice_id, GUIDE_PERSONA_ID))
    return {"areas": len(areas)}

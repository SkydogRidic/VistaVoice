# -*- coding: utf-8 -*-
"""初始 PostgreSQL schema（对应 SQLite schema.sql + 第一阶段新增表/列）。"""
from __future__ import annotations

from pathlib import Path

from alembic import op

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None

_SCHEMA = Path(__file__).resolve().parent.parent / "schema_pg.sql"


def _statements() -> list[str]:
    from app.pg_compat import _split_statements
    return _split_statements(_SCHEMA.read_text(encoding="utf-8"))


def upgrade() -> None:
    bind = op.get_bind()
    for statement in _statements():
        bind.exec_driver_sql(statement)


def downgrade() -> None:
    # 仅用于开发/回滚环境；会删除本迁移创建的全部表，生产请使用 pg_dump 备份恢复。
    bind = op.get_bind()
    tables = (
        "area_default_guide", "area_material", "persona", "avatar_catalog",
        "system_setting", "trial_usage", "guest_refresh_token", "guest_user",
        "skill_setting", "voice_profile", "api_key_usage", "scene_switch_log",
        "scene_setting", "report_snapshot", "clone_task", "visitor_pref",
        "proactive_log", "emotion_log", "route_plan", "avatar_config", "audit_log",
        "admin_user", "api_key", "feedback", "qa_log_chunk", "qa_log", "visit_record",
        "tourist", "knowledge_chunk", "knowledge_doc", "performance", "attraction",
        "scenic_area",
    )
    for table in tables:
        bind.exec_driver_sql(f"DROP TABLE IF EXISTS {table} CASCADE")

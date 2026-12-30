# -*- coding: utf-8 -*-
"""第二阶段：景区背景/主题、声线启停、游客导游配置与聊天归属。"""
from __future__ import annotations

from alembic import op

revision = "0002_phase2_guide"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    statements = (
        "ALTER TABLE scenic_area ADD COLUMN IF NOT EXISTS background_url TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE scenic_area ADD COLUMN IF NOT EXISTS theme_color TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE voice_profile ADD COLUMN IF NOT EXISTS enabled INTEGER NOT NULL DEFAULT 1",
        "ALTER TABLE qa_log ADD COLUMN IF NOT EXISTS guest_user_id INTEGER",
        "ALTER TABLE qa_log ADD COLUMN IF NOT EXISTS avatar_id TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE qa_log ADD COLUMN IF NOT EXISTS voice_id TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE qa_log ADD COLUMN IF NOT EXISTS persona_id TEXT NOT NULL DEFAULT ''",
        """CREATE TABLE IF NOT EXISTS guest_guide_config (
            guest_user_id INTEGER NOT NULL REFERENCES guest_user(id) ON DELETE CASCADE,
            area_id       TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE,
            avatar_id     TEXT NOT NULL,
            voice_id      TEXT NOT NULL DEFAULT '',
            persona_id    TEXT NOT NULL,
            created_at    TEXT NOT NULL DEFAULT (to_char(now(), 'YYYY-MM-DD HH24:MI:SS')),
            updated_at    TEXT NOT NULL DEFAULT (to_char(now(), 'YYYY-MM-DD HH24:MI:SS')),
            PRIMARY KEY (guest_user_id, area_id)
        )""",
        "CREATE INDEX IF NOT EXISTS idx_guest_guide_area ON guest_guide_config(area_id)",
        "CREATE INDEX IF NOT EXISTS idx_qa_guest_area "
        "ON qa_log(guest_user_id, area_id, session_id)",
    )
    for statement in statements:
        bind.exec_driver_sql(statement)


def downgrade() -> None:
    bind = op.get_bind()
    statements = (
        "DROP INDEX IF EXISTS idx_qa_guest_area",
        "DROP INDEX IF EXISTS idx_guest_guide_area",
        "DROP TABLE IF EXISTS guest_guide_config",
        "ALTER TABLE qa_log DROP COLUMN IF EXISTS persona_id",
        "ALTER TABLE qa_log DROP COLUMN IF EXISTS voice_id",
        "ALTER TABLE qa_log DROP COLUMN IF EXISTS avatar_id",
        "ALTER TABLE qa_log DROP COLUMN IF EXISTS guest_user_id",
        "ALTER TABLE voice_profile DROP COLUMN IF EXISTS enabled",
        "ALTER TABLE scenic_area DROP COLUMN IF EXISTS theme_color",
        "ALTER TABLE scenic_area DROP COLUMN IF EXISTS background_url",
    )
    for statement in statements:
        bind.exec_driver_sql(statement)

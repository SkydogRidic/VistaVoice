# -*- coding: utf-8 -*-
"""第三阶段：路线/定位关联账号与设备、资料自动导入任务与草稿。"""
from __future__ import annotations

from alembic import op

revision = "0003_phase3_voice_import"
down_revision = "0002_phase2_guide"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    statements = (
        "ALTER TABLE route_plan ADD COLUMN IF NOT EXISTS guest_user_id INTEGER",
        "ALTER TABLE route_plan ADD COLUMN IF NOT EXISTS device_id TEXT NOT NULL DEFAULT ''",
        """CREATE TABLE IF NOT EXISTS locate_log (
            id             SERIAL PRIMARY KEY,
            area_id        TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE,
            guest_user_id  INTEGER,
            device_id      TEXT NOT NULL DEFAULT '',
            mode           TEXT NOT NULL DEFAULT 'auto',
            attraction_id  TEXT,
            route_id       TEXT,
            code           TEXT NOT NULL DEFAULT '',
            confidence     DOUBLE PRECISION NOT NULL DEFAULT 0,
            message        TEXT NOT NULL DEFAULT '',
            created_at     TEXT NOT NULL DEFAULT (to_char(now(), 'YYYY-MM-DD HH24:MI:SS'))
        )""",
        "CREATE INDEX IF NOT EXISTS idx_locate_guest  ON locate_log(guest_user_id, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_locate_device ON locate_log(device_id, created_at)",
        """CREATE TABLE IF NOT EXISTS import_task (
            id                SERIAL PRIMARY KEY,
            area_id           TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE,
            filename          TEXT NOT NULL,
            file_ext          TEXT NOT NULL DEFAULT '',
            file_size         INTEGER NOT NULL DEFAULT 0,
            file_sha256       TEXT NOT NULL DEFAULT '',
            source_path       TEXT NOT NULL DEFAULT '',
            doc_kind          TEXT NOT NULL DEFAULT '',
            status            TEXT NOT NULL DEFAULT 'queued',
            progress          INTEGER NOT NULL DEFAULT 0,
            error             TEXT NOT NULL DEFAULT '',
            parsed_chars      INTEGER NOT NULL DEFAULT 0,
            parsed_blocks     INTEGER NOT NULL DEFAULT 0,
            draft_count       INTEGER NOT NULL DEFAULT 0,
            published_count   INTEGER NOT NULL DEFAULT 0,
            knowledge_doc_id  INTEGER,
            meta_json         TEXT NOT NULL DEFAULT '{}',
            created_by        TEXT NOT NULL DEFAULT '',
            published_by      TEXT NOT NULL DEFAULT '',
            published_at      TEXT,
            created_at        TEXT NOT NULL DEFAULT (to_char(now(), 'YYYY-MM-DD HH24:MI:SS')),
            updated_at        TEXT NOT NULL DEFAULT (to_char(now(), 'YYYY-MM-DD HH24:MI:SS'))
        )""",
        "CREATE INDEX IF NOT EXISTS idx_import_task_area   ON import_task(area_id, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_import_task_status ON import_task(status)",
        """CREATE TABLE IF NOT EXISTS import_draft (
            id              SERIAL PRIMARY KEY,
            task_id         INTEGER NOT NULL REFERENCES import_task(id) ON DELETE CASCADE,
            area_id         TEXT NOT NULL REFERENCES scenic_area(id) ON DELETE CASCADE,
            kind            TEXT NOT NULL,
            title           TEXT NOT NULL DEFAULT '',
            content         TEXT NOT NULL DEFAULT '',
            fields_json     TEXT NOT NULL DEFAULT '{}',
            issues_json     TEXT NOT NULL DEFAULT '[]',
            fingerprint     TEXT NOT NULL DEFAULT '',
            status          TEXT NOT NULL DEFAULT 'pending',
            seq             INTEGER NOT NULL DEFAULT 0,
            published_ref   TEXT NOT NULL DEFAULT '',
            published_at    TEXT,
            published_by    TEXT NOT NULL DEFAULT '',
            created_at      TEXT NOT NULL DEFAULT (to_char(now(), 'YYYY-MM-DD HH24:MI:SS')),
            updated_at      TEXT NOT NULL DEFAULT (to_char(now(), 'YYYY-MM-DD HH24:MI:SS'))
        )""",
        "CREATE INDEX IF NOT EXISTS idx_import_draft_task ON import_draft(task_id, kind, seq)",
    )
    for statement in statements:
        bind.exec_driver_sql(statement)


def downgrade() -> None:
    bind = op.get_bind()
    statements = (
        "DROP INDEX IF EXISTS idx_import_draft_task",
        "DROP TABLE IF EXISTS import_draft",
        "DROP INDEX IF EXISTS idx_import_task_status",
        "DROP INDEX IF EXISTS idx_import_task_area",
        "DROP TABLE IF EXISTS import_task",
        "DROP INDEX IF EXISTS idx_locate_device",
        "DROP INDEX IF EXISTS idx_locate_guest",
        "DROP TABLE IF EXISTS locate_log",
        "ALTER TABLE route_plan DROP COLUMN IF EXISTS device_id",
        "ALTER TABLE route_plan DROP COLUMN IF EXISTS guest_user_id",
    )
    for statement in statements:
        bind.exec_driver_sql(statement)

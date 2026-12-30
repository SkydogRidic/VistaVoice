# -*- coding: utf-8 -*-
"""可选 PostgreSQL 集成测试。

设置 VV_TEST_PG_URL 后运行（会清空该测试库的 public schema，切勿指向正式库）：
    $env:VV_TEST_PG_URL = "postgresql://vistavoice:vistavoice@127.0.0.1:5432/vistavoice_test"
    pytest -q tests/test_postgres_integration.py
"""
from __future__ import annotations

import os
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest

pytestmark = pytest.mark.skipif(
    not os.environ.get("VV_TEST_PG_URL"), reason="未设置 VV_TEST_PG_URL")


def _connect():
    from app.pg_compat import connect
    return connect(os.environ["VV_TEST_PG_URL"])


def test_pg_schema_and_savepoint_error_recovery():
    conn = _connect()
    try:
        # 新增表和素材目录种子由 Alembic + init_db 准备
        assert conn.execute("SELECT COUNT(*) FROM avatar_catalog").fetchone()[0] == 4
        assert conn.execute(
            "SELECT COUNT(*) FROM persona WHERE id='guide-persona'").fetchone()[0] == 1
        username = "pg_" + uuid.uuid4().hex[:10]
        from app.services import guests
        user = guests.register(conn, username=username, password="pgpass12345")
        conn.commit()
        with pytest.raises(guests.GuestError) as exc:
            guests.register(conn, username=username, password="pgpass12345")
        assert exc.value.status == 409
        # 唯一约束报错后同一条连接还能继续工作（SAVEPOINT 回滚）
        found = conn.execute(
            "SELECT COUNT(*) FROM guest_user WHERE username_norm=?", (username.casefold(),)
        ).fetchone()[0]
        assert int(found) == 1
        cur = conn.execute("INSERT INTO qa_log (question) VALUES (?)", ("PG 兼容层测试",))
        assert isinstance(cur.lastrowid, int) and cur.lastrowid > 0
        conn.commit()
        conn.execute("DELETE FROM qa_log WHERE id=?", (cur.lastrowid,))
        conn.execute("DELETE FROM guest_user WHERE id=?", (user["id"],))
        conn.commit()
    finally:
        conn.close()


def test_pg_date_translation_and_trial_concurrency():
    conn = _connect()
    device = "pg-concurrent-" + uuid.uuid4().hex[:8]
    try:
        conn.execute("DELETE FROM system_setting WHERE key='trial.daily_limit'")
        conn.commit()
        from app.services import trial
        trial.set_daily_limit(conn, 5, actor="pytest-pg")
        conn.commit()
        today = conn.execute(
            "SELECT COUNT(*) FROM system_setting "
            "WHERE key='trial.daily_limit' AND date(updated_at)=date('now','localtime')"
        ).fetchone()[0]
        assert int(today) == 1

        def worker(_: int) -> bool:
            local = _connect()
            try:
                result = trial.consume(local, device, "10.9.8.7")
                local.commit()
                return bool(result["allowed"])
            finally:
                local.close()

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(worker, range(16)))
        assert sum(1 for item in results if item) == 5
        used = conn.execute(
            "SELECT used FROM trial_usage WHERE device_id=? AND ip=?", (device, "10.9.8.7")
        ).fetchone()["used"]
        assert int(used) == 5
    finally:
        try:
            conn.execute("DELETE FROM trial_usage WHERE device_id=?", (device,))
            conn.execute("DELETE FROM system_setting WHERE key='trial.daily_limit'")
            conn.commit()
        finally:
            conn.close()

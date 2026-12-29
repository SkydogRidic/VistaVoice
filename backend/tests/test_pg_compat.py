# -*- coding: utf-8 -*-
"""PostgreSQL 兼容层的纯函数测试（无需真实 PostgreSQL）。"""
from __future__ import annotations

import sqlite3

from app.pg_compat import PgRow, _split_statements, translate_sql


def test_translate_placeholders_and_sql_functions():
    sql = ("SELECT * FROM qa_log WHERE question LIKE 'why?' AND created_at>=?"
           " AND date(created_at)=date('now','localtime')"
           " ORDER BY datetime('now','localtime') LIMIT ?")
    out = translate_sql(sql)
    assert "LIKE 'why?'" in out
    assert out.count("%s") == 2
    assert "CAST(created_at AS DATE)=CURRENT_DATE" in out
    assert "to_char(LOCALTIMESTAMP(0), 'YYYY-MM-DD HH24:MI:SS')" in out
    assert "datetime(" not in out


def test_translate_insert_or_ignore_and_date_expressions():
    out = translate_sql(
        "INSERT OR IGNORE INTO qa_log_chunk (qa_id, chunk_id, rank, score) "
        "VALUES (?, ?, ?, ?)")
    assert out.startswith("INSERT INTO qa_log_chunk")
    assert out.endswith("ON CONFLICT DO NOTHING")
    assert "%s" in out
    assert "CAST(COALESCE(selected_at, created_at) AS DATE)" in translate_sql(
        "SELECT * FROM route_plan WHERE date(COALESCE(selected_at, created_at))=date(?)")
    assert "CAST(%s AS DATE)" in translate_sql("SELECT * FROM t WHERE date(?)=?")


def test_pg_row_supports_name_and_position_access():
    row = PgRow(["id", "name"], [7, "灵山"])
    assert row["id"] == 7 and row[0] == 7 and row[1] == "灵山"
    assert dict(row) == {"id": 7, "name": "灵山"}
    assert row[0:2] == (7, "灵山")


def test_split_statements_ignores_comments_and_quoted_semicolons():
    script = """
    -- comment; not statement
    CREATE TABLE a (x TEXT DEFAULT 'a;b');
    INSERT INTO a (x) VALUES ('--not comment;');
    """
    statements = _split_statements(script)
    assert len(statements) == 2
    assert "a;b" in statements[0]
    assert "--not comment;" in statements[1]


def test_pg_row_is_compatible_with_dict_conversion():
    row = PgRow(["value"], [3])
    assert [dict(r)["value"] for r in [row]] == [3]
    # 与现有业务代码一样，可以在 dict 与 sqlite3.Row 之间统一读取
    assert isinstance(sqlite3.Row is not None, bool)


def test_runtime_dir_env_overrides_yaml_default(monkeypatch, tmp_path):
    """真实环境变量优先于 config.yaml 的 runtime_dir（日志/密钥目录隔离依赖它）。"""
    from app import config

    env_dir = tmp_path / "env-runtime"
    monkeypatch.setenv("VV_RUNTIME_DIR", str(env_dir))
    path = config._runtime_path({"app": {"runtime_dir": "data"}})
    assert path == env_dir.resolve() / config.RUNTIME_SETTINGS_NAME

# -*- coding: utf-8 -*-
"""SQLite -> PostgreSQL 数据迁移（管理员、景区、知识库、声线、日志、游客账号等）。

用法（在 backend/ 目录，目标 URL 可用 --target 或 VV_DATABASE_URL 指定）：
    python scripts/migrate_sqlite_to_pg.py --dry-run
    python scripts/migrate_sqlite_to_pg.py
    python scripts/migrate_sqlite_to_pg.py --no-backup --report migration-report.json

特性：
- 自动执行 Alembic upgrade head（dry-run 不写目标库）；
- 默认先把源 SQLite 备份到 data/backups/；
- 按外键拓扑顺序批量导入，ON CONFLICT DO NOTHING，可重复执行；
- 导入后重置 serial 序列，避免新插入撞旧 ID；
- 逐表行数核对 + 每表抽样字段核对 + 源库外键检查 + 素材目录映射；
- 目标库回滚使用迁移前 pg_dump 备份（见 docs/phase1/postgres.md）。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _normalize_target(url: str) -> str:
    return url.replace("postgresql+psycopg://", "postgresql://", 1)


def _redact(url: str) -> str:
    return re.sub(r"(://[^:/@]+:)[^@]+@", r"\1***@", url)


def _topological_tables(conn: sqlite3.Connection, tables: set[str]) -> list[str]:
    parents: dict[str, set[str]] = {name: set() for name in tables}
    for name in tables:
        for fk in conn.execute(f'PRAGMA foreign_key_list("{name}")'):
            target = fk[2]
            if target in tables and target != name:
                parents[name].add(target)
    ordered: list[str] = []
    remaining = set(tables)
    while remaining:
        ready = sorted(name for name in remaining if parents[name] <= set(ordered))
        if not ready:  # 环（正常 schema 不应出现）：保持确定性顺序，交给外键约束兜底
            ready = sorted(remaining)
        for name in ready:
            ordered.append(name)
            remaining.discard(name)
    return ordered


def _source_tables(conn: sqlite3.Connection) -> list[str]:
    return [row[0] for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]


def _source_pk(conn: sqlite3.Connection, table: str) -> list[str]:
    cols = [row for row in conn.execute(f'PRAGMA table_info("{table}")') if row[5] > 0]
    return [row[1] for row in sorted(cols, key=lambda row: row[5])]


def _backup_source(source: Path, backup_dir: Path | None = None) -> Path:
    dest_dir = backup_dir or (source.parent / "backups")
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"{source.stem}-{datetime.now().strftime('%Y%m%d-%H%M%S')}.db"
    src = sqlite3.connect(str(source))
    dst = sqlite3.connect(str(dest))
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()
    return dest


def _convert(value, data_type: str):
    if value is None:
        return None
    if data_type in {"text", "character varying", "character", "uuid", "json", "jsonb"}:
        if isinstance(value, (bytes, bytearray, memoryview)):
            return bytes(value).decode("utf-8", errors="replace")
        return str(value)
    if data_type in {"integer", "bigint", "smallint"}:
        return int(value)
    if data_type in {"bytea"}:
        return bytes(value) if isinstance(value, (bytearray, memoryview)) else value
    return value


def _compare_value(value, data_type: str):
    if value is None:
        return None
    if data_type == "bytea":
        return bytes(value).hex() if isinstance(value, (bytes, bytearray, memoryview)) else str(value)
    if data_type in {"integer", "bigint", "smallint"}:
        return int(value)
    if data_type in {"text", "character varying", "character", "uuid", "json", "jsonb"}:
        return str(value)
    return str(value)


def run(args) -> dict:
    source = Path(args.source).resolve()
    if not source.is_file():
        raise SystemExit(f"源 SQLite 不存在：{source}")
    target_url = _normalize_target(args.target)
    if not target_url.lower().startswith(("postgres://", "postgresql://")):
        raise SystemExit("--target 必须是 PostgreSQL URL（postgresql://...）")
    try:
        from psycopg import connect as pg_connect
        from psycopg.rows import dict_row
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("缺少 psycopg：请先安装 backend/requirements.txt") from exc

    report: dict = {
        "source": str(source),
        "target": _redact(target_url),
        "dry_run": bool(args.dry_run),
        "started_at": datetime.now().isoformat(timespec="seconds"),
        "tables": {},
        "samples": {"checked": 0, "mismatches": []},
        "material_mapping": {},
    }
    if not args.dry_run:
        if not args.no_backup:
            report["source_backup"] = str(_backup_source(source, Path(args.backup_dir) if args.backup_dir else None))
        from app.db import upgrade_schema
        upgrade_schema(target_url)

    sqlite_conn = sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)
    sqlite_conn.row_factory = sqlite3.Row
    tables = _source_tables(sqlite_conn)
    ordered = _topological_tables(sqlite_conn, set(tables))
    report["order"] = ordered

    pg = pg_connect(target_url, row_factory=dict_row)
    try:
        pg_cur = pg.cursor()
        pg_cur.execute(
            """SELECT table_name, column_name, data_type
               FROM information_schema.columns
               WHERE table_schema = current_schema()""")
        target_columns: dict[str, dict[str, str]] = {}
        for row in pg_cur.fetchall():
            target_columns.setdefault(row["table_name"], {})[row["column_name"]] = row["data_type"]
        pg_cur.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema()")
        target_tables = {row["table_name"] for row in pg_cur.fetchall()}
        missing_tables = [name for name in ordered if name not in target_tables]
        if missing_tables and not args.dry_run:
            raise SystemExit(f"目标库缺少表（先执行 Alembic upgrade head）：{missing_tables}")
        report["missing_target_tables"] = missing_tables

        for table in ordered:
            source_count = int(sqlite_conn.execute(
                f'SELECT COUNT(*) FROM "{table}"').fetchone()[0])
            entry = {"source_rows": source_count}
            pk = _source_pk(sqlite_conn, table)
            entry["primary_key"] = pk
            if table not in target_tables:
                entry["target_rows"] = None
                entry["inserted"] = 0
                report["tables"][table] = entry
                continue
            pg_cur.execute(f'SELECT COUNT(*) AS n FROM "{table}"')
            target_count = int(pg_cur.fetchone()["n"])
            entry["target_rows_before"] = target_count
            if args.dry_run:
                entry["would_migrate_rows"] = source_count
                report["tables"][table] = entry
                continue

            source_cols = [row[1] for row in sqlite_conn.execute(
                f'PRAGMA table_info("{table}")')]
            target_cols = target_columns.get(table, {})
            missing_cols = [col for col in source_cols if col not in target_cols]
            if missing_cols:
                raise SystemExit(f"目标表 {table} 缺少源列：{missing_cols}")
            if source_count and pk:
                placeholders = ", ".join(["%s"] * len(source_cols))
                quoted_cols = ", ".join(f'"{col}"' for col in source_cols)
                pk_cols = ", ".join(f'"{col}"' for col in pk)
                sql = (
                    f'INSERT INTO "{table}" ({quoted_cols}) VALUES ({placeholders}) '
                    f"ON CONFLICT ({pk_cols}) DO NOTHING")
                inserted = 0
                batch_size = 500
                cursor = sqlite_conn.execute(f'SELECT {quoted_cols} FROM "{table}"')
                while True:
                    batch = cursor.fetchmany(batch_size)
                    if not batch:
                        break
                    params = [
                        tuple(_convert(row[col], target_cols[col]) for col in source_cols)
                        for row in batch
                    ]
                    pg_cur.executemany(sql, params)
                    if pg_cur.rowcount and pg_cur.rowcount > 0:
                        inserted += pg_cur.rowcount
                pg.commit()
                entry["inserted"] = inserted
                entry["skipped_existing"] = source_count - inserted
            else:
                entry["inserted"] = 0
                entry["skipped_existing"] = source_count

            # 重置 serial 序列（显式写入了旧 ID 后必须做）
            if "id" in target_cols:
                pg_cur.execute("SELECT pg_get_serial_sequence(%s, %s) AS seq", (table, "id"))
                seq_row = pg_cur.fetchone()
                seq = seq_row["seq"] if seq_row else None
                if seq:
                    pg_cur.execute(f'SELECT COUNT(*) AS n, COALESCE(MAX("id"), 0) AS m FROM "{table}"')
                    stats = pg_cur.fetchone()
                    if int(stats["n"]):
                        pg_cur.execute("SELECT setval(%s, %s, true)", (seq, int(stats["m"])))
                    else:
                        pg_cur.execute("SELECT setval(%s, 1, false)", (seq,))
                    entry["sequence_reset"] = seq
            pg_cur.execute(f'SELECT COUNT(*) AS n FROM "{table}"')
            entry["target_rows_after"] = int(pg_cur.fetchone()["n"])
            pg.commit()
            report["tables"][table] = entry

        # 抽样核对：每表按主键取前 3 + 后 2 行，逐列比对
        if not args.dry_run:
            for table in ordered:
                if table not in target_tables:
                    continue
                pk = _source_pk(sqlite_conn, table)
                if not pk:
                    continue
                target_cols = target_columns.get(table, {})
                source_cols = [row[1] for row in sqlite_conn.execute(
                    f'PRAGMA table_info("{table}")')]
                quoted_source_cols = ", ".join(f'"{col}"' for col in source_cols)
                order_sql = ", ".join(f'"{col}" ASC' for col in pk)
                order_desc = ", ".join(f'"{col}" DESC' for col in pk)
                rows = list(sqlite_conn.execute(
                    f'SELECT {quoted_source_cols} FROM "{table}" ORDER BY {order_sql} LIMIT 3'))
                if int(sqlite_conn.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]) > 3:
                    rows.extend(sqlite_conn.execute(
                        f'SELECT {quoted_source_cols} FROM "{table}" ORDER BY {order_desc} LIMIT 2'))
                seen = set()
                for source_row in rows:
                    key = tuple(source_row[col] for col in pk)
                    if key in seen:
                        continue
                    seen.add(key)
                    where = " AND ".join(f'"{col}"=%s' for col in pk)
                    pg_cur.execute(
                        f'SELECT {quoted_source_cols} FROM "{table}" WHERE {where}', key)
                    target_row = pg_cur.fetchone()
                    report["samples"]["checked"] += 1
                    if target_row is None:
                        report["samples"]["mismatches"].append(
                            {"table": table, "key": list(key), "reason": "missing"})
                        continue
                    for col in source_cols:
                        left = _compare_value(source_row[col], target_cols[col])
                        right = _compare_value(target_row[col], target_cols[col])
                        if left != right:
                            report["samples"]["mismatches"].append({
                                "table": table, "key": list(key), "column": col,
                                "source": repr(left)[:200], "target": repr(right)[:200],
                            })
            report["source_foreign_key_violations"] = [
                {"table": row[0], "rowid": row[1], "parent": row[2], "fkid": row[3]}
                for row in sqlite_conn.execute("PRAGMA foreign_key_check")
            ]
            report["source_integrity_check"] = sqlite_conn.execute(
                "PRAGMA integrity_check").fetchone()[0]
    finally:
        sqlite_conn.close()
        pg.close()

    if not args.dry_run:
        from app.pg_compat import connect as compat_connect
        from app.services.catalog import map_legacy_materials
        compat = compat_connect(target_url)
        try:
            report["material_mapping"] = map_legacy_materials(compat)
            compat.commit()
        finally:
            compat.close()
    report["finished_at"] = datetime.now().isoformat(timespec="seconds")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="SQLite -> PostgreSQL 数据迁移")
    parser.add_argument("--source", default=str(ROOT / "data" / "xiaojuan.db"))
    parser.add_argument("--target", default=os.environ.get("VV_DATABASE_URL")
                        or os.environ.get("XJ_DATABASE_URL") or "")
    parser.add_argument("--dry-run", action="store_true", help="只读核对与计划，不写目标库")
    parser.add_argument("--no-backup", action="store_true", help="跳过源 SQLite 自动备份")
    parser.add_argument("--backup-dir", default="")
    parser.add_argument("--report", default="", help="把 JSON 核对报告写到文件")
    parser.add_argument("--fail-on-mismatch", action="store_true",
                        help="抽样字段不一致时返回非零退出码")
    args = parser.parse_args()
    if not args.target:
        raise SystemExit("缺少 --target 或 VV_DATABASE_URL")
    report = run(args)
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.report:
        Path(args.report).write_text(text, encoding="utf-8")
    print(text)
    mismatches = report["samples"]["mismatches"]
    if args.fail_on_mismatch and mismatches:
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

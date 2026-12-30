# -*- coding: utf-8 -*-
"""PostgreSQL 兼容层：让现有 SQLite 风格业务 SQL 继续在 PostgreSQL 上运行。

业务层仍使用 `?` 占位符、`datetime('now','localtime')`、`INSERT OR IGNORE`、
`conn.execute(...).fetchone()/lastrowid` 等 SQLite 写法；这里在做一次受控翻译，
并用 SAVEPOINT 包裹每条语句，保证“捕获 IntegrityError/OperationalError 后继续使用
同一连接”的老代码在 PostgreSQL 上也不会把事务置为 aborted。

这不是通用 SQL 翻译器：只覆盖本项目实际使用的 SQLite 方言，生产 schema 由
Alembic 管理，数据迁移由独立脚本负责。
"""
from __future__ import annotations

import re
import sqlite3
from contextlib import contextmanager
from typing import Any, Iterable, Sequence

try:  # SQLite 单测环境可以不安装 psycopg；真正连 PostgreSQL 时会给出明确报错
    import psycopg
    from psycopg import errors as pg_errors
except Exception:  # pragma: no cover - 依赖缺失时只有走 PostgreSQL 才会触发
    psycopg = None
    pg_errors = None


_SERIAL_TABLES = {
    "performance", "knowledge_doc", "knowledge_chunk", "visit_record", "qa_log",
    "qa_log_chunk", "feedback", "api_key", "admin_user", "audit_log", "avatar_config",
    "emotion_log", "proactive_log", "report_snapshot", "scene_switch_log", "guest_user",
    "locate_log", "import_task", "import_draft",
}
_INSERT_RE = re.compile(r"^\s*INSERT\s+(?:OR\s+\w+\s+)?INTO\s+([A-Za-z_][A-Za-z0-9_]*)", re.I)
_INSERT_OR_IGNORE_RE = re.compile(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO", re.I)
_RETURNING_RE = re.compile(r"\bRETURNING\b", re.I)
_DATETIME_NOW_RE = re.compile(r"datetime\(\s*'now'\s*,\s*'localtime'\s*\)", re.I)
_DATE_NOW_RE = re.compile(r"\bdate\(\s*'now'\s*,\s*'localtime'\s*\)", re.I)
_DATE_CALL_RE = re.compile(r"\bdate\s*\(", re.I)


class PgRow(dict):
    """接近 sqlite3.Row：既支持 row["col"]，也支持 row[0]。"""

    def __init__(self, keys: Sequence[str], values: Sequence[Any]):
        self._values = tuple(values)
        super().__init__(zip(keys, self._values))

    def __getitem__(self, key):  # type: ignore[override]
        if isinstance(key, int):
            return self._values[key]
        if isinstance(key, slice):
            return self._values[key]
        return super().__getitem__(key)


def _replace_placeholders(sql: str) -> str:
    """只替换字符串字面量之外的 `?`，避免误改 LIKE/正则里的问号。"""
    out: list[str] = []
    i = 0
    quote: str | None = None
    while i < len(sql):
        ch = sql[i]
        if quote:
            out.append(ch)
            if ch == quote:
                if i + 1 < len(sql) and sql[i + 1] == quote:
                    out.append(sql[i + 1])
                    i += 2
                    continue
                quote = None
            i += 1
            continue
        if ch in ("'", '"'):
            quote = ch
            out.append(ch)
        elif ch == "?":
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def translate_sql(sql: str) -> str:
    """SQLite 方言 -> PostgreSQL 方言（只覆盖本项目实际写法）。"""
    text = _replace_placeholders(sql)
    text = _DATETIME_NOW_RE.sub("to_char(LOCALTIMESTAMP(0), 'YYYY-MM-DD HH24:MI:SS')", text)
    text = _DATE_NOW_RE.sub("CURRENT_DATE", text)
    # date(created_at) / date(?) / date(COALESCE(a,b)) -> CAST(... AS DATE)
    text = _translate_date_functions(text)
    insert_ignore = bool(_INSERT_OR_IGNORE_RE.match(text))
    if insert_ignore:
        text = _INSERT_OR_IGNORE_RE.sub("INSERT INTO", text, count=1)
    if insert_ignore and not re.search(r"\bON\s+CONFLICT\b", text, re.I):
        text = text.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"
    return text


def _translate_date_functions(text: str) -> str:
    """把 date(...) 函数改为 CAST(... AS DATE)，支持内部嵌套函数。"""
    out: list[str] = []
    position = 0
    while True:
        match = _DATE_CALL_RE.search(text, position)
        if not match:
            out.append(text[position:])
            break
        out.append(text[position:match.start()])
        start = match.end()
        depth = 1
        quote: str | None = None
        index = start
        while index < len(text) and depth:
            ch = text[index]
            if quote:
                if ch == quote:
                    quote = None
            elif ch in ("'", '"'):
                quote = ch
            elif ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    break
            index += 1
        if depth:
            out.append(text[match.start():])
            break
        inner = _translate_date_functions(text[start:index])
        out.append(f"CAST({inner.strip()} AS DATE)")
        position = index + 1
    return "".join(out)


def _normalize_params(params: Any) -> Any:
    if params is None:
        return None
    if isinstance(params, dict):
        return {key: _normalize_value(value) for key, value in params.items()}
    if isinstance(params, (list, tuple)):
        return tuple(_normalize_value(value) for value in params)
    return params


def _normalize_value(value: Any) -> Any:
    # 所有布尔字段都以 INTEGER 存，避免 psycopg 把 Python bool 当 boolean 写 INTEGER 列
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, list):
        return tuple(_normalize_value(item) for item in value)
    return value


def _map_error(exc: Exception) -> sqlite3.Error:
    message = str(exc)
    if pg_errors is not None:
        if isinstance(exc, (pg_errors.UniqueViolation, pg_errors.ForeignKeyViolation,
                            pg_errors.NotNullViolation, pg_errors.CheckViolation,
                            pg_errors.ExclusionViolation)):
            return sqlite3.IntegrityError(message)
    return sqlite3.OperationalError(message)


class PgCursor:
    def __init__(self, connection: "PgConnection"):
        self.connection = connection
        self._rows: list[PgRow] = []
        self._index = 0
        self.lastrowid: int | None = None
        self.rowcount = -1
        self.description = None

    def _set_rows(self, keys: Sequence[str], rows: Iterable[Sequence[Any]]) -> None:
        self._rows = [PgRow(keys, row) for row in rows]
        self._index = 0

    def execute(self, sql: str, params: Any = None):
        self.connection._execute_into(self, sql, params, many=False)
        return self

    def executemany(self, sql: str, seq_of_params: Iterable[Any]):
        self.connection._execute_into(self, sql, seq_of_params, many=True)
        return self

    def fetchone(self):
        if self._index >= len(self._rows):
            return None
        row = self._rows[self._index]
        self._index += 1
        return row

    def fetchall(self):
        rows = self._rows[self._index:]
        self._index = len(self._rows)
        return rows

    def fetchmany(self, size: int = 1):
        rows = self._rows[self._index:self._index + size]
        self._index += len(rows)
        return rows

    def close(self) -> None:
        self._rows = []

    def __iter__(self):
        return iter(self.fetchall())


class PgConnection:
    """sqlite3.Connection 的最小兼容接口。"""

    def __init__(self, dsn: str):
        if psycopg is None:
            raise RuntimeError(
                "当前配置使用 PostgreSQL，但未安装 psycopg。请执行："
                "pip install -r backend/requirements.txt")
        # 业务层自己管理提交/回滚（session()），这里保持显式事务
        self._conn = psycopg.connect(dsn, autocommit=False)
        # 业务代码里的 datetime.now()/date.today() 使用操作系统本地时区；PostgreSQL
        # 服务器可能运行在 UTC，必须把会话时区设成本机当前偏移，否则
        # datetime('now','localtime') 默认值与 Python 时间比较会错位。
        import datetime as _dt
        offset = _dt.datetime.now().astimezone().utcoffset()
        if offset is not None:
            seconds = int(offset.total_seconds())
            sign = "+" if seconds >= 0 else "-"
            hours, rem = divmod(abs(seconds), 3600)
            minutes = rem // 60
            self._conn.execute(
                f"SET TIME ZONE INTERVAL '{sign}{hours:02d}:{minutes:02d}' HOUR TO MINUTE")
            self._conn.commit()
        self.row_factory = None
        self._sp_counter = 0

    def _execute_into(self, target: PgCursor, sql: str, params: Any, *, many: bool) -> None:
        stripped = sql.strip()
        if re.match(r"^\s*PRAGMA\b", stripped, re.I):
            target._set_rows([], [])
            target.rowcount = 0
            target.lastrowid = None
            return
        translated = translate_sql(stripped)
        match = _INSERT_RE.match(translated)
        returning = False
        if (not many and match and match.group(1).lower() in _SERIAL_TABLES
                and not _RETURNING_RE.search(translated)):
            translated = translated.rstrip().rstrip(";") + " RETURNING id"
            returning = True
        self._sp_counter += 1
        sp = f"vv_sp_{self._sp_counter}"
        with self._conn.cursor() as cur:
            cur.execute(f"SAVEPOINT {sp}")
            try:
                if many:
                    seq = [_normalize_params(item) for item in params or []]
                    cur.executemany(translated, seq)
                else:
                    cur.execute(translated, _normalize_params(params))
                target.lastrowid = None
                target.rowcount = cur.rowcount
                keys = [item.name for item in (cur.description or [])]
                target.description = cur.description
                if returning:
                    found = cur.fetchone()
                    target.lastrowid = int(found[0]) if found else None
                    target._set_rows([], [])
                elif cur.description:
                    target._set_rows(keys, cur.fetchall())
                else:
                    target._set_rows([], [])
                cur.execute(f"RELEASE SAVEPOINT {sp}")
            except Exception as exc:  # noqa: BLE001 - 统一映射为 sqlite3 异常
                try:
                    cur.execute(f"ROLLBACK TO SAVEPOINT {sp}")
                    cur.execute(f"RELEASE SAVEPOINT {sp}")
                except Exception:  # noqa: BLE001
                    pass
                if psycopg is not None and isinstance(exc, psycopg.Error):
                    raise _map_error(exc) from exc
                raise

    @contextmanager
    def _cursor(self):
        cursor = PgCursor(self)
        try:
            yield cursor
        finally:
            cursor.close()

    def execute(self, sql: str, params: Any = None) -> PgCursor:
        return PgCursor(self).execute(sql, params)

    def executemany(self, sql: str, seq_of_params: Iterable[Any]) -> PgCursor:
        return PgCursor(self).executemany(sql, seq_of_params)

    def executescript(self, script: str) -> None:
        # 仅用于兼容调用；生产 schema 不通过这里执行（由 Alembic 负责）
        for statement in _split_statements(script):
            self.execute(statement)

    def cursor(self) -> PgCursor:
        return PgCursor(self)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type:
            self.rollback()
        else:
            self.commit()
        return False


def _split_statements(script: str) -> list[str]:
    """按分号切分 SQL 脚本，忽略字符串与注释里的分号。"""
    statements: list[str] = []
    buffer: list[str] = []
    quote: str | None = None
    i = 0
    while i < len(script):
        ch = script[i]
        if quote:
            buffer.append(ch)
            if ch == quote:
                if i + 1 < len(script) and script[i + 1] == quote:
                    buffer.append(script[i + 1])
                    i += 2
                    continue
                quote = None
            i += 1
            continue
        if ch in ("'", '"'):
            quote = ch
            buffer.append(ch)
            i += 1
            continue
        if ch == "-" and i + 1 < len(script) and script[i + 1] == "-":
            end = script.find("\n", i)
            if end == -1:
                break
            buffer.append(script[i:end + 1])
            i = end + 1
            continue
        if ch == ";":
            statement = "".join(buffer).strip()
            if statement:
                statements.append(statement)
            buffer = []
            i += 1
            continue
        buffer.append(ch)
        i += 1
    tail = "".join(buffer).strip()
    if tail:
        statements.append(tail)
    return statements


def connect(dsn: str) -> PgConnection:
    return PgConnection(dsn)

# -*- coding: utf-8 -*-
"""未登录游客每日文字试聊额度（设备 + IP + 自然日）。

计数在数据库里用一条条件 UPDATE 原子完成（used < limit 才 +1），并发请求不会重复
计入同一名额，也不会超过额度；后台修改额度后，新请求立即按新额度判断。
"""
from __future__ import annotations

import re
from datetime import date

from app.config import get_config

DEVICE_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
SETTING_KEY = "trial.daily_limit"
DEFAULT_LIMIT = 3


def device_id(value: str | None) -> str:
    text = (value or "").strip()
    return text if DEVICE_RE.match(text) else "unknown"


def _configured_limit() -> int:
    cfg = get_config()
    group = getattr(cfg, "trial", None)
    try:
        return max(0, int(getattr(group, "daily_limit", DEFAULT_LIMIT)))
    except (TypeError, ValueError):
        return DEFAULT_LIMIT


def daily_limit(conn) -> int:
    found = conn.execute(
        "SELECT value FROM system_setting WHERE key=?", (SETTING_KEY,)).fetchone()
    if found is not None:
        try:
            return max(0, min(int(found["value"]), 100000))
        except (TypeError, ValueError):
            pass
    return _configured_limit()


def set_daily_limit(conn, limit: int, actor: str = "") -> int:
    value = int(limit)
    if value < 0 or value > 100000:
        raise ValueError("每日试聊额度需在 0–100000 之间")
    conn.execute(
        """INSERT INTO system_setting (key, value, updated_by)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value=excluded.value,
               updated_by=excluded.updated_by, updated_at=datetime('now','localtime')""",
        (SETTING_KEY, str(value), actor))
    return value


def _status(limit: int, used: int, day: str, *, limited: bool = True) -> dict:
    remaining = max(0, limit - used)
    return {
        "day": day,
        "limit": limit,
        "used": used,
        "remaining": remaining,
        "limited": limited,
        "requires_login": limited and remaining <= 0,
    }


def status(conn, device: str, ip: str) -> dict:
    day = date.today().isoformat()
    limit = daily_limit(conn)
    found = conn.execute(
        """SELECT used FROM trial_usage
           WHERE device_id=? AND ip=? AND day=?""", (device, ip, day)).fetchone()
    return _status(limit, int(found["used"]) if found else 0, day)


def consume(conn, device: str, ip: str) -> dict:
    """尝试消耗一次额度，返回最新状态；allowed 为 False 时调用方应返回 429/登录提示。"""
    day = date.today().isoformat()
    limit = daily_limit(conn)
    conn.execute(
        """INSERT INTO trial_usage (device_id, ip, day, used)
           VALUES (?, ?, ?, 0)
           ON CONFLICT(device_id, ip, day) DO NOTHING""",
        (device, ip, day))
    if limit > 0:
        cur = conn.execute(
            """UPDATE trial_usage
               SET used=used+1, updated_at=datetime('now','localtime')
               WHERE device_id=? AND ip=? AND day=? AND used < ?""",
            (device, ip, day, limit))
        allowed = cur.rowcount == 1
    else:
        allowed = False
    found = conn.execute(
        """SELECT used FROM trial_usage
           WHERE device_id=? AND ip=? AND day=?""", (device, ip, day)).fetchone()
    used = int(found["used"]) if found else 0
    result = _status(limit, used, day)
    result["allowed"] = allowed
    return result

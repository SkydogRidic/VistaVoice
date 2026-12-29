# -*- coding: utf-8 -*-
r"""本机 F5-TTS worker 的启停管理（Windows 原生进程，不依赖 WSL/bash）。

worker 是独立的 Python 进程，使用项目根目录 .venv-f5 中的解释器；主后端通过
HTTP 调用它（默认 http://127.0.0.1:8770）。pid 与日志放在 backend/data/local-tts/。

命令行用法（在 backend/ 目录下）：
    ..\.venv\Scripts\python.exe -m app.services.local_tts_launcher start|stop|status
"""
from __future__ import annotations

import json
import logging
import os
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from app.config import BASE_DIR, get_config

logger = logging.getLogger(__name__)

WORKER_SCRIPT = BASE_DIR / "scripts" / "local_tts_server.py"
RUNTIME_DIR = BASE_DIR / "data" / "local-tts"
PID_FILE = RUNTIME_DIR / "worker.pid"
LOG_FILE = RUNTIME_DIR / "worker.log"
DEFAULT_URL = "http://127.0.0.1:8770"
DEFAULT_WORKER_PYTHON = (
    BASE_DIR.parent / ".venv-f5" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
)


def _cfg(name: str, default=None):
    return getattr(getattr(get_config(), "voice", None), name, default)


def local_url() -> str:
    return (str(_cfg("local_url", "") or "").strip()
            or os.getenv("XJ_LOCAL_TTS_URL", "").strip()
            or DEFAULT_URL).rstrip("/")


def worker_python() -> Path:
    """worker 解释器：XJ_LOCAL_TTS_PYTHON > voice.python > 项目根的 .venv-f5。"""
    configured = (os.getenv("XJ_LOCAL_TTS_PYTHON", "").strip()
                  or str(_cfg("python", "") or "").strip())
    return Path(configured) if configured else DEFAULT_WORKER_PYTHON


def _local_endpoint() -> tuple[str, int] | None:
    """解析本机 worker 的监听地址；local_url 指向远程机器时返回 None。"""
    parts = urlsplit(local_url())
    host = parts.hostname or "127.0.0.1"
    if host not in ("127.0.0.1", "localhost", "::1"):
        return None
    bind_host = "::1" if host == "::1" else "127.0.0.1"
    port = parts.port or (443 if parts.scheme == "https" else 80)
    return bind_host, port


def _probe(timeout: float = 1.2) -> tuple[bool, dict]:
    """请求 worker 的 /health；返回 (是否可达, 健康信息)。"""
    try:
        with urllib.request.urlopen(local_url() + "/health", timeout=timeout) as response:
            if response.status != 200:
                return False, {}
            body = json.loads(response.read().decode("utf-8"))
            return True, body if isinstance(body, dict) else {}
    except Exception:  # noqa: BLE001 worker 没启动时连接失败是正常情况
        return False, {}


def _read_pid() -> int | None:
    try:
        return int(PID_FILE.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        return None


def _win32():
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel32.GetExitCodeProcess.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD),
    ]
    kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
    return ctypes, wintypes, kernel32


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        ctypes, wintypes, kernel32 = _win32()
        # PROCESS_QUERY_LIMITED_INFORMATION，避免误杀无关进程前先确认它还在。
        handle = kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        try:
            code = wintypes.DWORD()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == 259  # STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True


def _process_image(pid: int) -> str:
    if os.name == "nt":
        ctypes, wintypes, kernel32 = _win32()
        handle = kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return ""
        try:
            size = wintypes.DWORD(32768)
            buffer = ctypes.create_unicode_buffer(size.value)
            if kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
                return buffer.value
            return ""
        finally:
            kernel32.CloseHandle(handle)
    try:
        return os.path.realpath(f"/proc/{pid}/exe")
    except OSError:
        return ""


def _looks_like_worker(pid: int) -> bool:
    """pidfile 可能过期：只把 Python 进程当作本项目的 worker。"""
    image = _process_image(pid)
    return bool(image) and Path(image).name.lower().startswith("python")


def _start_worker_checked() -> str:
    """启动 worker，返回 started / starting / already / remote。失败抛异常。"""
    reachable, info = _probe()
    if reachable:
        logger.info("本机 F5-TTS worker 已在运行：%s（loaded=%s）", local_url(), bool(info.get("loaded")))
        return "already"
    pid = _read_pid()
    if pid and _pid_alive(pid) and _looks_like_worker(pid):
        logger.info("本机 F5-TTS worker 正在启动中（pid %s）", pid)
        return "starting"
    endpoint = _local_endpoint()
    if endpoint is None:
        logger.info("voice.local_url 指向非本机地址 %s，跳过本机 worker 自启动", local_url())
        return "remote"
    python = worker_python()
    if not python.is_file():
        raise RuntimeError(
            f"未找到本机 TTS 的 Python 环境：{python}。请按 README 创建 .venv-f5，"
            "或设置 XJ_LOCAL_TTS_PYTHON / voice.python"
        )
    if not WORKER_SCRIPT.is_file():
        raise RuntimeError(f"找不到 worker 脚本：{WORKER_SCRIPT}")
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env.setdefault("HF_HUB_OFFLINE", "1")
    env.setdefault("TRANSFORMERS_OFFLINE", "1")
    env.setdefault("PYTHONUTF8", "1")
    env.setdefault("PYTHONUNBUFFERED", "1")
    flags = 0
    if os.name == "nt":
        flags = (getattr(subprocess, "CREATE_NO_WINDOW", 0)
                 | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
    bind_host, port = endpoint
    with open(LOG_FILE, "ab") as log:
        log.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] starting worker\n".encode("utf-8"))
        log.flush()
        proc = subprocess.Popen(
            [str(python), str(WORKER_SCRIPT), "--host", bind_host, "--port", str(port)],
            cwd=str(BASE_DIR), stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
            env=env, creationflags=flags, start_new_session=(os.name != "nt"), close_fds=True,
        )
    PID_FILE.write_text(str(proc.pid), encoding="utf-8")
    logger.info("已启动本机 F5-TTS worker（pid %s，日志 %s）", proc.pid, LOG_FILE)
    return "started"


def _terminate(pid: int) -> bool:
    if os.name == "nt":
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        result = subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            capture_output=True, text=True, timeout=30, creationflags=flags,
        )
        return result.returncode == 0
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        return False
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if not _pid_alive(pid):
            return True
        time.sleep(0.2)
    try:
        os.kill(pid, signal.SIGKILL)
    except OSError:
        pass
    return True


def _stop_worker_checked() -> bool:
    """按 pidfile 停止 worker；不会处理不是 Python 的进程。"""
    pid = _read_pid()
    stopped = False
    if pid and _pid_alive(pid):
        if _looks_like_worker(pid):
            _terminate(pid)
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline and _pid_alive(pid):
                time.sleep(0.2)
            stopped = True
        else:
            logger.warning("pidfile 中的进程 %s 不是 Python worker，未处理", pid)
    try:
        PID_FILE.unlink()
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.info("删除 worker pidfile 失败：%s", exc)
    return stopped


def worker_status() -> dict:
    reachable, info = _probe()
    pid = _read_pid()
    python = worker_python()
    return {
        "url": local_url(),
        "reachable": reachable,
        "loaded": bool(info.get("loaded")) if reachable else False,
        "device": info.get("device", "") if reachable else "",
        "health_error": info.get("error", "") if reachable else "",
        "pid": pid if pid and _pid_alive(pid) else None,
        "python": str(python),
        "python_exists": python.is_file(),
        "log": str(LOG_FILE),
    }


def enabled() -> bool:
    return bool(_cfg("local_autostart", False))


def start_worker() -> None:
    """供主后端 lifespan 调用；启动失败只记日志，不影响问答与页面。"""
    try:
        _start_worker_checked()
    except Exception as exc:  # noqa: BLE001 声音引擎起不来不能挡住问答与页面
        logger.warning("本机开源声音引擎启动失败：%s", exc)


def stop_worker() -> None:
    """供主后端 lifespan 调用；只停止通过 pidfile 记录的 worker。"""
    try:
        _stop_worker_checked()
    except Exception as exc:  # noqa: BLE001 停止失败不能影响后端退出
        logger.info("停止本机开源声音引擎时未成功：%s", exc)


def _cli(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(
        prog="python -m app.services.local_tts_launcher",
        description="本机 F5-TTS worker 启停（Windows 原生进程）",
    )
    parser.add_argument("action", nargs="?", default="status",
                        choices=("start", "stop", "restart", "status"))
    args = parser.parse_args(argv)
    try:
        if args.action == "start":
            result = _start_worker_checked()
            if result == "started":
                print(f"F5-TTS worker started: {local_url()} (log: {LOG_FILE})")
            elif result == "remote":
                print(f"voice.local_url points to {local_url()}; skipped starting a local worker")
            else:
                print(f"F5-TTS worker already running or starting: {local_url()}")
        elif args.action == "restart":
            _stop_worker_checked()
            result = _start_worker_checked()
            if result == "started":
                print(f"F5-TTS worker restarted: {local_url()} (log: {LOG_FILE})")
            elif result == "remote":
                print(f"voice.local_url points to {local_url()}; skipped starting a local worker")
            else:
                print(f"F5-TTS worker already running or starting: {local_url()}")
        elif args.action == "stop":
            stopped = _stop_worker_checked()
            print("F5-TTS worker stopped" if stopped else "F5-TTS worker not running")
        else:
            print(json.dumps(worker_status(), ensure_ascii=False, indent=2))
    except Exception as exc:  # noqa: BLE001 命令行给出可读错误
        print(f"F5-TTS worker operation failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(_cli())

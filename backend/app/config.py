# -*- coding: utf-8 -*-
"""config.yaml 加载与环境变量覆盖。

沿用 lmam 分支约定：yaml 顶层分组 -> 同名属性，配置集中、代码里不写死路径。
相对路径以 backend/ 为基准解析。部署相关的少量关键项（数据库地址、JWT 密钥、
对外地址、CORS、上传目录、监听地址）允许用环境变量覆盖，改配置不需要改代码。
"""
from __future__ import annotations

import json
import os
import tempfile
from functools import lru_cache
from pathlib import Path

import yaml

BASE_DIR = Path(__file__).resolve().parent.parent  # backend/
DEFAULT_CONFIG_PATH = BASE_DIR / "config.yaml"
ENV_FILE = BASE_DIR / ".env"

REQUIRED_GROUPS = ("app", "embedding", "retrieval", "llm", "chunking")
RUNTIME_SETTINGS_NAME = "runtime_settings.json"

# 环境变量 -> (app 分组字段, 解析函数)。VV_ 是正式前缀，XJ_ 保留旧脚本兼容。
_APP_ENV = (
    ("host", ("VV_HOST", "XJ_HOST"), str),
    ("port", ("VV_PORT", "XJ_PORT"), int),
    ("database_url", ("VV_DATABASE_URL", "XJ_DATABASE_URL"), str),
    ("secret", ("VV_JWT_SECRET", "XJ_JWT_SECRET"), str),
    ("public_base_url", ("VV_PUBLIC_BASE_URL", "XJ_PUBLIC_BASE_URL"), str),
    ("cors_origins", ("VV_CORS_ORIGINS", "XJ_CORS_ORIGINS"), "list"),
    ("upload_dir", ("VV_UPLOAD_DIR", "XJ_UPLOAD_DIR"), str),
    ("runtime_dir", ("VV_RUNTIME_DIR", "XJ_RUNTIME_DIR"), str),
)


class Section:
    """一段配置，键 -> 属性。"""

    def __init__(self, data: dict):
        for key, value in (data or {}).items():
            setattr(self, key, value)

    def get(self, key, default=None):
        return getattr(self, key, default)


class Config:
    def __init__(self, data: dict):
        self.raw = dict(data)
        for key, value in self.raw.items():
            if isinstance(value, dict):
                setattr(self, key, Section(value))
            else:
                setattr(self, key, value)
        self._resolve_paths()

    def _resolve_paths(self):
        def resolve(relative: str) -> str:
            if not relative:
                return ""
            path = Path(relative)
            return str(path if path.is_absolute() else (BASE_DIR / path).resolve())

        if hasattr(self, "app"):
            self.app.db_path = resolve(getattr(self.app, "db_path", "data/xiaojuan.db"))
            self.app.upload_dir = resolve(getattr(self.app, "upload_dir", "data/uploads"))
            runtime_dir = getattr(self.app, "runtime_dir", "")
            self.app.runtime_dir = resolve(runtime_dir) if runtime_dir else ""
        if hasattr(self, "embedding"):
            self.embedding.bge_model_path = resolve(
                getattr(self.embedding, "bge_model_path", ""))
        seed = getattr(self, "seed", None)
        if seed is not None:
            seed.package_dir = resolve(getattr(seed, "package_dir", ""))
        skills = getattr(self, "skills", None)
        if skills is not None:
            skills.dir = resolve(getattr(skills, "dir", "skills"))

    def get(self, key, default=None):
        return self.raw.get(key, default)


def load_config(path: str | os.PathLike | None = None) -> Config:
    _load_dotenv()
    config_path = Path(path or os.environ.get("XJ_CONFIG") or DEFAULT_CONFIG_PATH)
    with open(config_path, "r", encoding="utf-8") as f:
        data = yaml.safe_load(f)
    if not isinstance(data, dict) or not data:
        raise ValueError(f"配置文件为空或格式不对: {config_path}")
    missing = [key for key in REQUIRED_GROUPS if key not in data]
    if missing:
        raise KeyError(f"config.yaml 缺少必填分组: {missing}")
    # 管理后台保存的模型配置等覆盖值放在数据库同目录的 runtime_settings.json，
    # 不进源码、不写 config.yaml。每次重新加载配置时合并，保存后清缓存立即生效。
    overrides = _read_runtime_settings(_runtime_path(data))
    if overrides:
        _deep_merge(data, overrides)
    _apply_env_overrides(data)
    return Config(data)


def _load_dotenv(path: Path | None = None) -> None:
    """加载 backend/.env（或 VV_ENV_FILE）；不覆盖已经存在的真实环境变量。"""
    if os.environ.get("VV_DISABLE_DOTENV") == "1":
        return
    env_path = Path(path or os.environ.get("VV_ENV_FILE") or ENV_FILE)
    if not env_path.is_file():
        return
    try:
        lines = env_path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        key, value = text.split("=", 1)
        key = key.strip()
        if not key or key in os.environ:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        os.environ[key] = value


def _apply_env_overrides(data: dict) -> None:
    """环境变量优先于 yaml 与运行时覆盖文件（部署时由宿主机注入）。"""
    app = data.setdefault("app", {})
    for field, names, parser in _APP_ENV:
        value = next((os.environ.get(name) for name in names if os.environ.get(name) not in (None, "")), None)
        if value is None:
            continue
        if parser == "list":
            app[field] = [item.strip() for item in value.split(",") if item.strip()]
        else:
            app[field] = parser(value)
    daily = os.environ.get("VV_TRIAL_DAILY_LIMIT") or os.environ.get("XJ_TRIAL_DAILY_LIMIT")
    if daily not in (None, ""):
        data.setdefault("trial", {})["daily_limit"] = int(daily)

    # 第四阶段部署：少量开关允许用环境变量覆盖，不必改 config.yaml。
    # 例如生产 Compose 中 API 与独立 worker 分进程运行：
    #   API 服务设 VV_IMPORT_WORKER=0，worker 服务运行 `python -m app.worker`。
    text_bools = {
        "VV_IMPORT_WORKER": ("imports", "worker_enabled"),
        "VV_IMPORTS_WORKER_ENABLED": ("imports", "worker_enabled"),
        "VV_ASR_ENABLED": ("asr", "enabled"),
    }
    for name, (group, field) in text_bools.items():
        value = os.environ.get(name)
        if value not in (None, ""):
            data.setdefault(group, {})[field] = _as_bool(value)
    provider = os.environ.get("VV_VOICE_PROVIDER")
    if provider not in (None, ""):
        data.setdefault("voice", {})["provider"] = provider.strip()
    asr_model = os.environ.get("VV_ASR_MODEL_PATH")
    if asr_model not in (None, ""):
        data.setdefault("asr", {})["model_path"] = asr_model.strip()


def _as_bool(value: str) -> bool:
    return str(value).strip().lower() in ("1", "true", "yes", "on")


@lru_cache(maxsize=1)
def get_config() -> Config:
    return load_config()


def _runtime_path(data: dict) -> Path:
    """运行时覆盖文件与数据库放在一起；测试用临时 XJ_CONFIG 时也随之隔离。"""
    app = data.get("app") or {}
    # 与其它 VV_* 配置一致：真实环境变量优先于 yaml 里的默认值。
    runtime = (os.environ.get("VV_RUNTIME_DIR") or os.environ.get("XJ_RUNTIME_DIR")
               or app.get("runtime_dir") or "")
    if runtime:
        runtime_dir = Path(str(runtime))
        if not runtime_dir.is_absolute():
            runtime_dir = BASE_DIR / runtime_dir
        return runtime_dir / RUNTIME_SETTINGS_NAME
    raw = app.get("db_path") or "data/xiaojuan.db"
    db_path = Path(str(raw))
    if not db_path.is_absolute():
        db_path = BASE_DIR / db_path
    return db_path.parent / RUNTIME_SETTINGS_NAME


def _read_runtime_settings(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return {}
    return data if isinstance(data, dict) else {}


def _deep_merge(target: dict, overrides: dict) -> None:
    for key, value in overrides.items():
        if isinstance(value, dict) and isinstance(target.get(key), dict):
            _deep_merge(target[key], value)
        else:
            target[key] = value


def runtime_settings_path() -> Path:
    """当前生效配置对应的 runtime_settings.json 路径。"""
    cfg = get_config()
    runtime_dir = getattr(cfg.app, "runtime_dir", "")
    base = Path(runtime_dir) if runtime_dir else Path(cfg.app.db_path).parent
    return base / RUNTIME_SETTINGS_NAME


def save_runtime_settings(section: str, updates: dict) -> Path:
    """合并保存某个配置分组的覆盖值，并清掉配置缓存。

    只保存传入的字段，因此密钥留空 / 不传时可以保留已有值。模型设置接口用它把
    管理后台的修改写到数据库同目录；这些值不会写回 config.yaml，也不会进版本库。
    """
    path = runtime_settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    data = _read_runtime_settings(path)
    group = data.setdefault(section, {})
    if not isinstance(group, dict):
        group = data[section] = {}
    group.update(updates)
    # 先写同目录临时文件再 replace，避免进程中断留下半截 JSON。临时文件必须放到
    # 数据库同目录：不同安装环境的系统 TEMP 权限可能不同，而这个目录一定可写。
    fd, tmp_name = tempfile.mkstemp(prefix=".runtime-", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
    get_config.cache_clear()
    return path

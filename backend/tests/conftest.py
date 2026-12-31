# -*- coding: utf-8 -*-
"""pytest 环境：使用临时配置与临时数据库，不碰 data/xiaojuan.db。"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_TMP = Path(os.environ.get("XJ_TEST_TMP") or tempfile.mkdtemp(prefix="xj_test_"))
_TMP.mkdir(parents=True, exist_ok=True)
os.environ["VV_DISABLE_DOTENV"] = "1"
_PG_TEST_URL = os.environ.get("VV_TEST_PG_URL") or ""
for _name in ("VV_DATABASE_URL", "XJ_DATABASE_URL", "VV_TRIAL_DAILY_LIMIT", "XJ_TRIAL_DAILY_LIMIT"):
    os.environ.pop(_name, None)
if _PG_TEST_URL:
    # 全程跑 PostgreSQL 回归：VV_TEST_PG_URL 必须指向可清空的测试数据库！
    os.environ["VV_DATABASE_URL"] = _PG_TEST_URL
os.environ["XJ_CONFIG"] = str(_TMP / "config.yaml")
(_TMP / "config.yaml").write_text(f"""
app:
  host: "127.0.0.1"
  port: 0
  secret: "test-secret"
  admin_user: "admin"
  admin_password: "admin"
  db_path: "{( _TMP / 'test.db').as_posix()}"
  upload_dir: "{( _TMP / 'uploads').as_posix()}"
  token_hours: 1
embedding:
  provider: "hash"
  dim: 256
  bge_model_path: ""
  device: "cpu"
llm:
  api_base: ""
  api_key: ""
  model: ""
  timeout_sec: 5
retrieval:
  top_k: 5
  min_score: 0.05
chunking:
  max_chars: 500
  pair_sentences: true
  embed_title: true
skills:
  dir: "{(ROOT / 'skills').as_posix()}"
  default_enabled: ["guide-persona"]
seed:
  package_dir: ""
trial:
  daily_limit: 100000
""", encoding="utf-8")

import pytest  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _no_real_llm_key():
    """开发机上可能保存着真实的模型密钥（环境变量 XJ_LLM_API_KEY）。

    测试一律不带走网络的作答路径：作答相关用例都把 llm 的配置和调用替换成假的。
    """
    saved = {name: os.environ.pop(name, None) for name in ("XJ_LLM_API_KEY", "VV_LLM_API_KEY")}
    yield
    for name, value in saved.items():
        if value is not None:
            os.environ[name] = value


@pytest.fixture(scope="session", autouse=True)
def _database():
    from app.config import get_config
    get_config.cache_clear()
    from app.db import init_db
    if _PG_TEST_URL:
        import psycopg
        url = _PG_TEST_URL.replace("postgresql+psycopg://", "postgresql://", 1)
        with psycopg.connect(url, autocommit=True) as conn:
            conn.execute("DROP SCHEMA IF EXISTS public CASCADE")
            conn.execute("CREATE SCHEMA public")
    init_db()
    yield

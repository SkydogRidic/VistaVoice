# -*- coding: utf-8 -*-
"""第四阶段：部署相关配置、独立导入 worker 与 Compose 静态约束。"""
from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from app import worker
from app.config import get_config, load_config
from app.services import imports, llm

REPO_ROOT = Path(__file__).resolve().parents[2]
PROD_DIR = REPO_ROOT / "deploy" / "prod"


def test_env_overrides_deployment_switches(monkeypatch):
    monkeypatch.setenv("VV_IMPORT_WORKER", "0")
    monkeypatch.setenv("VV_VOICE_PROVIDER", "doubao")
    monkeypatch.setenv("VV_ASR_ENABLED", "false")
    monkeypatch.setenv("VV_ASR_MODEL_PATH", "/models/faster-whisper-large-v3")
    cfg = load_config()
    assert cfg.imports.worker_enabled is False
    assert cfg.voice.provider == "doubao"
    assert cfg.asr.enabled is False
    assert cfg.asr.model_path == "/models/faster-whisper-large-v3"


def test_env_overrides_are_optional(monkeypatch):
    for name in ("VV_IMPORT_WORKER", "VV_VOICE_PROVIDER", "VV_ASR_ENABLED", "VV_ASR_MODEL_PATH"):
        monkeypatch.delenv(name, raising=False)
    cfg = load_config()
    # 测试配置没有这些分组时不会凭空报错/写入
    assert not hasattr(cfg, "imports") or "worker_enabled" not in cfg.raw.get("imports", {})


def test_llm_env_alias_and_endpoint_overrides(monkeypatch):
    monkeypatch.setenv("VV_LLM_API_KEY", "  sk-from-env  ")
    monkeypatch.setenv("VV_LLM_API_BASE", "https://llm.example.com/v1")
    monkeypatch.setenv("VV_LLM_MODEL", "example-model")
    monkeypatch.delenv("XJ_LLM_API_KEY", raising=False)
    get_config.cache_clear()
    try:
        settings = llm._settings()
        assert settings["api_key"] == "sk-from-env"
        assert settings["api_base"] == "https://llm.example.com/v1"
        assert settings["model"] == "example-model"
        assert llm.is_configured() is True
        info = llm.llm_info()
        assert info["has_key"] is True
        assert "sk-from-env" not in str(info)
    finally:
        get_config.cache_clear()


def test_worker_run_once_delegates_to_import_queue(monkeypatch):
    calls = []

    def fake_run_pending(limit=3):  # noqa: ANN001
        calls.append(limit)
        return 2

    monkeypatch.setattr(imports, "run_pending", fake_run_pending)
    assert worker.run_once(limit=1) == 2
    assert calls == [1]


def test_worker_poll_seconds_has_safe_bounds(monkeypatch):
    cfg = get_config()
    monkeypatch.setattr(cfg, "imports", type("I", (), {"poll_seconds": 0})(), raising=False)
    assert worker._poll_seconds() >= 0.1
    monkeypatch.setattr(cfg, "imports", type("I", (), {"poll_seconds": 2.5})(), raising=False)
    assert worker._poll_seconds() == 2.5


def test_production_compose_has_required_services_and_volumes():
    compose_path = PROD_DIR / "docker-compose.yml"
    data = yaml.safe_load(compose_path.read_text(encoding="utf-8"))
    services = data["services"]
    for name in ("db", "migrate", "api", "worker", "web", "caddy"):
        assert name in services, f"缺少服务 {name}"
    api_env = services["api"]["environment"]
    assert str(api_env["VV_IMPORT_WORKER"]) == "0"
    assert services["worker"]["command"] == ["python", "-m", "app.worker"]
    assert services["worker"]["depends_on"]["migrate"]["condition"] == "service_completed_successfully"
    assert "https" in services["caddy"]["profiles"]
    assert services["caddy"]["ports"]
    assert "api" in services["web"]["depends_on"]
    for volume in ("pgdata", "uploads", "runtime", "caddy_data", "caddy_config"):
        assert volume in data["volumes"]
    # 生产 API 不直接暴露公网端口；只通过 web/Caddy 反代访问。
    assert "ports" not in services["api"]
    # 媒体/素材卷由 api 与 worker 共享，导入任务的原始文件 worker 才能读取。
    assert services["api"]["volumes"] == services["worker"]["volumes"]


def test_production_env_example_has_no_real_secrets_and_uses_https_example():
    text = (PROD_DIR / ".env.example").read_text(encoding="utf-8")
    assert "change-me" in text
    assert "VV_PUBLIC_BASE_URL=https://" in text
    assert "VV_VOICE_PROVIDER=doubao" in text
    assert "XJ_LLM_API_KEY=" in text
    # 示例不应写死本机回环地址作为对外地址
    assert "VV_PUBLIC_BASE_URL=http://127.0.0.1" not in text


def test_nginx_proxies_sse_without_buffering():
    conf = (PROD_DIR / "nginx.conf").read_text(encoding="utf-8")
    assert "proxy_buffering off;" in conf
    assert "location ^~ /api/" in conf
    # /media 必须优先于静态后缀正则，否则上传图片会被当成前端静态资源返回 404
    assert "location ^~ /media/" in conf
    assert "try_files $uri $uri/ /index.html;" in conf
    assert "client_max_body_size" in conf


@pytest.mark.parametrize("filename", ["backend.Dockerfile", "frontend.Dockerfile"])
def test_dockerfiles_exist(filename):
    assert (PROD_DIR / filename).is_file()

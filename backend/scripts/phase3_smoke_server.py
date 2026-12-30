# -*- coding: utf-8 -*-
"""第三阶段浏览器冒烟用的本机服务：真实 FastAPI + 临时 SQLite，只把 LLM/ASR/TTS 换成假实现。

不要用于生产或真实验收。配合 `frontend/test/phase3-ui-check.mjs` 使用：

    # 终端 1（项目根目录）
    .venv\\Scripts\\python.exe backend\\scripts\\phase3_smoke_server.py
    # 终端 2：先 npm run build，再预览
    cd frontend && npm run preview -- --port 4174
    # 终端 3
    cd frontend
    $env:API_URL='http://127.0.0.1:8799'; $env:BASE_URL='http://127.0.0.1:4174'
    node test/phase3-ui-check.mjs

临时数据库/上传目录位于 `.runtime-temp/phase3-smoke/`（不入库）；端口可用
`PHASE3_SMOKE_PORT` 覆盖（同时把 API_URL 指到同一端口）。
"""
from __future__ import annotations

import io
import json
import math
import os
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUN = ROOT / ".runtime-temp" / "phase3-smoke"
RUN.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get("PHASE3_SMOKE_PORT") or 8799)
sys.path.insert(0, str(ROOT / "backend"))
os.environ["VV_DISABLE_DOTENV"] = "1"
for name in ("VV_DATABASE_URL", "XJ_DATABASE_URL", "XJ_LLM_API_KEY"):
    os.environ.pop(name, None)
config_path = RUN / "config.yaml"
config_path.write_text(f"""
app:
  host: "127.0.0.1"
  port: {PORT}
  secret: "smoke-secret"
  admin_user: "admin"
  admin_password: "admin"
  db_path: "{(RUN / 'smoke.db').as_posix()}"
  upload_dir: "{(RUN / 'uploads').as_posix()}"
  token_hours: 24
embedding:
  provider: "hash"
  dim: 256
retrieval:
  top_k: 5
  min_score: 0.05
chunking:
  max_chars: 500
  pair_sentences: true
  embed_title: true
llm:
  api_base: ""
  api_key: ""
  model: ""
  timeout_sec: 5
skills:
  dir: "{(ROOT / 'backend' / 'skills').as_posix()}"
  default_enabled: ["guide-persona"]
seed:
  package_dir: ""
trial:
  daily_limit: 100000
imports:
  worker_enabled: true
  poll_seconds: 0.2
  max_bytes: 20971520
asr:
  enabled: true
""", encoding="utf-8")
os.environ["XJ_CONFIG"] = str(config_path)


def wav_bytes(seconds: float = 0.4) -> bytes:
    """生成一段 440Hz 测试音 WAV，供浏览器 AudioContext 解码与口型能量分析。"""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(16000)
        frames = int(16000 * seconds)
        for i in range(frames):
            value = int(1200 * math.sin(2 * math.pi * 440 * i / 16000))
            writer.writeframesraw(value.to_bytes(2, "little", signed=True))
    return buffer.getvalue()


SAMPLE_WAV = wav_bytes()

from app.services import asr, llm, voice  # noqa: E402

DRAFT = {
    "doc_title": "冒烟测试资料",
    "doc_type": "long_doc",
    "knowledge_chunks": [
        {"title": "冒烟大佛", "content": "冒烟大佛高约八十八米，是本次冒烟导入生成的知识块内容。",
         "attraction_name": "冒烟大佛"},
    ],
    "attractions": [
        {"name": "冒烟大佛", "location": "景区中心", "core_function": "礼佛祈福",
         "culture": "佛教文化", "detail": "高约八十八米，是冒烟测试景点。",
         "highlights": "登高远眺", "performance_info": "每日 10:00 有祈福仪式，时长约 15 分钟。",
         "remark": ""},
    ],
    "performances": [
        {"attraction_name": "冒烟大佛", "show_time": "10:00", "duration_min": 15,
         "note": "每日 10:00 祈福仪式"},
    ],
}

# 只替身重计算/外部供应商：HTTP 路由、数据库、后台 worker、发布事务都是真实实现。
voice.synthesize = lambda text, item, speed=1.0, fmt=None, max_chars=300: (
    SAMPLE_WAV, "audio/wav")
asr.transcribe = lambda data, filename="": {
    "text": "灵山大佛有多高", "language": "zh", "duration_sec": 1.2, "took_ms": 20,
    "format": "wav", "bytes": len(data),
}
llm.is_configured = lambda: True
llm._settings = lambda: {
    "api_base": "http://127.0.0.1:9/v1", "api_key": "fake", "model": "smoke-model",
    "timeout": 5, "temperature": 0.2, "max_tokens": 800,
}
llm._chat = lambda settings, messages: json.dumps(DRAFT, ensure_ascii=False)

import uvicorn  # noqa: E402
from app.main import app  # noqa: E402

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")

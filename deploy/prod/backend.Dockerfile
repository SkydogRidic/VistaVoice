# VistaVoice 后端镜像：API 与独立导入 worker 共用（compose 中命令不同）。
FROM python:3.12-slim

ARG APT_MIRROR=deb.debian.org
ARG PIP_INDEX_URL=https://pypi.org/simple

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# faster-whisper（CTranslate2）运行需要 libgomp；证书用于访问外部 LLM / 豆包 / Hugging Face。
# 国内网络可在 compose build args / 环境变量里设置 APT_MIRROR=mirrors.tuna.tsinghua.edu.cn、
# PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple（默认使用官方源）。
RUN if [ "$APT_MIRROR" != "deb.debian.org" ]; then \
      sed -i "s/deb.debian.org/${APT_MIRROR}/g" /etc/apt/sources.list.d/debian.sources; \
    fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --timeout 120 --retries 5 --index-url "$PIP_INDEX_URL" -r requirements.txt

COPY backend/ ./

# SQLite 老库/演示库不进镜像；生产只用 PostgreSQL（VV_DATABASE_URL）。
RUN mkdir -p /data/uploads /data/runtime \
    && useradd --create-home --uid 10001 vistavoice \
    && chown -R vistavoice:vistavoice /data /app

ENV VV_UPLOAD_DIR=/data/uploads \
    VV_RUNTIME_DIR=/data/runtime \
    VV_HOST=0.0.0.0 \
    VV_PORT=8765

USER vistavoice
EXPOSE 8765

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8765", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]

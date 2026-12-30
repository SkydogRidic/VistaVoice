#!/usr/bin/env bash
# VistaVoice 生产数据恢复（会覆盖当前数据库与 uploads/runtime 卷，请先确认）。
# 用法（在 Linux 服务器上，deploy/prod 目录内）：
#   bash scripts/restore.sh ./backups 20261230-120000
# 会先停掉 api/worker/web，恢复数据库与文件，再重新启动；恢复期间服务不可用。
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "用法: bash scripts/restore.sh <备份目录> <时间戳，例如 20261230-120000>" >&2
  exit 1
fi
cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
. <(sed '1s/^\xEF\xBB\xBF//' ./.env | tr -d '\r')
set +a

BACKUP_DIR="$(cd "$1" && pwd)"
STAMP="$2"
PROJECT="${COMPOSE_PROJECT_NAME:-vistavoice}"
for file in "db-$STAMP.sql" "uploads-$STAMP.tar.gz" "runtime-$STAMP.tar.gz"; do
  if [ ! -f "$BACKUP_DIR/$file" ]; then
    echo "缺少备份文件: $BACKUP_DIR/$file" >&2
    exit 1
  fi
done

echo "== 停止 api/worker/web"
docker compose stop api worker web || true
docker compose up -d db

echo "== 等待数据库就绪"
for _ in $(seq 1 60); do
  if docker compose exec -T db pg_isready -U "${POSTGRES_USER:-vistavoice}" -d "${POSTGRES_DB:-vistavoice}" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "== 恢复数据库（${BACKUP_DIR}/db-$STAMP.sql）"
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-vistavoice}" -d "${POSTGRES_DB:-vistavoice}" \
  < "$BACKUP_DIR/db-$STAMP.sql"

echo "== 恢复 uploads 卷"
docker run --rm -v "${PROJECT}_uploads:/to" -v "$BACKUP_DIR:/from:ro" alpine:3.20 \
  sh -lc 'rm -rf /to/* && tar xzf "/from/uploads-'"$STAMP"'.tar.gz" -C /to'

echo "== 恢复 runtime 卷"
docker run --rm -v "${PROJECT}_runtime:/to" -v "$BACKUP_DIR:/from:ro" alpine:3.20 \
  sh -lc 'rm -rf /to/* && tar xzf "/from/runtime-'"$STAMP"'.tar.gz" -C /to'

echo "== 重新启动服务"
docker compose up -d
docker compose ps
echo "恢复完成；请检查 http://127.0.0.1:${WEB_PORT:-8080}/health 与管理员登录。"

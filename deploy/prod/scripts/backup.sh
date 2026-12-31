#!/usr/bin/env bash
# VistaVoice 生产数据备份：PostgreSQL + uploads（原始资料/背景图）+ runtime（运行时模型/语音设置）。
# 用法（在 Linux 服务器上，deploy/prod 目录内）：
#   bash scripts/backup.sh [备份目录，默认 ./backups]
# 建议配合 cron 每日执行；默认保留最近 14 份（可用 BACKUP_KEEP 调整）。
set -euo pipefail

cd "$(dirname "$0")/.."
set -a
# shellcheck disable=SC1091
# 兼容 Windows 编辑器可能写入的 UTF-8 BOM 与 CRLF
. <(sed '1s/^\xEF\xBB\xBF//' ./.env | tr -d '\r')
set +a

BACKUP_DIR="${1:-./backups}"
KEEP="${BACKUP_KEEP:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
PROJECT="${COMPOSE_PROJECT_NAME:-vistavoice}"
mkdir -p "$BACKUP_DIR"

echo "== 备份数据库 ${POSTGRES_DB:-vistavoice} -> $BACKUP_DIR/db-$STAMP.sql"
docker compose exec -T db pg_dump --clean --if-exists --no-owner \
  -U "${POSTGRES_USER:-vistavoice}" "${POSTGRES_DB:-vistavoice}" > "$BACKUP_DIR/db-$STAMP.sql"

echo "== 备份 uploads 卷"
docker run --rm -v "${PROJECT}_uploads:/from:ro" -v "$(cd "$BACKUP_DIR" && pwd):/to" alpine:3.20 \
  tar czf "/to/uploads-$STAMP.tar.gz" -C /from .

echo "== 备份 runtime 卷"
docker run --rm -v "${PROJECT}_runtime:/from:ro" -v "$(cd "$BACKUP_DIR" && pwd):/to" alpine:3.20 \
  tar czf "/to/runtime-$STAMP.tar.gz" -C /from .

# 备份 .env（含密钥，务必妥善保管并限制访问权限）
cp .env "$BACKUP_DIR/env-$STAMP.bak"
chmod 600 "$BACKUP_DIR/env-$STAMP.bak"

# 只保留最近 KEEP 份数据库备份（按文件名时间戳排序）
ls -1t "$BACKUP_DIR"/db-*.sql 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do
  old_stamp="$(basename "$old" .sql | sed 's/^db-//')"
  rm -f "$old" "$BACKUP_DIR/uploads-$old_stamp.tar.gz" "$BACKUP_DIR/runtime-$old_stamp.tar.gz" "$BACKUP_DIR/env-$old_stamp.bak"
done

echo "备份完成：$BACKUP_DIR（时间戳 $STAMP）"

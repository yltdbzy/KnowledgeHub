#!/usr/bin/env bash
# KnowledgeHub 数据库备份脚本
# 用法：SUPABASE_DB_URL='postgresql://...' BACKUP_DIR=/opt/knowledgehub/backups ./scripts/backup.sh
# 建议 cron：0 3 * * * SUPABASE_DB_URL=... BACKUP_DIR=... /opt/knowledgehub/scripts/backup.sh >> /var/log/knowledgehub-backup.log 2>&1
set -euo pipefail

: "${SUPABASE_DB_URL:?请先设置 SUPABASE_DB_URL（Supabase 连接串，建议用 Session pooler）}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILE="$BACKUP_DIR/knowledgehub-$STAMP.dump"

command -v pg_dump >/dev/null 2>&1 || { echo "缺少 pg_dump，请安装 postgresql-client" >&2; exit 1; }

mkdir -p "$BACKUP_DIR"

echo "[backup] 开始：$STAMP"
pg_dump "$SUPABASE_DB_URL" --no-owner --no-privileges --format=custom --file="$FILE"

if [ ! -s "$FILE" ]; then
  echo "[backup] 失败：备份文件为空" >&2
  exit 1
fi

chmod 600 "$FILE"
SIZE=$(wc -c < "$FILE")
echo "[backup] 完成：$FILE（$SIZE 字节）"

# 清理超过保留期的备份
find "$BACKUP_DIR" -maxdepth 1 -name 'knowledgehub-*.dump' -type f -mtime "+$KEEP_DAYS" -delete 2>/dev/null || true

# 恢复演练提示（不自动执行，避免误连生产库）
echo "[backup] 恢复演练：createdb kh_restore && pg_restore -d kh_restore \"$FILE\""

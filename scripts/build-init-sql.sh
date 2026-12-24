#!/usr/bin/env bash
# 把 supabase/migrations/*.sql 按文件名顺序拼接成 database/init.sql
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/database/init.sql"

{
  echo "-- KnowledgeHub 数据库初始化脚本"
  echo "-- 由 scripts/build-init-sql.sh 从 supabase/migrations/*.sql 生成，请勿手工编辑"
  echo "-- 生成时间：$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  echo
  for file in "$ROOT"/supabase/migrations/*.sql; do
    echo "-- ========================================================================="
    echo "-- 来源：supabase/migrations/$(basename "$file")"
    echo "-- ========================================================================="
    cat "$file"
    echo
  done
} > "$OUT"

echo "已生成 $OUT"

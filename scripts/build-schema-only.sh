#!/usr/bin/env bash
# 生成「全新库」初始化脚本：全部 schema，但跳过依赖演示账号的两个 setup_account 与演示文章种子
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/database/init-schema-only.sql"

{
  echo "-- KnowledgeHub 全新库初始化（不含演示账号与演示文章）"
  echo "-- 由 scripts/build-schema-only.sh 从 supabase/migrations/*.sql 生成，请勿手工编辑"
  echo "-- 生成时间：$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  echo
  echo "begin;"

  for file in $(ls "$ROOT"/supabase/migrations/*.sql | sort); do
    case "$file" in
      *setup_account_bd1ec8d3cb08*|*setup_account_67d713e2a472*|*seed_demo_articles*) continue ;;
    esac
    echo
    echo "-- ==== 来源：supabase/migrations/$(basename "$file") ===="
    cat "$file"
  done

  cat <<'SQL'

-- ==== 数据 API 授权（等价于控制台「自动授予新表的 API 访问权限」）====
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
alter default privileges in schema public grant select on tables to anon;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to anon, authenticated;

commit;
SQL
} > "$OUT"

echo "已生成 $OUT"

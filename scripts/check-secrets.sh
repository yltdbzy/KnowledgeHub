#!/usr/bin/env bash
# 提交前自检：拦截明显的密钥与凭据进入仓库
# 用法：bash scripts/check-secrets.sh        检查暂存区
#       bash scripts/check-secrets.sh --all  检查全部已跟踪文件
set -uo pipefail

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "当前目录不是 git 仓库，跳过检查。"
  exit 0
fi

arg="${1:-}"
if [ "$arg" = "--all" ]; then
  files=$(git ls-files)
else
  files=$(git diff --cached --name-only --diff-filter=ACM)
fi

if [ -z "$files" ]; then
  echo "没有待提交文件。"
  exit 0
fi

bad=0

# 1) 按文件名拦截
while IFS= read -r f; do
  [ -z "$f" ] && continue
  case "$f" in
    .env|.env.local|*.pem|*.key|*.pfx|tasks/*)
      echo "✗ 不该提交的文件：$f"
      bad=1
      ;;
  esac
done <<< "$files"

# 2) 按内容拦截（跳过示例、文档、锁文件，以及本脚本自身的词表）
for p in 'sb_secret_' 'service_role' 'BEGIN PRIVATE KEY' 'sk-[A-Za-z0-9_-]{20,}'; do
  hits=$(grep -I -l -E --exclude='*.example' --exclude='*.md' --exclude='package-lock.json' --exclude='pnpm-lock.yaml' --exclude='check-secrets.sh' -e "$p" $files 2>/dev/null)
  if [ -n "$hits" ]; then
    echo "✗ 文件内容命中敏感串 [$p]："
    echo "$hits" | sed 's/^/    /'
    bad=1
  fi
done

if [ "$bad" -eq 0 ]; then
  echo "✓ 未发现明显的密钥或凭据，可以提交。"
else
  echo ""
  echo "修复建议：把上述文件移出版本控制（git rm --cached），或把值改成占位符。"
  exit 1
fi

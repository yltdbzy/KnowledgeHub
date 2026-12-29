# 部署说明（Linux）

本文对应路线图「阶段 7：Linux 部署与工程化」。应用是 Vite 构建的单页前端，数据与认证由 Supabase 承担；
因此部署 = 静态产物 + Nginx + Supabase 迁移，而不需要自建 Python 后端。

## 1. 准备

- 一台 Linux 服务器（Ubuntu 22.04 / Debian 12 均可），具备 sudo 权限
- 已安装 Docker 24+ 与 Docker Compose v2（`docker compose version` 可用）
- 一个 Supabase 项目（已有项目可直接复用）
- 域名与 DNS 解析（可选，但 HTTPS 必须用域名）

## 2. 初始化数据库

在 Supabase 控制台的 SQL Editor 按文件名顺序执行 `supabase/migrations/` 下的脚本：

1. `20261223130251_init_knowledgehub.sql`
2. `20261223130313_setup_account_bd1ec8d3cb08.sql`
3. `20261223130320_setup_account_67d713e2a472.sql`
4. `20261223130357_seed_demo_articles.sql`
5. `20261223130635_harden_view_rpc.sql`
6. `20261223132205_admin_console_guest_views.sql`
7. `20261223132452_fix_guest_view_uid.sql`
8. `20261224100000_roadmap_phase2_to_8.sql` ← 评论回复 / 举报 / 操作日志 / 封面 / 统计 / covers 存储桶
9. `20261224120000_article_revisions.sql` ← 文章版本历史、自动留档触发器、回滚函数
10. `20261224160000_allow_cover_url.sql` ← 修复封面被守卫触发器重置
11. `20261228100000_ai_review_comment.sql` ← AI 点评（is_ai、user_id 可空、post_ai_comment）
12. `20261228120000_ai_review_ops.sql` ← 点评开关、删除函数、AI 配额、统计口径
13. `20261228140000_acceptance_fixes.sql` ← 验收修复（字段白名单、AI 唯一索引、禁用账号阻断、标签事务）

已存在旧库时按顺序补齐**尚未执行**的脚本即可（全部幂等，重复执行无副作用）。执行前建议先在测试项目验证一遍。

> `database/init.sql` 是把上述脚本按顺序拼接成的单一文件，可在全新 PostgreSQL 上一次执行；
> 它由迁移文件生成，改动请始终落在 `supabase/migrations/`。

## 3. 配置环境变量

```bash
cd /opt/knowledgehub
cp .env.example .env
vi .env            # 填入 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
```

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | 是 | Supabase 项目地址 |
| `VITE_SUPABASE_ANON_KEY` | 是 | anon key（可公开，但仍受 RLS 限制） |
| `VITE_AI_BASE_URL` | 否 | OpenAI 兼容接口地址，如 `https://api.openai.com/v1` |
| `VITE_AI_API_KEY` | 否 | **会进入前端产物，禁止用于公开部署**，见下方警告 |
| `VITE_AI_PROXY_URL` | 否（生产推荐） | 服务端代理地址（`ai-proxy` Edge Function），配置后前端不持有 Key |
| `VITE_AI_MODEL` | 否 | 对话模型名 |
| `VITE_AI_EMBEDDING_MODEL` | 否 | 向量模型名，用于语义重排 |
| `VITE_AI_TOP_K` | 否 | 每次回答携带的片段数，默认 5 |

这些值在构建期被内联进 JS，改完必须重新构建镜像。

> **安全警告：`VITE_AI_API_KEY` 会进入前端构建产物，禁止用于公开部署。**
>
> 所有 `VITE_*` 变量都在构建期被内联进 JS。配置了 `VITE_AI_API_KEY` 的镜像或安装包，任何人都能从浏览器资源或 `app.asar` 中直接取出明文 Key 与接口地址，等同于公开泄露。
>
> - 该变量只适用于**个人本地开发**或**受控的本地构建**（自己电脑上的 `npm run dev`、自用桌面安装包），不适合同一构建对外提供服务。
> - 生产/公网环境请使用**服务端代理**：部署 `ai-proxy` Edge Function，用 `supabase secrets set AI_API_KEY=…` 保存密钥，前端只配置 `VITE_AI_PROXY_URL`，构建产物中不出现任何模型 Key。
> - 若曾用 Key 构建并对外发布过，应视为密钥已泄露：立即在服务商后台轮换 Key，再重新构建部署。
> - 发布前自检：`grep -rIl "bigmodel\|sk-" dist/` 无命中；桌面版可 `npx asar list desktop/release/win-unpacked/resources/app.asar | head` 确认没有异常文件。

## 4. 用 Docker Compose 部署

```bash
docker compose build
docker compose up -d
docker compose ps          # STATUS 应为 healthy
curl -fsS http://127.0.0.1:8080/healthz   # 返回 ok
```

默认映射宿主机 8080 端口，可用 `WEB_PORT=80` 覆盖。容器内 Nginx 配置见 `deploy/nginx.conf`：
SPA 路由回落、静态资源长缓存、`/healthz` 健康检查、基础安全响应头与 gzip。

更新版本：

```bash
git pull && docker compose build && docker compose up -d
```

## 5. Nginx 反向代理与 HTTPS

宿主机 Nginx（或 Caddy）负责 TLS，容器只提供 HTTP：

```nginx
server {
    listen 443 ssl http2;
    server_name knowledgehub.example.com;

    ssl_certificate     /etc/letsencrypt/live/knowledgehub.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/knowledgehub.example.com/privkey.pem;

    client_max_body_size 8m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name knowledgehub.example.com;
    return 301 https://$host$request_uri;
}
```

证书用 certbot 申请：`sudo certbot --nginx -d knowledgehub.example.com`，续期由 `certbot.timer` 自动完成。

## 6. 数据库备份与恢复

Supabase 付费计划自带每日备份；免费计划建议自行导出：

```bash
# 备份（在能访问数据库的机器上执行，密码从控制台复制）
pg_dump "postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres" \
  --no-owner --no-privileges -Fc -f backup-$(date +%F).dump

# 每月至少做一次恢复演练
pg_restore --clean --no-owner -d "postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres" backup-2026-12-01.dump
```

建议用 cron 每天 03:00 备份并保留 14 天：

```cron
0 3 * * * SUPABASE_DB_URL='postgresql://...' BACKUP_DIR=/opt/knowledgehub/backups /opt/knowledgehub/scripts/backup.sh >> /var/log/knowledgehub-backup.log 2>&1
```

`scripts/backup.sh` 已随仓库提供：检查 `pg_dump` 是否可用、生成带日期的自定义格式备份、校验非空、权限 600、默认保留 14 天，并打印恢复演练命令。

> 备份文件包含用户数据，权限设为 600，并异地保存一份。

## 7. 日志与排障

- 容器日志：`docker compose logs -f --tail=200 web`
- 访问日志：容器内 `/var/log/nginx/access.log`，可按需挂载到宿主机
- 前端错误：配置 `VITE_SENTRY_DSN` 后自动上报
- 常见问题
  - 页面 404：确认 `deploy/nginx.conf` 的 `try_files ... /index.html` 未被覆盖
  - 登录失败：检查 `VITE_SUPABASE_URL` 是否指向正确项目，以及账号是否被管理员禁用
  - 封面/评论回复报错：多为未执行第 8 个迁移，检查列 `cover_url`、`parent_id` 是否存在

## 8. 自动化（CI/CD）

`.github/workflows/ci.yml` 在 push / PR 时依次执行：安装依赖 → 类型检查 → 单元测试 → 生产构建。
把 Supabase 与 AI 相关变量写入仓库 Secrets，即可在 CI 中完成同样的构建。

自动部署可在 CI 末尾追加 SSH 步骤：

```yaml
- name: Deploy
  if: github.ref == 'refs/heads/main'
  run: |
    ssh "$DEPLOY_HOST" 'cd /opt/knowledgehub && git pull && docker compose build && docker compose up -d'
```

## 9. 不使用 Docker 的部署方式

```bash
npm ci
npm run build                 # 产物在 dist/
sudo rsync -a --delete dist/ /var/www/knowledgehub/
```

然后把上面第 5 节的 Nginx 配置中 `proxy_pass` 换成 `root /var/www/knowledgehub; try_files $uri $uri/ /index.html;`。

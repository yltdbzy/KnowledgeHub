# KnowledgeHub · 个人知识管理平台

KnowledgeHub 是一个面向个人学习与知识沉淀的知识管理平台：用 Markdown 写作，按分类与标签归档，
支持草稿与发布、点赞收藏评论、关键词与条件搜索、管理员内容治理，并在最新版本加入 **AI 智能问答（RAG）**。

工程按《KnowledgeHub 项目开发路线图》8 个阶段持续完善，当前版本的实现状态见 [docs/roadmap-alignment.md](docs/roadmap-alignment.md)。

## 功能概览

**内容**
- Markdown 编辑与实时预览，标题/摘要/分类/多标签/封面
- 草稿箱与发布，作者可编辑删除自己的文章
- 文章详情：封面、正文渲染、标签、阅读量、相关阅读推荐

**互动**
- 点赞、收藏、评论，以及**两级评论回复**（顶层评论分页加载，回复随父批量取）
- 举报文章或评论，管理员在后台处置（隐藏评论 / 下架文章 / 忽略）
- 作者公开主页（`/authors/:id`），展示简介与已发布文章

**检索与浏览**
- 关键词检索标题、摘要、正文，命中词高亮
- 分类、标签、作者组合筛选，时间/热度排序，分页
- 分类目录 `/topics`、分类详情 `/categories/:id`、标签详情 `/tags/:id`
- 首页最新/热门榜单、平台统计（用户、文章、评论、点赞、阅读、待处理举报）

**AI（阶段 8）**
- `/ai` 智能问答：BM25 检索 + 可选向量重排 + 可选大模型生成，回答附来源与原文片段
- 编辑页 AI 助手：生成摘要、标题候选、标签推荐
- **自动点评机器人**：文章发布后以「AI 助手」身份留一条读者视角点评（概括 + 亮点 + 建议），同一篇只留一条，作者可在文章页「移除点评」，设置页可整体关闭
- 未配置模型时自动退化为检索摘录与关键词规则，界面明确标注，不伪造生成结果
- 公开部署可选服务端代理：`VITE_AI_PROXY_URL` 指向仓库内置的 Edge Function，浏览器不再持有 key，按登录用户每日限次

**效率与连接**
- 命令面板 `⌘K / Ctrl+K`：搜文章、跳页面，键盘上下选择
- 文章目录与阅读进度：正文标题自动生成锚点，滚动时高亮当前章节
- 双向链接：正文写 `[[标题]]` 即可互相引用，详情页展示「被这些文章引用」的反向链接；`/wiki/标题` 负责解析，找不到可一键创建
- 导入导出 `/import`：批量导入 Markdown（解析 front matter 的标题/标签/分类，统一存草稿），一键导出 JSON 或 Markdown 合集
- 版本历史：每次保存自动留档最近 20 版，可预览并回滚（回滚前也会留档）
- 通知中心 `/notifications`：汇总我的文章收到的新评论与他人对我评论的回复，未读状态本地保存

**管理后台**
- 用户：搜索、禁用/启用、调整角色
- 文章：按状态/分类筛选、下架与恢复
- 评论：搜索、隐藏/恢复、删除
- 分类：新增、改名、删除
- 举报：按状态处理，处置动作联动内容状态
- 操作日志：记录角色调整、账号禁用、文章下架、评论隐藏、举报处理的操作者与时间

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端 | Vite 8 + React 18 + TypeScript |
| UI | Tailwind CSS + shadcn/ui |
| 数据与认证 | Supabase（PostgreSQL + PostgREST + Auth + Storage，行级权限 RLS） |
| 检索 | 自实现 BM25（`src/lib/retrieval.ts`），可选向量重排 |
| 测试 | Vitest（纯函数单元测试） |
| 部署 | Docker 多阶段构建 + Nginx，GitHub Actions CI |

## 快速开始

环境要求：Node.js ≥ 20.19（建议 22），npm ≥ 10。

```bash
npm ci
cp .env.example .env      # 填入自己的 Supabase 地址与 anon key（已有 .env.local 时可跳过）
npm run dev
```

打开 <http://127.0.0.1:5173/>。

常用命令：

```bash
npm run dev        # 开发服务器
npm run build      # 生产构建，产物在 dist/
npm run preview    # 预览构建产物
npm run typecheck  # TypeScript 类型检查
npm test           # 单元测试（检索算法与工具函数）
npm run lint       # 平台原有 lint（依赖 bash，请在 Git Bash / WSL 中运行）
```

## 数据库

迁移脚本在 `supabase/migrations/`，按文件名顺序执行；`database/init.sql` 是拼接后的整库初始化脚本：

```bash
bash scripts/build-init-sql.sh   # 重新生成 database/init.sql
```

**本版本新增的迁移**：`20261224100000_roadmap_phase2_to_8.sql`，包含

- `articles.cover_url` 封面
- `comments.parent_id`（两级回复）、`comments.is_hidden`（审核隐藏）与可见性策略
- `reports` 举报表与 `submit_report` / `admin_handle_report` 函数
- `operation_logs` 操作日志，管理员动作自动落库
- `platform_overview` / `public_profile` / `list_public_authors` 统计与公开资料函数
- `covers` 存储桶与上传策略

**第二个新增迁移**：`20261224120000_article_revisions.sql`

- `article_revisions` 版本历史表与自动留档触发器（保留最近 20 版）
- `restore_article_revision` 回滚函数（作者本人或管理员可调用，回滚前的当前内容也会留档）
- 管理员回滚动作写入 `operation_logs`

**后续迁移（按文件名顺序，均为幂等，可重复执行）**

- `20261224160000_allow_cover_url.sql`：修复封面被守卫触发器重置
- `20261228100000_ai_review_comment.sql`：评论 `is_ai`、`user_id` 可空、`post_ai_comment` 函数
- `20261228120000_ai_review_ops.sql`：`profiles.ai_review_enabled`、`delete_ai_comment`、`ai_usage` + `consume_ai_quota`、`platform_overview` 统计排除 AI 点评

> 在已有库上**必须按顺序执行这些迁移**，否则封面、评论回复、举报、日志、统计、版本历史、AI 点评相关功能会提示失败；
> 未执行的迁移对应功能会自动降级（只读或跳过），不影响其余部分。

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | 是 | Supabase 项目地址 |
| `VITE_SUPABASE_ANON_KEY` | 是 | anon key，受 RLS 约束 |
| `VITE_SENTRY_DSN` | 否 | 前端错误上报 |
| `VITE_AI_BASE_URL` | 否 | OpenAI 兼容接口地址 |
| `VITE_AI_API_KEY` | 否 | 接口密钥（**会被打包进前端**，生产建议走代理） |
| `VITE_AI_MODEL` | 否 | 对话模型 |
| `VITE_AI_EMBEDDING_MODEL` | 否 | 向量模型，启用语义重排 |
| `VITE_AI_TOP_K` | 否 | 回答携带片段数，默认 5 |
| `VITE_AI_PROXY_URL` | 否 | Edge Function 代理地址；配置后浏览器不含 key，按登录用户每日限次 |
| `VITE_TURNSTILE_SITE_KEY` | 否 | Cloudflare Turnstile site key；配置后注册需人机验证 |

AI 部分的行为、接口约定与扩展方式见 [docs/ai-setup.md](docs/ai-setup.md)。

## AI 配置（可选，三条路线）

三条路线都不用改代码，只填 `.env`（或本机的 `.env.local`，优先级更高）三行：

| 路线 | 填什么 | 说明 |
| --- | --- | --- |
| 云端免费接口 | `VITE_AI_BASE_URL=https://open.bigmodel.cn/api/paas/v4`<br>`VITE_AI_API_KEY=你的key`<br>`VITE_AI_MODEL=glm-4-flash` | 智谱 GLM-4-Flash 注册即免费；注意 `glm-4-flashx` 是要收费的 |
| 本地 Ollama | `VITE_AI_BASE_URL=http://127.0.0.1:11434/v1`<br>`VITE_AI_API_KEY=ollama`<br>`VITE_AI_MODEL=qwen2.5:3b` | 模型跑在本机，不联网不花钱，但只有本机能用 |
| 不配置 | 全部留空 | 走 BM25 检索摘录，零成本零风险 |

改完重启 `npm run dev` 生效。

**降级保证**：模型超时（60 秒）、限流或报错时，页面自动退回检索摘录并提示原因，不会白屏。

## 安全提示

- `VITE_*` 变量会**打包进前端 JS**，公开部署时任何人都能读到其中的 key。本机自用无妨；公网请加服务端代理，并在代理里做登录校验与限次。
- 提交前自检：`bash scripts/check-secrets.sh`（检查暂存区），或加 `--all` 检查全部已跟踪文件。
- `.env`、`.env.local`、`tasks/` 已在 `.gitignore` 中。**用 Git 命令行提交**，不要用网页拖拽上传——网页上传会绕开 `.gitignore`。

## 部署

```bash
cp .env.example .env && vi .env
docker compose build && docker compose up -d
curl -fsS http://127.0.0.1:8080/healthz
```

完整的 Linux 部署、HTTPS、备份恢复、日志与 CI/CD 说明见 [docs/deployment.md](docs/deployment.md)。

## 目录结构

```text
src/
  components/       # 页面组件、布局、shadcn/ui
  contexts/         # 登录态
  db/               # Supabase 客户端
  hooks/  lib/      # hooks、Markdown 渲染、检索算法、工具函数
  pages/            # 业务页面（含 /topics、/categories、/tags、/authors、/ai）
  services/         # 数据访问层（api.ts）与 AI 服务（ai.ts）
  types/            # 数据库与业务类型
supabase/migrations/ # 数据库迁移（按顺序执行）
database/            # 拼接后的整库初始化脚本
deploy/              # Nginx 配置
docs/                # 需求、设计、部署、AI、路线图对照
scripts/             # 辅助脚本
```

## 首次使用

1. 打开 `/login` 切到「注册」，用户名只填前缀（系统自动补 `@miaoda.com`），密码至少 6 位；
2. 用该账号登录后即可写文章、评论、收藏；
3. 需要管理后台时，在 Supabase SQL Editor 里把该账号提为管理员：

```sql
update public.profiles set role = 'admin' where username = '你的用户名';
```

> 注册后若提示邮箱待验证，去 Supabase → Authentication → Providers → Email，关闭「Confirm email」。

## 已知限制

- `vitest.config.ts` 保留平台原有的浏览器测试配置（依赖 `/usr/bin/chromium`）；本仓库的单元测试走 `vitest.node.config.ts`，不依赖浏览器。
- 路由已全部改为 `React.lazy` 懒加载，但 React/Radix/Supabase 仍在主包内（约 644 kB，gzip 198 kB），构建时会有 chunk 体积提示；如需进一步拆分可在 Vite 8 的 `build.rolldownOptions.output.codeSplitting` 中配置分组。
- `npm run lint` 沿用平台 `devkit-lint`，内部调用 bash，Windows 的 PowerShell/CMD 中可能报 `spawnSync bash ENOENT`，请在 Git Bash 或 WSL 中执行。
- AI 语料上限 400 篇已发布文章；PDF 等长文档入库、多轮对话尚未实现，扩展路径见 `docs/ai-setup.md`。
- 前端直连 Supabase，权限由 RLS 保证；如需更强的接口层控制（限流、审计、密钥保护），可按 `docs/roadmap-alignment.md` 的路径迁移到自有后端。
- AI 语料在浏览器内存缓存 5 分钟；模型请求超时 60 秒后自动降级为检索摘录。

## 许可证

[MIT](LICENSE)

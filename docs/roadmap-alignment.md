# 与《项目开发路线图》的对照说明

本文件把路线图的 8 个阶段逐项映射到当前工程的实际实现，便于验收与后续迭代。

## 一、总体说明

路线图建议 `FastAPI + MySQL + Vue 3`。当前仓库是已经可运行的前端工程（`Vite + React + TypeScript + Supabase`），
数据库、认证、行级权限、存储已在 Supabase 侧落地。本次按「保留可运行技术栈、逐项补齐路线图功能」的方式完善，
没有推倒重写；若后续要做 Python 后端练习，可按文末「迁移到 FastAPI + MySQL」的路径逐步替换，前端页面与交互无需重做。

## 二、阶段对照

| 阶段 | 路线图要求 | 当前实现 | 关键文件 |
| --- | --- | --- | --- |
| 1 项目基础建设 | 目录结构、数据库脚本、Git、文档 | `backend` 对应 Supabase（SQL 迁移即后端定义）；目录含 `src/components/pages/services/types`、`supabase/migrations`、`database/init.sql`、`docs`；README 说明用途与运行方式 | `README.md`、`database/`、`docs/` |
| 2 用户系统 | 注册、登录、密码哈希、认证、角色、账号状态、改密 | Supabase Auth 负责注册/登录/哈希；`profiles` 存用户名、简介、角色、禁用状态；`AuthContext` 统一登录态；个人主页可改简介与密码；禁用账号登录即被拒 | `src/contexts/AuthContext.tsx`、`src/pages/AuthPage.tsx`、`src/pages/ProfilePage.tsx` |
| 3 核心知识管理 | 文章 CRUD、Markdown、分类、标签、草稿、封面、作者与时间 | 文章编辑页支持 Markdown 编辑/预览、分类单选、标签多选与新建、草稿与发布；本次新增**封面图**（外链或 Supabase Storage 上传）与详情页封面展示 | `src/pages/ArticleEditorPage.tsx`、`src/pages/ArticleDetailPage.tsx` |
| 4 互动与内容管理 | 点赞、收藏、评论、**评论回复**、浏览量、用户主页、后台、**操作日志**、**举报**、内容审核 | 点赞/收藏/评论/浏览量已有；本次新增**两级评论回复**、**举报提交与后台处理**、**举报成立后隐藏评论或下架文章**、**管理员操作日志**（角色调整、禁用账号、下架文章、隐藏评论、处理举报均自动记日志）、**作者公开主页** | `src/pages/ArticleDetailPage.tsx`、`src/pages/AdminPage.tsx`、`src/pages/AuthorPage.tsx`、迁移文件 |
| 5 搜索与数据处理 | 关键词、分类、标签、**作者筛选**、时间/热度排序、分页、组合查询、统计、热门推荐 | 关键词（标题/摘要/正文）、分类、标签、排序、分页、组合筛选已有；本次新增**作者筛选**（下拉来自 `list_public_authors`）、**平台统计**（用户/文章/评论/点赞/收藏/阅读/待处理举报）、首页累计阅读与后端数据总览、详情页**相关阅读**推荐 | `src/components/article/ArticleBrowser.tsx`、`src/pages/HomePage.tsx`、`src/services/api.ts` |
| 6 前端与完整 Web 应用 | 首页、注册、登录、个人主页、知识列表、详情、编辑、**分类页**、**标签页**、搜索、收藏、后台 | 全部页面具备；本次新增**分类目录页**（`/topics`）、**分类详情**、**标签详情**、**作者主页**，导航与首页入口同步更新 | `src/pages/TopicsPage.tsx`、`CategoryPage.tsx`、`TagPage.tsx`、`AuthorPage.tsx`、`src/routes.tsx` |
| 7 Linux 部署与工程化 | 环境、Nginx、Docker、备份、日志、HTTPS、CI/CD | 新增多阶段 `Dockerfile`、`deploy/nginx.conf`（SPA 回落、缓存、健康检查、安全头）、`docker-compose.yml`、GitHub Actions CI、部署/备份/HTTPS/日志文档 | `Dockerfile`、`deploy/`、`docker-compose.yml`、`.github/workflows/ci.yml`、`docs/deployment.md` |
| 8 AI 智能知识库 | AI 对话、总结、标题、标签、语义检索、文档解析、切分、向量、RAG、来源引用、多轮 | 新增**智能问答页**（`/ai`）：BM25 检索 + 可选向量重排 + 可选大模型生成 + **来源引用**与原文片段；编辑页新增**AI 摘要 / 标题建议 / 标签推荐**；检索与生成分离、无证据不编造 | `src/pages/AiAssistantPage.tsx`、`src/services/ai.ts`、`src/lib/retrieval.ts`、`docs/ai-setup.md` |

## 三、与路线图的差异（有意为之）

1. **后端语言**：路线图用 FastAPI + MySQL 练习后端；当前工程以 Supabase（PostgreSQL + PostgREST + RLS）承担同等职责，
   业务规则用 SQL 迁移表达，权限用 RLS + `security definer` 函数表达。这满足「接口、校验、权限、审计」的功能要求，
   但若课程/作业明确要求 Python 代码，需要按下一节迁移。
2. **Redis / Elasticsearch**：当前数据量下 PostgREST 的索引与分页足够，未引入缓存与外部搜索引擎（路线图也建议按需再上）。
3. **向量库**：AI 部分的向量在请求时现算用于重排，未建设独立向量库；文档切分以文章为粒度、按段落截取片段。
   若要做长文档（PDF）入库，需补「上传 → 解析 → 切分 → 向量持久化」链路，见 `docs/ai-setup.md` 的扩展说明。
4. **举报与审核**：实现了举报、处置与日志闭环，未做敏感词自动审核与人工复核队列。

## 四、第二轮增量（2026-12-24）

在第一轮补齐 8 个阶段之后，第二轮按「个人知识管理的实际使用频率」补了一组效率与连接能力：

| 新增能力 | 解决的痛点 | 对应阶段 | 关键文件 |
| --- | --- | --- | --- |
| 命令面板（⌘K / Ctrl+K） | 内容变多后逐层点导航太慢 | 阶段 6 页面体验 | `src/components/common/CommandPalette.tsx` |
| 文章目录 + 阅读进度 | 长文无法定位、不知道读到哪 | 阶段 6 阅读体验 | `src/lib/toc.ts`、`src/components/article/ArticleToc.tsx`、`src/hooks/useReadingProgress.ts` |
| 双向链接 `[[标题]]` + 反向链接 | 笔记之间只能靠分类/标签关联，缺少网状结构 | 阶段 3 知识组织 | `src/pages/WikiPage.tsx`、`src/lib/markdown.ts`、`listBacklinks` |
| Markdown 批量导入 / 数据导出 | 已有笔记迁不进来、也没有备份出口 | 阶段 3 内容管理 | `src/lib/importer.ts`、`src/lib/export.ts`、`src/pages/ImportPage.tsx` |
| 文章版本历史与回滚 | 改坏了正文无法恢复 | 阶段 3 内容管理 | `supabase/migrations/20261224120000_article_revisions.sql` |
| 通知中心 | 评论/回复散落在各篇文章里，容易漏读 | 阶段 4 互动 | `src/pages/NotificationsPage.tsx`、`getMyNotifications` |
| 路由懒加载 | 首屏一次加载全部页面代码 | 阶段 6 性能 | `src/routes.tsx` |

设计取舍：

1. 通知中心不新建表、不发邮件，按「我的文章的新评论 + 对我评论的回复」实时聚合，已读状态存在浏览器本地，避免为提醒引入消息队列。
2. 双向链接不做独立图谱存储，靠标题匹配 + `content ILIKE` 反查；规模变大后可换成 `links` 表 + 定时解析。
3. 导入只创建草稿，且分类只匹配已有分类，不擅自新建，避免一次导入污染目录。
4. 版本历史由数据库触发器留档，客户端无法伪造；回滚函数校验作者身份，回滚前的状态也会留档，形成可逆操作。

## 五、迁移到 FastAPI + MySQL 的路径（可选）

1. 用 `database/init.sql` 作为 MySQL 目标结构的起点（需把 `uuid`、`timestamptz`、`jsonb`、RLS 改写为 MySQL 等价物）。
2. 按 `src/services/api.ts` 的函数清单逐个实现 REST 接口：文章、评论、标签、收藏、举报、统计、公开资料。
3. 认证换成 JWT：登录返回 token，前端 `AuthContext` 改为保存 token 并在请求头携带。
4. 前端把 `services/api.ts` 里的 `supabase.from(...)` 换成 `fetch` 调用，页面与组件无需改动。
5. 第 8 阶段的检索与 RAG 可保留 `src/lib/retrieval.ts` 的算法，把语料加载改成后端接口。

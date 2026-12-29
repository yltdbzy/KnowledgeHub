# AI-02 第二轮补充审查（2026-12-29）

> 仅审查与设计，未改代码、未动数据库、未推送。上一版：`docs/ai-02-readiness-20261229.md`；本文件对其中「测试环境、权限、代码块、版本并发、SQL 草案」做修订，冲突处以本文件为准。

## 摘要

1. **PGlite 不足以保证 HNSW 验证**：本机实测 PGlite 0.6.4 不含 `vector` 扩展（`create extension vector` 报 not available），但角色/RLS 可真实模拟（见下）。结论：PGlite 做「SQL 语法 + 函数逻辑 + RLS 条件」的干跑，pgvector/HNSW 必须用带 pgvector 的真实 PostgreSQL 或 Supabase 本地栈。
2. **权限一致性**：`chunk.user_id` 不能作为授权依据；一律 join `articles.author_id`。写入全部收回，只保留 definer 函数入口，从根上消除伪造 user_id 的路径。
3. **代码块**：普通文本按标题/段落切；代码围栏整块保留；超长围栏按空行/语句边界拆并保留围栏；单行超长才硬切并标记；仍超限则整篇失败并给出可重试原因，不静默丢内容。
4. **版本并发**：用「租约」而非长事务锁；切换走单事务 finalize；检索可见性只看 `completed + 当前 version`，任何中间态天然不可见。

## 问题 1：数据库测试环境

### 1.1 实测（本机临时目录，PGlite 0.6.4，未接触任何真实库）

| 测试 | 结果 |
| --- | --- |
| `create extension vector` | **失败**：`extension "vector" is not available`；`dist/contrib` 无 vector 模块 |
| 角色与 `set role` | 可用：`postgres` → `authenticated` 切换成功 |
| RLS | 可用（需显式 GRANT）：authenticated 只看到 owner=u1 的 1 行，anon 看到 0 行 |
| `auth.uid()` 模拟 | 可用：用 `current_setting('request.jwt.claim.sub')` 自建函数，返回 u1 |

结论：PGlite 能验证「策略条件写得对不对」，不能验证「pgvector 类型/索引/ANN 查询」。

### 1.2 三层测试矩阵

| 环境 | 能验证 | 不能验证 |
| --- | --- | --- |
| PGlite（本机，临时） | SQL 语法、函数体、幂等、RLS 条件逻辑、租约状态机 | pgvector 类型与 HNSW、真实 auth.uid() 实现、并发会话 |
| Postgres 16 + pgvector（Docker） | vector(1024) 约束、HNSW/部分索引、EXPLAIN、并发锁与版本切换 | Supabase `auth.uid()`/`auth.role()` 的真实实现、PostgREST 行为 |
| Supabase 本地栈（`supabase start`，Docker） | 以上全部 + 真实 auth 角色/JWT、RLS、RPC 授权、Edge Function 本地调用 | 线上数据规模与真实额度 |
| 线上（批准后） | 真实数据、真实延迟 | 破坏性操作仍需人工确认 |

建议：P0 用 PGlite 跑语法与函数；P0.5 用 `supabase start`（或 `postgres:16` + `pgvector/pgvector:pg16` 镜像）跑 HNSW 与 RLS 全链路；两者都通过才谈线上迁移。Docker 方案需要你允许本机安装/启动容器。

### 1.3 明确不可验证项

- 真实 embedding 质量（额度 1113）。
- Supabase 免费档在 HNSW 上的内存表现（只有线上数据能说明）。
- Edge Function 的 Deno 运行时与 45s 超时组合（需部署到本地栈或线上）。

## 问题 2：文章与 chunk 的权限一致性

### 2.1 结论

- **授权只认 `articles.author_id` 与 `articles.status/is_removed`**，chunk 上的 user_id 只作审计，不参与任何放行判断。
- 把 chunk 的写权限从 API 角色收回：`revoke insert, update, delete ... from anon, authenticated`，只允许 definer 函数写入；函数内部校验 `articles.author_id = auth.uid()`。
- 这样即使有人伪造 `user_id`，也没有写入口；即使写进去，读路径也不认它。

### 2.2 伪造路径逐条排除

| 路径 | 是否可行 | 拦截点 |
| --- | --- | --- |
| 直接 INSERT chunk 伪造 user_id | 否 | 无 insert 策略 + revoke，只有 definer 函数可写 |
| 改 chunk.article_id 指向别人文章 | 否 | 无 update 策略；函数只按本人文章操作 |
| 用 service_role 绕过 | 理论上可以 | 仅服务端持有；不属于用户可达路径 |
| 通过 RPC 传 user_id | 否 | RPC 不接受 user_id 参数 |

### 2.3 所有权变化

当前 `articles` 的 guard 白名单不含 `author_id`（`20261223130251_init_knowledgehub.sql:58-74`），客户端无法改作者；仅管理员直连 SQL 可能改。处理：`after update of author_id` 触发器（definer）删除该文章全部 chunk 并把 state 置 `none/version+1`，防止旧属主的向量继续被新属主或原作者读到。授权仍以 `articles.author_id` 为准，即使触发器失效，也不会把 chunk 判给错误的人。

## 问题 3：超长代码块规则

| 场景 | 规则 |
| --- | --- |
| 普通文本 | 按 H1–H4 标题切段；段落超 600 tokens 再按句末/空行切；相邻块重叠 50–100 tokens |
| 代码围栏（```…```） | **整块不切**，作为一个 chunk 的 body；围栏语言与标题路径一并存入 |
| 围栏超长（>2000 tokens 估算） | 在围栏内部的**空行或语句边界**拆分，每段各自补上 ```lang``` 包裹，标记 `part_index/part_total` |
| 单行超长（>2000 tokens，如压缩代码） | 才做硬切（按 1500 字符），标记 `hard_split=true`，并在 `heading_path` 后追加 `[hard-split i/n]` |
| 整个围栏仍超单条 3072 token | 不再自动降级：该篇标记 `failed`，错误写「代码块超过单条上限，需人工确认是否排除」，不静默截断 |
| 纯代码块 chunk | 允许入库，但在 `content` 前加一行「代码片段，来自 <标题>」，提升检索时的可读性 |

边界：任何切分都以「不破坏围栏配对」为硬约束；出现奇数个围栏时整篇失败并报错，不做猜测性修复。

## 问题 4：索引版本切换与并发

### 4.1 状态机

`none → pending → processing → completed`；从 processing 可到 `failed`；`failed/pending` 可重试回 processing。

### 4.2 并发控制（租约，不用长事务）

```sql
update article_index_state
set status='processing', version = version + 1,
    locked_at = now(), locked_by = $2, updated_at = now()
where article_id = $1
  and (status in ('none','pending','failed')
       or (status='processing' and locked_at < now() - interval '10 minutes'))
returning version;
```

- 单语句原子抢占；两个任务同时抢，只有一个拿到新 version。
- 不使用 advisory lock 跨 HTTP 调用（连接不保持），租约到期可被接管，避免「任务崩了永远 processing」。
- `unique(article_id, index_version, chunk_index)`：同一版本被重复写入时第二条直接失败→ abort，不会产生双份。

### 4.3 写入与切换

1. `begin_index(article, worker)` 抢租约得 version v。
2. 分批 `stage_chunk(article, v, ...)` 写入切分结果（embedding 可空）。
3. 分批 `set_chunk_embedding(chunk_id, vector(1024))`，每批 ≤32。
4. `finalize_index(article, v, expected_chunks)`：**单事务**校验 chunk 数一致、无空向量 → 置 `completed/version=v` → 删除 `index_version < v` 的旧块。任一步失败整体回滚，状态仍 processing，等待租约过期或显式 abort。
5. `abort_index(article, v, error)`：删除 v 版本块，状态 `failed`，`attempts+1`，**state.version 不变**（旧版本继续服务）。

### 4.4 中断、恢复与清理

| 情况 | 识别 | 恢复 |
| --- | --- | --- |
| 任务进程崩溃 | `status='processing' and locked_at < now()-10min` | 下次 begin 接管，删掉旧 v 的残留行后重来 |
| finalize 失败 | 事务回滚，v 行保留但不可见 | 重跑 finalize 或 abort |
| 旧版本清理失败 | finalize 的 delete 失败即回滚 | 单独 `cleanup_versions(article)` 重试，检索已不依赖它 |
| 重复触发（连点） | 第二个 begin 拿不到租约 | 返回「正在索引中」 |

### 4.5 任何时刻只读完整版本

检索 query 固定谓词：`s.status='completed' AND c.index_version=s.version AND c.embedding IS NOT NULL`。这条谓词同时挡住：未完成的 v、失败残留、旧模型向量（版本不同）。

## 修改后的数据库设计建议

在上一版基础上变化：

| 变化 | 原因 |
| --- | --- |
| 唯一键 `(article_id, index_version, chunk_index)` | 支持「先写新版本、后切换」 |
| `article_index_state` 增加 `locked_at/locked_by` | 租约抢占与崩溃恢复 |
| chunks 增加 `part_index/part_total/hard_split` | 记录代码块拆分方式 |
| `user_id` 改为 `owner_id`（审计，不授权） | 防止把冗余列当权限依据 |
| 撤销 chunk 的写策略，改 definer 函数 | 消除伪造写入路径 |
| 加 `after update of author_id` 触发器 | 属主变化时清理旧块 |
| 索引状态写入由触发器 upsert，不动 articles 列 | 避开 guard_columns |

## 修改后的权限设计

| 角色 | 可检索范围 | 可写 |
| --- | --- | --- |
| anon | 仅 `published and not is_removed` | 无 |
| authenticated | 已发布 + 本人文章（含草稿） | 无表权限；只能调 `stage/set_embedding/finalize/abort`（函数内校验 owner） |
| 管理员 | 与普通登录用户相同，**不因 admin 扩大检索范围** | 同普通用户（索引仅限本人文章） |

RPC `match_article_chunks` 保持 `security invoker`，函数体 WHERE 与 RLS 策略一致，形成双保险；即使函数被替换，RLS 仍然生效。

## 完整索引生命周期

| 事件 | 状态与数据 | 检索可见 |
| --- | --- | --- |
| 新发布 | state pending → processing v1 → completed v1 | v1 完成后可见 |
| 修改已发布 | v+1 写入，旧 v 保留 | 切换前旧 v；切换后新 v |
| 取消发布 | chunk 不删；RLS 挡游客 | 作者可见，游客不可见 |
| 删除文章 | 级联删除 chunks/state | 不可见 |
| 重新发布 | 内容未变可直接 completed；变了走新版本 | 同上 |
| Embedding 失败 | status failed，state.version 不变 | 旧版本继续可见 |
| 分块中断 | v 行不完整，未 finalize | 不可见 |
| 重新索引 | begin 抢租约 → 新 v → finalize → 删旧 | 全程只见完整版本 |
| 换模型 | `embed_model` 变、版本递增、全库重建 | 旧模型向量被版本过滤挡住 |

## 更新后的迁移 SQL 草案（未执行）

```sql
create extension if not exists vector;

create table if not exists public.article_chunks (
  id            uuid primary key default gen_random_uuid(),
  article_id    uuid not null references public.articles(id) on delete cascade,
  owner_id      uuid not null references public.profiles(id) on delete cascade,
  index_version int  not null,
  chunk_index   int  not null,
  heading_path  text not null default '',
  content       text not null,
  content_hash  text not null,
  token_count   int  not null default 0,
  part_index    int  not null default 0,
  part_total    int  not null default 1,
  hard_split    boolean not null default false,
  embedding     vector(1024),
  embed_model   text not null default 'embedding-3@1024',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (article_id, index_version, chunk_index)
);

create index if not exists article_chunks_lookup_idx
  on public.article_chunks (article_id, index_version);
create index if not exists article_chunks_hnsw_idx
  on public.article_chunks using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64) where embedding is not null;

create table if not exists public.article_index_state (
  article_id uuid primary key references public.articles(id) on delete cascade,
  status     text not null default 'none'
             check (status in ('none','pending','processing','completed','failed')),
  version    int not null default 0,
  attempts   int not null default 0,
  last_error text,
  locked_at  timestamptz,
  locked_by  text,
  updated_at timestamptz not null default now()
);

alter table public.article_chunks enable row level security;
alter table public.article_index_state enable row level security;

revoke all on public.article_chunks from anon, authenticated;
revoke all on public.article_index_state from anon, authenticated;
grant select on public.article_chunks to anon, authenticated;
grant select on public.article_index_state to authenticated;

create policy "chunks visible with article" on public.article_chunks
  for select to anon, authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_chunks.article_id
      and a.is_removed = false
      and (a.status = 'published' or a.author_id = auth.uid())
  ));

create policy "index state visible to author" on public.article_index_state
  for select to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_index_state.article_id and a.author_id = auth.uid()
  ));

-- 读路径：invoker，靠 RLS 生效，WHERE 做第二道保险
create or replace function public.match_article_chunks(
  query_embedding vector(1024), match_count int default 10
) returns table (chunk_id uuid, article_id uuid, heading_path text, content text, similarity float)
language sql security invoker set search_path = public stable as $$
  select c.id, c.article_id, c.heading_path, c.content,
         1 - (c.embedding <=> query_embedding)
  from public.article_chunks c
  join public.articles a on a.id = c.article_id
  join public.article_index_state s on s.article_id = a.id
  where c.embedding is not null
    and s.status = 'completed'
    and c.index_version = s.version
    and a.is_removed = false
    and (a.status = 'published' or a.author_id = auth.uid())
  order by c.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 50);
$$;
revoke all on function public.match_article_chunks(vector, int) from public;
grant execute on function public.match_article_chunks(vector, int) to anon, authenticated;

-- 写路径（仅签名，函数体随实施提交，均为 security definer + 显式 owner 校验）
-- begin_article_index(p_article uuid, p_worker text) returns table(version int, state text)
-- stage_chunk(p_article uuid, p_version int, p_payload jsonb) returns void
-- set_chunk_embedding(p_chunk uuid, p_embedding vector(1024), p_model text) returns void
-- finalize_article_index(p_article uuid, p_version int, p_expected int) returns void
-- abort_article_index(p_article uuid, p_version int, p_error text) returns void
-- reset_article_index(p_article uuid) returns void

-- 状态自动打标（不改 articles 列，避免 guard_columns）
create or replace function public.mark_article_index_pending() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.article_index_state(article_id, status, updated_at)
  values (new.id, 'pending', now())
  on conflict (article_id) do update
    set status = case when public.article_index_state.status = 'processing'
                      then 'pending' else 'pending' end,
        updated_at = now();
  return new;
end;
$$;

create trigger mark_index_pending_after_write
  after insert or update of title, summary, content, status on public.articles
  for each row execute function public.mark_article_index_pending();

-- 属主变化：清理旧块（仅管理员直连 SQL 可能触发）
create or replace function public.reset_chunks_on_owner_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.article_chunks where article_id = new.id;
  update public.article_index_state
     set status = 'none', version = version + 1, updated_at = now()
   where article_id = new.id;
  return new;
end;
$$;

create trigger reset_chunks_on_owner_change
  after update of author_id on public.articles
  for each row when (old.author_id is distinct from new.author_id)
  execute function public.reset_chunks_on_owner_change();
```

未包含：各写函数体、清理旧版本函数、Edge Function。全部待批准后按阶段补。

## 数据库测试方案与验收清单

| 环境 | 验收项 | 通过标准 |
| --- | --- | --- |
| PGlite | 迁移脚本连跑两次 | 无报错、无重复对象 |
| PGlite | 状态机与函数逻辑（begin/stage/finalize/abort） | 并发抢占只有一个成功；中断后接管；abort 后旧版本仍 completed |
| PGlite | RLS 条件（角色 + GRANT + auth.uid 模拟） | anon 只见已发布；作者见自己草稿；他人草稿 0 行 |
| Supabase 本地/Docker | `vector(1024)` 写入 2048 维被拒 | 报维度错误 |
| Supabase 本地/Docker | HNSW 部分索引与 ANN 查询 | `EXPLAIN` 走索引；近邻排序合理 |
| Supabase 本地/Docker | `security invoker` RPC 的 RLS 生效 | 换用户调用结果随权限变化 |
| Supabase 本地/Docker | 并发两会话 begin | 一方拿租约、另一方被拒 |
| 线上（批准后） | 迁移 + 回填 + 权限冒烟 | 三个账号（游客/作者A/作者B）结果符合预期 |

## 仍存在的风险与未验证事项

1. PGlite 无 pgvector（0.6.4），HNSW 未验证；需 Docker/Supabase 本地栈，尚未获准安装。
2. 真实 embedding 仍不可用（1113）；1024 维质量、延迟、计费均未验证。
3. 向量以字符串形式经 PostgREST 传输，单条 1024 维约 10 KB，批量更新需关注请求体上限（未实测）。
4. Edge Function 的 CPU/超时与分批策略未实测。
5. `token_count` 为估算，不等于智谱真实 token 数，可能导致块略超 3072 上限。
6. 属主变更触发器依赖管理员直连 SQL 场景，若线上从不改作者则不会触发（未验证）。
7. HNSW 在免费档的内存占用未实测。

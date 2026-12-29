# AI-02 第四轮设计修订（2026-12-29）

> 仅设计修订，**未改业务代码、未对任何真实数据库执行 DDL/DML、未推送**。
> 第三轮报告：`docs/ai-02-review-round3-20261229.md`（提交 `26db5c6`）。本文件取代其中「current 标记、chunks RLS、状态触发器、source_hash、abort 签名」五处设计。

## 一、第三轮问题修订对照

| 第三轮设计 | 问题 | 第四轮修订 |
| --- | --- | --- |
| `article_chunks.is_current` + `unique(article_id) where is_current` | **错误**：一篇文章只能有一个 current 行，等于只能有 1 个 chunk | 删除 chunks 上的 current 标记，改为独立版本指针表 `article_index_current(article_id pk, version)`，一篇可有 1/10/100 个 chunk 同属一个版本 |
| chunks RLS 只按文章可见性 | 作者能直接 SELECT 到历史版本 | RLS 增加「版本 = 指针版本」条件，历史版本对所有人不可见 |
| 触发器中 `update chunks set is_current=false` | 随字段删除而失效 | 改为删除/置空指针行（详见第六节取舍） |
| `md5(title‖summary‖content‖status)` | 拼接有歧义、NULL 处理不明 | 用 `jsonb_build_object(...)::text` 的规范化序列化再取 md5；NULL 由 `coalesce` 明确 |
| `abort_article_index(article, version, error)` | 缺归属/epoch/worker 校验，旧 worker 可能误伤新任务 | 统一为 `(article, version, epoch, worker, error)`，先校验归属与令牌，仅删自己版本；状态只在租约仍属于自己时改写 |
| 新文章 INSERT 只靠 begin 建状态 | INSERT 后没有 state 行，UI 与调度看不到 pending | `after insert` 触发器直接 upsert `pending/epoch=1` |
| anon 调 RPC | 之前 join state 会 permission denied | RPC 只 join chunks + 指针 + articles；三表都对 anon 授 SELECT + RLS |

## 二、修订后的完整数据库结构

```sql
create extension if not exists vector;

create table public.article_chunks (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  index_version int not null,
  chunk_index int not null,
  heading_path text not null default '',
  content text not null,
  content_hash text not null,
  token_count int not null default 0,
  part_index int not null default 0,
  part_total int not null default 1,
  hard_split boolean not null default false,
  embedding vector(1024),
  embed_model text not null default 'embedding-3@1024',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (article_id, index_version, chunk_index)
);

create index article_chunks_lookup_idx on public.article_chunks (article_id, index_version);
create index article_chunks_hnsw_idx on public.article_chunks
  using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64) where embedding is not null;

-- 版本指针：每篇恰好一行，指向当前版本；一篇的多个 chunk 由 index_version 共同归属
create table public.article_index_current (
  article_id uuid primary key references public.articles(id) on delete cascade,
  version int not null,
  updated_at timestamptz not null default now()
);

create table public.article_index_state (
  article_id uuid primary key references public.articles(id) on delete cascade,
  status text not null default 'none'
    check (status in ('none','pending','processing','completed','failed')),
  version int not null default 0,
  source_epoch int not null default 0,
  source_hash text,
  attempts int not null default 0,
  last_error text,
  locked_at timestamptz,
  locked_by text,
  updated_at timestamptz not null default now()
);

create or replace function public.article_source_hash(
  p_title text, p_summary text, p_content text, p_status text
) returns text language sql immutable as $$
  select md5(jsonb_build_object(
    'title', coalesce(p_title, ''),
    'summary', coalesce(p_summary, ''),
    'content', coalesce(p_content, ''),
    'status', coalesce(p_status, '')
  )::text);
$$;
```

不变式：
- 指针表主键 = 每篇一行，**结构上不可能出现两个当前版本**。
- 同一版本的多个 chunk 共用 `index_version`，指针切换是单行 UPDATE，整版原子生效。
- 历史版本行保留但不被任何读路径引用（RLS + RPC 双重过滤）。

## 三、RLS 与 GRANT / REVOKE

```sql
alter table public.article_chunks enable row level security;
alter table public.article_index_current enable row level security;
alter table public.article_index_state enable row level security;

revoke all on public.article_chunks from anon, authenticated;
revoke all on public.article_index_current from anon, authenticated;
revoke all on public.article_index_state from anon, authenticated;

grant select on public.article_chunks to anon, authenticated;
grant select on public.article_index_current to anon, authenticated;  -- 只有 article_id/version，无敏感信息
grant select on public.article_index_state to authenticated;

-- 游客：仅已发布文章的当前版本
create policy chunks_read_anon on public.article_chunks
  for select to anon
  using (exists (
    select 1 from public.article_index_current p
    join public.articles a on a.id = p.article_id
    where p.article_id = article_chunks.article_id
      and p.version = article_chunks.index_version
      and a.status = 'published' and a.is_removed = false
  ));

-- 登录用户：已发布 + 本人（含草稿）的当前版本；历史版本一律不可见
create policy chunks_read_auth on public.article_chunks
  for select to authenticated
  using (exists (
    select 1 from public.article_index_current p
    join public.articles a on a.id = p.article_id
    where p.article_id = article_chunks.article_id
      and p.version = article_chunks.index_version
      and a.is_removed = false
      and (a.status = 'published' or a.author_id = auth.uid())
  ));

create policy current_read_anon on public.article_index_current
  for select to anon
  using (exists (
    select 1 from public.articles a
    where a.id = article_index_current.article_id
      and a.status = 'published' and a.is_removed = false
  ));

create policy current_read_auth on public.article_index_current
  for select to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_index_current.article_id
      and a.is_removed = false
      and (a.status = 'published' or a.author_id = auth.uid())
  ));

create policy index_state_read on public.article_index_state
  for select to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_index_state.article_id and a.author_id = auth.uid()
  ));
```

要点：chunks 的 SELECT 不看 `owner_id`，只看「指针版本 + 文章可见性」；历史版本连同作者本人都读不到，避免 UI 误用旧内容。

## 四、RPC 签名与权限边界

| 函数 | 执行者 | 安全模式 | 边界 |
| --- | --- | --- | --- |
| `match_article_chunks(query_embedding vector(1024), match_count int)` | anon、authenticated | invoker | 只读；join chunks+current+articles；LIMIT ≤50；无 user_id 参数 |
| `begin_article_index(p_article uuid, p_worker text)` → `(version int, epoch int)` | authenticated | definer | 校验 `articles.author_id = auth.uid()`；单条 UPDATE 抢租约；返回 version+1 与当前 epoch |
| `stage_chunk(p_article, p_version, p_epoch, p_worker, p_payload jsonb)` | authenticated | definer | 校验归属、status=processing、version/epoch/worker、租约未过期、source_hash 一致；`owner_id` 由 articles.author_id 派生 |
| `set_chunk_embedding(p_chunk, p_article, p_version, p_epoch, p_worker, p_embedding vector(1024), p_model text)` | authenticated | definer | 同 stage 校验 + chunk 属于该 article/version |
| `finalize_article_index(p_article, p_version, p_epoch, p_worker, p_expected int)` | authenticated | definer | 同上 + 数量一致 + 无空向量；单事务切换指针并清理旧版本 |
| `abort_article_index(p_article, p_version, p_epoch, p_worker, p_error text)` → boolean | authenticated | definer | 校验归属；仅当租约仍属于自己时改写状态；只删自己版本的行 |
| `reset_article_index(p_article uuid)` | authenticated | definer | 校验归属；删全部 chunk 与指针，状态 pending、version+1、epoch+1 |
| `article_source_hash(...)` | 内部 | immutable | 无表访问，可用于 index/约束 |

统一规则：definer 函数 `revoke all ... from public, anon`，只 grant 给 authenticated；函数内第一句必做归属校验，失败 `raise 42501`。

## 五、索引状态机与并发时序

```
none --insert--> pending --begin--> processing --finalize--> completed
                                 |--校验失败/abort/租约过期--> failed --begin--> processing
```

时序（同篇文章）：
1. `INSERT articles` → 触发器 upsert state：`pending, version=0, epoch=1`。
2. `begin`：`UPDATE state SET status='processing', version=version+1, locked_at=now(), locked_by=$worker WHERE article_id=$1 AND (status IN ('pending','failed','none') OR (status='processing' AND locked_at < now()-interval '10 min')) RETURNING version, source_epoch`；0 行 = 抢失败。
3. `stage`/`set_embedding`：每次校验六元组（归属、status、version、epoch、worker、租约）+ `source_hash = article_source_hash(当前文章)`。
4. 内容变更：触发器 `epoch+1, pending, 清租约, 删指针`。旧任务的下一步写入必然失败。
5. `finalize`（单事务）：`select ... for update` 锁 state 行 → 校验 → 校验 chunk 数与空向量 → upsert 指针到 v → `completed`、清租约 → `delete from chunks where article_id and index_version < v`。
6. `abort`：只删 `index_version = p_version` 的行；仅当 `state.version=p_version AND locked_by=p_worker` 时改状态，否则只清理残留、返回 false。

## 六、多 chunk 当前版本切换机制

- 每篇只允许一个指针行（PK），切换 = `insert ... on conflict (article_id) do update set version=excluded.version`，与 finalize 的其余动作同一事务。
- 1 个 chunk、10 个 chunk、100 个 chunk 的切换成本都是**一次 UPDATE**，与块数无关。
- 检索 join `article_index_current`，`c.index_version = p.version`，因此同一版本的所有块一起生效、一起失效。
- 历史版本保留原因：失败回滚与审计；读路径完全不可见，清理在 finalize 内按 `index_version < 当前版本` 删除。

**取舍（需你确认）**：内容一改就删指针，重建完成前该文检索为 0（不返回过期内容）。若希望保留旧内容直到新版本完成，把触发器里的 `delete from article_index_current` 去掉即可，代价是短时间内可能返回旧文本。

## 七、验收测试清单

| 编号 | 场景 | 期望 |
| --- | --- | --- |
| T1 | 1 个 chunk 的文章完成 finalize | 指针指向新版本，检索到 1 条 |
| T2 | 10 个 chunk 的文章完成 finalize | 10 条同时可见，无新旧混排 |
| T3 | 100 个 chunk 的文章完成 finalize | 同上；切换仍是一次 UPDATE |
| T4 | 同一版本多 chunk 同时为当前 | 允许（这正是设计目标） |
| T5 | 尝试让两个版本同时当前 | 结构上不可能：指针表 PK 一行 |
| T6 | 直接 SELECT article_chunks 读历史版本 | 0 行（RLS 只放当前版本） |
| T7 | anon 读已发布文章当前版本 | 可见 |
| T8 | anon 读草稿 / 历史版本 | 0 行 / 0 行 |
| T9 | 作者读自己草稿当前版本 | 可见 |
| T10 | 作者读他人草稿 | 0 行 |
| T11 | 新文章 INSERT | state 出现 `pending, epoch=1` |
| T12 | 文章更新后旧任务 finalize | 失败（epoch/hash 不符），状态 pending |
| T13 | 两个 worker 同时 begin | 只有一个拿到 version，另一个 0 行 |
| T14 | 旧 worker abort | 只删旧版本行；新任务状态与指针不受影响 |
| T15 | 作者变更 | chunks 全删、指针删除、version/epoch+1 |
| T16 | anon 调 match_article_chunks | 正常返回，不出现 permission denied |

本轮在临时 PGlite（无向量）已验证 T4–T10、T11、T16 的权限行为：anon 只拿到已发布当前版本的 2 条（历史 3 条不可见）；u1 拿到 a1+a2；u2 拿到 a1+a3 且看不到 a2；历史版本查询为空；INSERT 触发器生成 `pending/epoch=1`。T1–T3、T5、T12–T15 需真实 PostgreSQL 或 Supabase 本地栈（含向量与多会话）。

## 八、仍未验证的风险

1. pgvector / HNSW 未验证（PGlite 无 vector，未获准启动 Docker/Supabase 本地栈）。
2. 真实 embedding 额度未解决（1113），1024 维与召回质量未测。
3. 并发用例需要两个真实会话；PGlite 单进程无法验证 begin 抢占与 abort 竞态。
4. `article_source_hash` 每次 stage 重算整篇 md5：100 块 × 50KB ≈ 5MB 哈希，估计 10–20ms，未实测；优化路径是第一道 epoch 校验 + finalize 强制哈希。
5. 触发器删指针导致「重建期无结果」的体验未评估。
6. 1024 维向量经 PostgREST 的请求体上限未测。
7. HNSW 在免费档的内存占用未知。

## 九、本轮变更声明

- 未修改任何业务代码。
- 未对 Supabase 或任何真实数据库执行 DDL/DML；仅在 `%TEMP%/kh-pglite` 用 PGlite 建了与生产无关的模拟表验证权限行为（无向量）。
- 未启动 Docker / Supabase 本地栈，未改配额，未推送。
- 未删除或重写第三轮文档；本文件以「修订对照」方式覆盖冲突点。

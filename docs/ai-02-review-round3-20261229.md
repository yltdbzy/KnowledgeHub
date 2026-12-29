# AI-02 第三轮设计审查（2026-12-29）

> 仅设计与审查，**未改任何代码、未执行任何数据库语句（含临时库的 DDL 之外无真实库操作）、未推送**。
> 本文件修订上一轮结论，冲突处以本文件为准。

## 一、问题 1：anon 调用 RPC 的权限问题（已实测）

### 1.1 结论：会失败

在临时 PGlite 里按草案搭了最小结构（articles / state / chunks + 角色 + RLS），用 `security invoker` 函数实测：

| 调用者 | 函数实现 | 结果 |
| --- | --- | --- |
| anon | join `article_index_state` | **`permission denied for table state`** |
| anon | 不 join state（用 `is_current`） | 返回 1 条（仅已发布文章） |
| anon | 直接 `select from state` | permission denied |
| 作者 A（u1） | 两种实现均可 | 返回「已发布 + 自己的草稿」2 条 |
| 作者 B（u2） | 两种实现均可 | 返回「已发布 + 自己的草稿」，看不到 A 的草稿 |

根因：`security invoker` 按**调用者**校验表权限；`article_index_state` 只授了 `authenticated`，anon 连表都无权读，函数直接报错（不是返回空）。

### 1.2 修订：把「当前版本」下沉到 chunks，RPC 不再 join state

```sql
alter table public.article_chunks add column is_current boolean not null default false;
create unique index article_chunks_one_current
  on public.article_chunks (article_id) where is_current;
```

- 每个文章**最多一个** `is_current=true` 的版本（部分唯一索引，实测重复插入会被拒）。
- `finalize` 在同一事务里把旧版本置 false、新版本置 true，不存在两版并存。
- 检索只 join `articles`，游客只需要 chunks + articles 的 SELECT（articles 本来就有）。

### 1.3 游客的最小读取权限

| 对象 | anon | 说明 |
| --- | --- | --- |
| `article_chunks` | SELECT（RLS 限已发布） | 必须给，否则 RPC 读不了块 |
| `articles` | SELECT（已有策略） | 沿用现有 |
| `article_index_state` | **不授予、不加策略** | 索引状态属于内部元数据，游客无任何必要 |
| 所有写操作 | 无 | 全部 revoke |

这样既不整表开放状态，也让游客能检索已发布内容。

## 二、问题 2：文章更新使旧任务失效

### 2.1 只靠租约不够

租约只解决「任务崩了谁来接管」，不解决「任务还活着但内容已经变了」。必须在**每次写入和最终切换**校验任务与当前内容的一致性。

### 2.2 修订：内容纪元 + 内容哈希 + 工作者绑定

state 增加三个字段：

| 字段 | 含义 |
| --- | --- |
| `source_epoch int` | 文章正文/标题/摘要/状态每变一次 +1 |
| `source_hash text` | 开始索引时记录 `md5(title‖summary‖content‖status)` |
| `locked_by text` | 抢到租约的 worker id（已有） |

任务令牌 = `(article_id, version, source_epoch, locked_by)`，四个值随每次调用传入并校验。

### 2.3 各写入点的校验

| 函数 | 必查条件 | 失败动作 |
| --- | --- | --- |
| `stage_chunk` | state.status='processing'、version=令牌、locked_by=令牌、source_epoch=令牌、租约未过期、`md5(当前文章)=state.source_hash` | 抛 `stale_task`，调用方 abort |
| `set_chunk_embedding` | 同上 + chunk 属于该 article/version | 同上 |
| `finalize_index` | 同上 + chunk 数=expected + 无空向量；整段在单事务内 `select ... for update` 锁 state 行 | 回滚，状态保持 processing |
| `abort_index` | version/worker 匹配（宽松：允许 worker 已过期） | 删除该版本块，置 failed |

即使旧任务不调用 stage，只想 finalize，也会因 `source_epoch/哈希` 不匹配而失败。

### 2.4 文章更新时如何使旧任务失效

触发器（definer，`search_path=public`）：

```sql
after insert or update of title, summary, content, status on public.articles
for each row execute function public.invalidate_index_task();

-- 函数内
update public.article_index_state
   set status = 'pending',
       source_epoch = source_epoch + 1,
       source_hash = null,
       locked_at = null, locked_by = null,
       updated_at = now()
 where article_id = new.id;
update public.article_chunks set is_current = false where article_id = new.id;
```

含义：内容一变，旧任务令牌立刻作废；同时把当前块标记为非当前，**待重建期间不再返回旧内容**（宁可短暂无结果，也不返回过期文本）。这个取舍是显式的，若你更希望「保留旧内容直到新版本完成」，把最后一句 UPDATE 去掉即可，但会短暂返回过期内容。

### 2.5 新任务与旧任务并发

- 旧任务任何写入因 epoch 不匹配失败 → abort 只删自己版本。
- 新任务 begin 抢租约（status 必须是 pending/failed 或租约过期）。
- 两个新任务同时 begin：单条 UPDATE 原子抢占，只有一个拿到 version。另一个收到 0 行，前端提示「正在索引」。
- 旧任务 finalize 与新任务 begin 同时：finalize 对 state 行 `for update`，begin 等锁；finalize 若先提交（内容未变），begin 再置 processing 起新版本；若文章已改，finalize 的 epoch 校验先失败。

## 三、问题 3：owner_id 的来源

### 3.1 规则

1. 任何写函数**不接受 owner_id 参数**。
2. insert 时用 `select author_id from articles where id = p_article and author_id = auth.uid()` 取值；查不到即 `raise 42501`。
3. 每次 stage/embedding 都复核：`articles.author_id = auth.uid()` 且 `= chunks.owner_id`。
4. 权限判断永远走 `articles.author_id`；`owner_id` 只用于审计与一致性检查。
5. 作者变化：`after update of author_id` 触发器删除全部块、状态置 none、version+1、epoch+1。

### 3.2 函数骨架

```sql
create or replace function public.stage_chunk(
  p_article uuid, p_version int, p_epoch int, p_worker text, p_payload jsonb
) returns void
language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  select author_id into v_owner from public.articles
   where id = p_article and author_id = auth.uid();
  if v_owner is null then
    raise exception 'not owner' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.article_index_state s
     where s.article_id = p_article and s.status = 'processing'
       and s.version = p_version and s.source_epoch = p_epoch
       and s.locked_by = p_worker and s.locked_at > now() - interval '10 minutes'
       and s.source_hash = md5((select title||summary||content||status from public.articles where id = p_article))
  ) then
    raise exception 'stale task' using errcode = 'P0001';
  end if;

  insert into public.article_chunks
    (article_id, owner_id, index_version, chunk_index, heading_path, content,
     content_hash, token_count, part_index, part_total, hard_split)
  values (p_article, v_owner, p_version,
          (p_payload->>'chunk_index')::int, p_payload->>'heading_path', p_payload->>'content',
          p_payload->>'content_hash', (p_payload->>'token_count')::int,
          coalesce((p_payload->>'part_index')::int, 0),
          coalesce((p_payload->>'part_total')::int, 1),
          coalesce((p_payload->>'hard_split')::boolean, false));
end;
$$;
revoke all on function public.stage_chunk(uuid,int,int,text,jsonb) from public, anon;
grant execute on function public.stage_chunk(uuid,int,int,text,jsonb) to authenticated;
```

`set_chunk_embedding` / `finalize_index` / `abort_index` 用同一套校验；`finalize` 额外校验 `count(*)=p_expected and count(embedding)=p_expected`。

## 四、修订后的完整权限设计

| 对象/函数 | anon | authenticated | 说明 |
| --- | --- | --- | --- |
| articles（现有） | SELECT 已发布 | SELECT 已发布 + 本人 | 沿用 |
| article_chunks 表 | SELECT（RLS） | SELECT（RLS） | 只授读，不授写 |
| article_index_state 表 | **无** | SELECT（仅本人文章） | 内部状态 |
| match_article_chunks | EXECUTE | EXECUTE | invoker，只 join articles |
| begin/stage/set_embedding/finalize/abort/reset | 无 | EXECUTE | definer + owner 校验 + 任务令牌 |
| triggER 函数 | 无 | 无 | 仅触发器内部调用 |

一致性检查：invoker 函数只触碰 `chunks`、`articles`（两者都有 SELECT 授予）；definer 函数显式 `revoke ... from public, anon`，且内部 `auth.uid()` 判 owner；RLS 与 RPC 的 WHERE 条件逐字一致。

## 五、修订后的索引任务状态机

```
none ──publish/write──▶ pending ──begin(抢租约)──▶ processing
                                                   │
                    finalize（校验 epoch/hash/数量） │──▶ completed（is_current 切换）
                                                   │
                    abort / 校验失败 / 租约过期 ─────┴──▶ failed ──begin──▶ processing
```

- `completed` 是唯一可被检索的状态，且只有 `is_current=true` 的块参与。
- 状态只在 state 表里演进，不动 `articles` 列（避开 guard_columns）。
- 任何内容变更 → pending + epoch+1 + is_current 全置 false。

## 六、修订后的 SQL 草案（未执行）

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
  is_current boolean not null default false,
  embedding vector(1024),
  embed_model text not null default 'embedding-3@1024',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (article_id, index_version, chunk_index)
);
create index article_chunks_lookup_idx on public.article_chunks (article_id, index_version);
create unique index article_chunks_one_current on public.article_chunks (article_id) where is_current;
create index article_chunks_hnsw_idx on public.article_chunks
  using hnsw (embedding vector_cosine_ops) with (m=16, ef_construction=64)
  where embedding is not null;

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

alter table public.article_chunks enable row level security;
alter table public.article_index_state enable row level security;
revoke all on public.article_chunks from anon, authenticated;
revoke all on public.article_index_state from anon, authenticated;
grant select on public.article_chunks to anon, authenticated;
grant select on public.article_index_state to authenticated;

create policy chunks_read on public.article_chunks for select to anon, authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_chunks.article_id and a.is_removed = false
      and (a.status = 'published' or a.author_id = auth.uid())
  ));

create policy index_state_read on public.article_index_state for select to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_index_state.article_id and a.author_id = auth.uid()
  ));

create function public.match_article_chunks(query_embedding vector(1024), match_count int default 10)
returns table (chunk_id uuid, article_id uuid, heading_path text, content text, similarity float)
language sql security invoker set search_path = public stable as $$
  select c.id, c.article_id, c.heading_path, c.content,
         1 - (c.embedding <=> query_embedding)
  from public.article_chunks c
  join public.articles a on a.id = c.article_id
  where c.is_current and c.embedding is not null
    and a.is_removed = false
    and (a.status = 'published' or a.author_id = auth.uid())
  order by c.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 50);
$$;
revoke all on function public.match_article_chunks(vector, int) from public;
grant execute on function public.match_article_chunks(vector, int) to anon, authenticated;

-- 写函数（definer，签名示意，函数体见第三节示例）
-- begin_article_index(p_article uuid, p_worker text) returns table(version int, epoch int)
-- stage_chunk(p_article uuid, p_version int, p_epoch int, p_worker text, p_payload jsonb)
-- set_chunk_embedding(p_chunk uuid, p_article uuid, p_version int, p_epoch int, p_worker text, p_embedding vector(1024), p_model text)
-- finalize_article_index(p_article uuid, p_version int, p_epoch int, p_worker text, p_expected int)
-- abort_article_index(p_article uuid, p_version int, p_error text)

-- 失效触发器
create function public.invalidate_index_task() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.article_index_state
     set status='pending', source_epoch=source_epoch+1, source_hash=null,
         locked_at=null, locked_by=null, updated_at=now()
   where article_id = new.id;
  update public.article_chunks set is_current=false where article_id = new.id;
  return new;
end;
$$;
create trigger invalidate_index_after_write
  after insert or update of title, summary, content, status on public.articles
  for each row execute function public.invalidate_index_task();

-- 属主变化
create function public.reset_chunks_on_owner_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.article_chunks where article_id = new.id;
  update public.article_index_state
     set status='none', version=version+1, source_epoch=source_epoch+1,
         source_hash=null, locked_at=null, locked_by=null, updated_at=now()
   where article_id = new.id;
  return new;
end;
$$;
create trigger reset_chunks_on_owner_change
  after update of author_id on public.articles
  for each row when (old.author_id is distinct from new.author_id)
  execute function public.reset_chunks_on_owner_change();
```

## 七、三种身份的权限测试用例

```sql
-- 准备：a1 已发布（u1）、a2 u1 草稿、a3 u2 草稿；各有 is_current 块
set role anon;
set request.jwt.claim.sub = '';
select * from match_article_chunks('[0.1,...]'::vector, 10);   -- 期望：仅 a1 的块
select count(*) from article_index_state;                        -- 期望：permission denied

reset role; set role authenticated; set request.jwt.claim.sub = 'u1';
select distinct article_id from match_article_chunks('[0.1,...]'::vector, 10); -- 期望：a1、a2
select count(*) from article_chunks where article_id='a3';       -- 期望：0（被 RLS 挡）

reset role; set role authenticated; set request.jwt.claim.sub = 'u2';
select distinct article_id from match_article_chunks('[0.1,...]'::vector, 10); -- 期望：a1、a3
select count(*) from article_chunks where article_id='a2';       -- 期望：0
```

实测参照（PGlite，纯表无向量）：anon + join state → permission denied；anon 用 is_current → 1 条；u1 → 2 条（含自己草稿）；u2 → 2 条（不含 a2 草稿）；取消发布后 anon 立即 0 条。

## 八、文章更新与并发索引测试用例

| 用例 | 步骤 | 期望 |
| --- | --- | --- |
| C1 内容变更作废旧任务 | begin(v1,epoch1) → 更新正文（触发 epoch2, pending）→ 旧任务 stage | 抛 `stale task`；state 仍 pending；无 v1 块被标 current |
| C2 finalize 撞上内容变更 | begin → 更新正文 → finalize(旧 epoch) | 事务回滚；状态 pending；检索不返回旧内容 |
| C3 双任务抢占 | 同时 begin 两次 | 只有一条 UPDATE 命中；另一个 0 行 |
| C4 租约过期接管 | 置 processing 且 locked_at 11 分钟前 → begin | 接管，version+1；旧块不可见 |
| C5 中断残留 | stage 部分块后进程退出 | 到达 10 分钟前：检索 0 条；过期后 abort/接管清理 |
| C6 旧版本清理 | finalize 后 | 旧版本行被删；当前版本 is_current=true 且唯一 |
| C7 取消发布 | update status='draft' | anon 检索该文 0 条（RLS 即时生效） |
| C8 重新发布（内容未变） | status→published | 触发 pending；finalize 可复用同 hash 块（若实现复用）或重算；不产生重复 current |
| C9 owner_id 伪造 | 直接调用 stage 传别人文章 | 抛 42501；无行写入 |
| C10 作者变更 | 管理员改 author_id | 旧块全删、version+1、epoch+1 |

## 九、完整性核查结论

| 检查项 | 结论 |
| --- | --- |
| GRANT/REVOKE | 表：读给 anon/auth，写全撤；函数：读 RPC 给 anon/auth，写函数只给 authenticated 且 revoke public/anon |
| RLS 与 RPC 一致 | 两侧条件逐字一致；invoker 依赖 RLS，WHERE 为第二道 |
| invoker 表权限 | 只依赖 chunks/articles 的 SELECT（均已授予） |
| definer 权限 | `search_path` 固定；`revoke ... from public, anon`；内部校验 auth.uid() 与 owner |
| 触发器影响运行中任务 | 内容变更即 epoch+1 并置 pending，旧任务所有写入被拒 |
| 版本重复/错乱 | 唯一键 + 单条 UPDATE 抢占 + 部分唯一 `is_current` |
| 旧版本误删 | 只删 `index_version < 当前 version`；当前版本永不命中该谓词 |
| 取消发布 | RLS 即时生效（实测 0 条） |
| 重新发布 | 触发器置 pending，重新索引后只有新版本 current |

## 十、仍未验证的风险

1. pgvector/HNSW 未验证（PGlite 无 vector；Docker/Supabase 本地栈未获准启动）。
2. 真实 embedding 不可用（1113），维度 1024 与质量未验证。
3. 并发用例 C1–C6 需两个真实会话，PGlite 单进程无法真并发，只能在 Docker/Postgres 验证。
4. `is_current` 的写放大（每次重建更新全文章块）在长文上未实测。
5. 触发器中 `md5(title‖summary‖content‖status)` 每次 stage 重算，长文高频写入的 CPU 成本未测。
6. 取消发布期间「宁可无结果也不返回旧内容」是产品取舍，需你确认。
7. PostgREST 传输 1024 维向量的体积上限未测。

## 十一、本轮改动声明

- 未修改任何代码文件。
- 未对任何数据库执行 DDL/DML（仅在本机临时目录用 PGlite 建了与生产无关的模拟表，用于验证权限行为；未接触 Supabase）。
- 未启动 Docker / Supabase 本地栈，未推送，未改配额。

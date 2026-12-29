# AI-02 实施前审查与准备（2026-12-29）

> 本文件只做审查、设计与 SQL 草案，**未执行任何数据库操作，未改业务代码，未推送**。
> 结论按证据来源分三级：**代码/数据库实测**、**官方文档**、**未验证设计**。

## 一、结论摘要

1. 智谱 `embedding-3` 接口细节已核对官方 OpenAPI：**必须显式传 `dimensions: 1024`**，否则默认返回 2048 维——当前代码没有传，这是接入前必须修的第一处。
2. 响应通过 `data[].index` 标识顺序，**不能按数组下标硬对应**；当前代码按数组顺序取值，批量时可能错位。
3. 现有库里 `articles` **没有** `ai_index_status`（实测 42703），也没有任何 chunk 表；AI-02 是纯新增。
4. 不建议改 `articles` 表加状态列：它带 `guard_columns` 白名单触发器，客户端改这些列会被拒；用独立状态表更安全、可回滚。
5. 分块参数 300–600 tokens / 50–100 overlap 方向正确，但当前语料只有 3 篇短文（331–1539 字、0 个代码块、1 个一级标题），**参数在本库几乎不生效**，必须用长文验证后再定稿。
6. 权限用「RPC 显式过滤 + 表 RLS」双保险；RPC 建议 `security invoker`，让 RLS 成为唯一事实源，避免 DEFINER 绕过策略。
7. 额度仍是硬门槛：智谱 1113 未解决前，任何真实向量测试都做不了；本文件不把设计写成已验证。

## 二、Embedding 接入方案（任务 1）

### 2.1 官方接口事实（来自 docs.bigmodel.cn OpenAPI，未用真实额度验证）

| 项 | 内容 |
| --- | --- |
| 端点 | `POST https://open.bigmodel.cn/api/paas/v4/embeddings` |
| 请求体 | `{ model, input, dimensions? }`；`input` 可为字符串或字符串数组 |
| 模型 | `embedding-3`、`embedding-2`（`embedding-3-small` 不存在，实测 1211） |
| 维度 | `embedding-3` 默认 **2048**，可选 256 / 512 / 1024 / 2048 |
| 批量 | `embedding-3` 单条 ≤3072 tokens，数组 ≤64 条 |
| 响应 | `{ model, object:"list", data:[{index, object:"embedding", embedding:number[]}], usage:{prompt_tokens,...} }` |
| 错误 | `{ error: { code, message } }`；1113 = 余额不足/无资源包；1211 = 模型不存在 |

### 2.2 接入现有服务的路径

现状：`callEmbeddings`（`src/services/ai.ts:442`）→ 直连 `{baseUrl}/embeddings` 或代理（体 `{kind:'embeddings', input}`）→ 代理把 `{model, input}` 转发上游。

建议（**待批准后再改**）：

1. 直连与代理两条路都必须带 `dimensions: 1024`；代理 `ai-proxy` 当前只转发 `model/input`，需增加可选 `dimensions` 并在服务端钳制为 1024。
2. `callEmbeddings` 增加 `expectedDimension = 1024` 参数：`assertEmbeddingMatrix` 之外再断言 `dimension === 1024`，不一致直接 `bad_embedding`，不做降级。
3. 按 `data[].index` 回填数组（先建长度等于 inputs 的数组，再按下标写入），防止乱序。
4. 校验 `data.length === inputs.length`、每条 `embedding` 非空、数值有限（现有 `assertEmbeddingMatrix` 已覆盖后两项）。
5. 失败分类沿用 AI-01：1113 → 余额不足（不重试、不扣重试次数）、超时/网络 → 可重试、400/1211 → 配置错误直接暴露。

### 2.3 失败不破坏原数据

- 索引写入按「版本」整体切换：先写新版本 chunk（`index_version = n+1`），全部成功后再把状态表指向新版本；失败则丢弃新版本，旧版本继续可检索。
- 前端/函数只读`状态=completed`且`version = 当前版本`的 chunk，未完成的中间态永远不可见。

### 2.4 避免不同模型向量混用

- 每行记录 `embed_model`（如 `embedding-3@1024`）与 `index_version`。
- 检索时按「当前配置模型 + 当前版本」过滤；换模型即全库重算并升版本，旧行保留但不可见，重算完成后再清理。

## 三、分块设计审查（任务 2）

实测语料：3 篇已发布，431/1539/331 字，1 个 `#` 标题，无代码块；草稿因 RLS 不可见（未统计）。

| 设计点 | 结论 | 说明 |
| --- | --- | --- |
| 300–600 tokens/块 | 方向可行 | 折合中文约 450–900 字；当前每篇只会产生 1 块，参数等于没生效 |
| 50–100 tokens 重叠 | 可接受但需注意 | 重叠会造成同一内容被多次召回，组装上下文时按 article 去重 |
| 保留标题层级 | 需要加强 | 除标题文本，还应存 `heading_path`（`H1 > H2`）并拼进向量输入 |
| 代码块完整性 | 必须硬约束 | 按 ``` 围栏切分；超长代码块整块保留并标记超限，不切断 |
| 关联原文 | 需要 | `article_id` + `index_version` + `chunk_index` 三元定位 |
| 更新后重建 | 需要 | 按 `content_hash` 复用未变片段的向量，变化片段重算 |
| 删除清理 | 需要 | 外键级联 + 显式删除双保险 |
| 幂等回填 | 需要 | `content_hash` 相同则跳过 embedding，只更新位置 |

潜在问题（不直接改参数）：
1. **按字符数估算 token 不可靠**：没有智谱 tokenizer，`token_count` 只能记为估算值，用于预算而非计费。
2. **超长段落**（>3000 字、无标题）会突破单条 3072 token 上限，必须二次切分并保证每块 ≤2000 tokens 估算。
3. **短文章**（当前 3 篇）会产生大量「1 篇 1 块」，检索粒度退化为文章级，语义召回收益有限；需用长文验证再定稿。
4. **重叠去重**：检索结果需按 `article_id` 合并，避免同一篇的相邻重叠块占满 topK。

## 四、数据库设计审查（任务 3）

### 4.1 字段完整性

此前草案缺三样：**版本号**（无法安全切换）、**维度/模型审计字段**、**状态表与文章写入解耦**。建议补齐：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid pk | |
| article_id | uuid not null → articles(id) on delete cascade | 删除即级联 |
| user_id | uuid not null → profiles(id) on delete cascade | 归属，RLS 依据 |
| index_version | int not null | 每次重建 +1 |
| chunk_index | int not null | 块序号，从 0 开始 |
| heading_path | text | 如「第一章 > 1.2 小节」 |
| content | text | 原文片段（不含标题前缀） |
| content_hash | text | sha256(规范化内容 + heading_path) |
| token_count | int | 估算值 |
| embedding | vector(1024) null | 允许先落块后补向量 |
| embed_model | text not null default 'embedding-3@1024' | 审计与切换 |
| created_at / updated_at | timestamptz | |

约束：`unique (article_id, index_version, chunk_index)`。**不再用 `(article_id, chunk_index)`**——那样新版本写入会与旧版本冲突，无法「先写后切」。

### 4.2 索引状态：独立表，不改 articles

```sql
create table public.article_index_state (
  article_id uuid primary key references public.articles(id) on delete cascade,
  status text not null default 'none'
    check (status in ('none','pending','processing','completed','failed')),
  version int not null default 0,
  attempts int not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);
```

原因：`articles` 上有 `guard_columns('title','summary','content','status','category_id','updated_at')`（`20261223130251_init_knowledgehub.sql:58-74`），客户端更新白名单外字段会被拒；把状态放独立表，不动文章写入路径，回滚只需 drop 这张表。

### 4.3 外键与级联

- `article_id → articles(id) on delete cascade`：合理，删文即删块。
- `user_id → profiles(id) on delete cascade`：合理，删号即清块；但作者变更（理论上不会发生）需靠 `articles.author_id` 为准，RLS 用 join 判断，不依赖冗余列。

### 4.4 vector(1024) 与 HNSW

- `vector(1024)` 固定维度，能挡住 2048/1536 的误写，**建议保留**。
- HNSW `vector_cosine_ops`，`m=16`、`ef_construction=64` 合理；建议再加 `where embedding is not null` 的部分索引，减少空向量占位。
- 内存：1024 维 float4 ≈ 4 KB/块，1 万块约 40 MB 原始向量，HNSW 图约 1.5–2 倍，Supabase 免费档可承受；10 万块以上再评估。

### 4.5 RLS 与 RPC 越权审查

草案用 `security definer` + 显式 WHERE，能工作，但**DEFINER 会绕过 RLS**，一旦 WHERE 写错就是直接越权。建议改为：

```sql
create or replace function public.match_article_chunks(
  query_embedding vector(1024),
  match_count int default 10
)
returns table (chunk_id uuid, article_id uuid, heading_path text, content text, similarity float)
language sql
security invoker          -- 关键：让 RLS 生效
set search_path = public
stable
as $$
  select c.id, c.article_id, c.heading_path, c.content,
         1 - (c.embedding <=> query_embedding) as similarity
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
```

RLS 策略（chunks）：

| 角色 | 可见条件 |
| --- | --- |
| anon | 文章 `status='published' and not is_removed` |
| authenticated | 同上，或 `a.author_id = auth.uid()` |
| 写入 | 仅 `service_role` 或索引函数（`user_id = auth.uid()` 且文章属于本人） |

结论：**游客只能检索已发布**；登录用户只能检索「已发布 + 本人文章」；管理员不通过 RPC 获得额外可见性（与 articles 的 admin 策略不同，这里刻意更严，避免把审核场景混进检索）。

## 五、索引生命周期（任务 4）

| 场景 | 处理 | 旧块是否可能被检索 |
| --- | --- | --- |
| 新文章发布 | 触发器/函数置 `pending`，索引函数写入 v1，完成后 `completed, version=1` | 否（未完成前状态非 completed） |
| 已发布文章修改 | 置 `pending`；新版本 v+1 写入；成功后切换版本并删旧版本 | 否（检索只认 completed + 当前 version） |
| 取消发布 | 状态保留但 RLS 挡住游客；作者本人仍可检索自己的草稿 | 游客不可见 |
| 文章删除 | `on delete cascade` 清块与状态行 | 否 |
| 重新发布 | 若 `content_hash` 未变，直接 `completed`；变了走新版本 | 否 |
| Embedding 失败 | `failed` + `last_error`，旧版本继续服务 | 否（旧版本仍有效，不返回半成品） |
| 分块中断 | 新版本在单事务内插入，未提交则整体不存在 | 否 |
| 重新索引 | 版本 +1，成功后删旧版本，可重复执行 | 否 |
| 模型版本变化 | `embed_model` 变化触发全库重建、版本递增；检索按 `embed_model` 过滤 | 否（旧模型向量不参与） |

关键点：**「可见性」由 `state.status='completed' AND chunk.index_version=state.version` 决定**，而不是「表里有行就能搜」，从根上杜绝半成品与旧块混入。

## 六、需要批准的代码改动（本轮未改）

| 文件 | 改动 | 原因 | 风险 |
| --- | --- | --- | --- |
| `src/services/ai.ts` | `callEmbeddings` 带 `dimensions:1024`、按 `index` 回填、断言维度=1024 | 否则默认 2048，与库设计不符 | 低，可回滚 |
| `supabase/functions/ai-proxy/index.ts` | embedding 分支透传并钳制 `dimensions`，校验 64 条/3072 token | 代理当前不透传维度 | 需重新部署函数 |
| `src/lib/chunk.ts`（新增） | 结构化切分 | AI-02 核心 | 无运行时影响，先只做纯函数 |
| `supabase/functions/ai-index/index.ts`（新增） | 索引函数 | 建索引入口 | 部署后才生效 |

## 七、迁移 SQL 草案（仅审查，不执行）

```sql
-- AI-02 草案：article_chunks + 状态表 + RLS + 检索 RPC（未执行）
create extension if not exists vector;

create table if not exists public.article_chunks (
  id             uuid primary key default gen_random_uuid(),
  article_id     uuid not null references public.articles(id) on delete cascade,
  user_id        uuid not null references public.profiles(id) on delete cascade,
  index_version  int  not null,
  chunk_index    int  not null,
  heading_path   text not null default '',
  content        text not null,
  content_hash   text not null,
  token_count    int  not null default 0,
  embedding      vector(1024),
  embed_model    text not null default 'embedding-3@1024',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (article_id, index_version, chunk_index)
);

create index if not exists article_chunks_lookup_idx
  on public.article_chunks (article_id, index_version);
create index if not exists article_chunks_user_idx
  on public.article_chunks (user_id);
create index if not exists article_chunks_hnsw_idx
  on public.article_chunks using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64)
  where embedding is not null;

create table if not exists public.article_index_state (
  article_id uuid primary key references public.articles(id) on delete cascade,
  status     text not null default 'none'
             check (status in ('none','pending','processing','completed','failed')),
  version    int not null default 0,
  attempts   int not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);

alter table public.article_chunks enable row level security;
alter table public.article_index_state enable row level security;

create policy "chunks readable with article" on public.article_chunks
  for select to anon, authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_chunks.article_id
      and a.is_removed = false
      and (a.status = 'published' or a.author_id = auth.uid())
  ));

create policy "chunks writable by owner" on public.article_chunks
  for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from public.articles a
    where a.id = article_chunks.article_id and a.author_id = auth.uid()
  ));

create policy "chunks updatable by owner" on public.article_chunks
  for update to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_chunks.article_id and a.author_id = auth.uid()
  ))
  with check (user_id = auth.uid());

create policy "chunks deletable by owner" on public.article_chunks
  for delete to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_chunks.article_id and a.author_id = auth.uid()
  ));

create policy "index state readable by author" on public.article_index_state
  for select to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_index_state.article_id and a.author_id = auth.uid()
  ));

-- 状态写入由 definer 函数完成（避免客户端直接改），此处省略函数体，随实施提交

create or replace function public.match_article_chunks(
  query_embedding vector(1024),
  match_count int default 10
)
returns table (chunk_id uuid, article_id uuid, heading_path text, content text, similarity float)
language sql
security invoker
set search_path = public
stable
as $$
  select c.id, c.article_id, c.heading_path, c.content,
         1 - (c.embedding <=> query_embedding) as similarity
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
```

未包含（需实施时补）：状态流转函数、`ai-index` 的写入函数、索引状态触发器（或前端调用）。

## 八、实施顺序与验收

| 阶段 | 内容 | 验收标准 |
| --- | --- | --- |
| P0 | 迁移脚本评审 + 本地 PGlite 干跑（不连线上库） | 脚本可重复执行两次无报错；RLS 用例通过 |
| P1 | 迁移 A：vector + chunks + state + RLS + RPC | 线上执行后：匿名只读已发布；作者可见自己草稿；他人草稿 0 行 |
| P2 | `chunk.ts` 切分 + 单测 | 代码块不被切断；标题路径正确；重叠去重；幂等 hash 稳定 |
| P3 | `ai-index` 函数（先落块、不写向量） | 新发/改/删三态正确，`embedding` 允许为 NULL |
| P4 | 接通 embedding（维度 1024） | 维度=1024、条数一致、1113 归为额度不足不重试 |
| P5 | 回填现有文章 | 3 篇全部 completed；重复回填不重复计费 |
| P6 | 检索接入（AI-03） | 召回/延迟对比基线有提升，且不返回草稿 |

当前可执行到 P0 的「评审」；P0 的本地干跑需要你允许安装/使用 PGlite + pgvector（只在本机）。

## 九、仍缺的条件

1. 智谱 embedding 额度（1113 未解决前，P4/P5 无法真实验收）。
2. 代码改动批准（`ai.ts` 维度与 index 映射、`ai-proxy` 透传维度）。
3. 迁移执行批准（P1）。
4. 是否需要「作者可检索自己的草稿」——当前设计允许；若你希望只检索已发布，改一行 WHERE 即可。

## 十、证据分级

| 结论 | 级别 |
| --- | --- |
| `articles` 无 `ai_index_status`（42703）、有 `cover_url`；现有 3 篇已发布文章及字数/标题/代码块统计 | **数据库实测** |
| `callEmbeddings` 未传 dimensions、按数组顺序取值；代理只转发 model/input；guard_columns 行为 | **代码实测** |
| 智谱端点、参数、维度枚举、批量上限、响应结构、错误码 | **官方 OpenAPI 文档** |
| 1024 维向量质量、中文召回效果、真实延迟与计费 | **未验证（额度不足）** |
| HNSW 参数、RLS 策略性能、回填耗时 | **设计推断，未实测** |

# AI-02 第四轮执行前项目现状核对（2026-12-29）

> 只读核对：git、文档、线上库结构探测、代码检索。未改代码、未迁移、未推送。

## 一、Git 与文档

- 分支：main，本地 main...origin/main [ahead 7]，工作区仅有本轮新增的两份测试报告待提交。
- 基准提交 2a83c31 存在（git cat-file -t 返回 commit）。
- 第四轮报告 docs/ai-02-review-round4-20261229.md 存在；前三轮报告齐全。

## 二、线上数据库现状（只读探测）

对 Supabase REST 直接查询三张设计中的表，均返回 404 PGRST205（表不存在）：

| 表 | 探测结果 |
| --- | --- |
| article_chunks | 不存在 |
| article_index_state | 不存在 |
| article_index_current | 不存在 |

此外 articles.ai_index_status 列此前已实测不存在（42703）。结论：AI-02 是纯新增，没有任何已落地的索引结构。

## 三、代码现状

| 能力 | 现状 | 证据 |
| --- | --- | --- |
| Chat 调用 | 已实现，AI-01 后带 requestId/错误分类 | src/services/ai.ts |
| Embedding 调用 | 已实现，但**不传 dimensions**，默认会得到 2048 维 | callEmbeddings（ai.ts:442） |
| 向量维度校验 | 只校验条数与同批一致，不校验等于 1024 | assertEmbeddingMatrix（ai.ts:475） |
| 服务端代理 | 已有 embeddings 分支，但**不透传 dimensions** | ai-proxy:130-132 |
| 分块 | 未实现 | 无 chunk 模块 |
| 索引写入 | 未实现 | 无 stage/finalize 调用 |
| 向量检索 | 未接入 | 全站无 match_article_chunks 引用 |
| 索引状态 UI | 未实现 | 无 ai_index_status / pending 处理 |

## 四、已实现 / 未实现

已实现：Chat、BM25 检索、可选向量重排（默认未配置）、代理鉴权与配额、AI-01 的错误分类与日志。

未实现：article_chunks 及三张表、分块、索引函数、版本指针、RLS/RPC、索引状态展示、重建入口。

## 五、设计与现有代码不一致

1. 设计固定 1024 维，代码不传 dimensions（智谱默认 2048）——直接冲突。
2. 设计按 data[].index 对齐，代码按数组顺序取值——批量时可能错位。
3. 设计依赖版本指针与 stage/finalize 流程，代码没有任何写入路径。
4. 设计 RPC 限 50 条，前端 topK 上限 10——不冲突，但需在 UI 说明。
5. 设计以 pending/processing/completed/failed 展示状态，前端无对应字段与组件。

## 六、潜在安全漏洞（设计层面，需实施时落实）

- 若 definer 函数忘记 revoke public/anon，anon 可调用写函数；迁移必须同时写 GRANT。
- 若 RPC 改为 definer 且漏掉 owner 条件，会绕过 RLS。
- chunk 若保留可写策略，存在伪造 owner_id 的入口；设计已改为全部 revoke、只走函数。
- 状态表若对 anon 开放，会泄露 attempts/last_error；设计保持 authenticated-only。

## 七、可能影响现有业务的改动

- 新增触发器会在 articles 的 INSERT/UPDATE 上写入状态表；仅加开销，不改文章数据。
- 若触发器异常，会影响保存文章；迁移前需在本地验证触发器不阻断写入。
- 现有 AI 问答在索引完成前仍走 BM25，不受影响；接入 RPC 后才切换检索路径。

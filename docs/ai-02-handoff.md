# AI-02 交接说明（给接手的 AI / 2026-12-29）

## 一、当前仓库状态

| 项 | 值 |
| --- | --- |
| 本地路径 | D:\Project\KnowledgeHub |
| 远端 | https://github.com/yltdbzy/KnowledgeHub.git |
| 分支 | main（本地 ahead 8，尚未 push） |
| 最新提交 | 43d59c8（docs：第四轮执行审查与测试报告） |
| 工作区 | 干净，无未跟踪文件 |

## 二、已完成的工作

1. AI-01：统一 Chat/Embedding 错误分类、requestId 与耗时日志、向量维度校验、设置页双探针（提交 c9e9f42）。
2. 基线：23 道题真实调用（glm-4-flash），报告 docs/ai-baseline-20261229.md。
3. AI-02 设计四轮：版本指针表 article_index_current、chunks RLS 只放当前版本、
   begin/stage/set_embedding/finalize/abort 令牌校验、source_epoch/source_hash、owner_id 只审计。
4. 隔离环境实跑 27/27：PGlite 0.4.1 + pgvector 0.8.1（本机无 Docker），报告
   docs/ai-02-pgvector-test-report.md、docs/ai-02-concurrency-test-report.md。

## 三、当前卡点

| 卡点 | 说明 |
| --- | --- |
| Embedding 额度 | 智谱返回 1113「余额不足或无可用资源包」；chat 正常。解决前无法真实向量化 |
| 代码硬冲突 | ai.ts 未传 dimensions（默认 2048）、按数组顺序而非 data[].index；ai-proxy 不透传 dimensions |
| 真并发未验 | 本机无 Docker / Postgres，PGlite 单连接，只能做时序逻辑验证 |
| 迁移未执行 | P1 未批准；线上三张表均不存在 |

## 四、接手前必须知道的约束

- 不得修改 Supabase 真实数据库，不得执行 P1 迁移，除非用户明确批准。
- 不得修改 AI 配额逻辑（consume_ai_quota 保持现状）。
- 不得消耗真实 embedding 额度（1113 未解决）。
- 改动要小步、可回滚；提交信息用中文，格式与现有历史一致。
- 不允许 push；只提交本地，由用户自行推送。

## 五、下一步任务（按优先级）

1. 修两处硬冲突（需用户批准后做）：
   - src/services/ai.ts：callEmbeddings 传 dimensions:1024；按 data[].index 回填；断言维度=1024。
   - supabase/functions/ai-proxy/index.ts：embedding 分支透传 dimensions 并钳制 1024。
2. 在真实 PostgreSQL 或 Docker 上补跑真并发与 HNSW（见 docs/ai-02-concurrency-test-report.md 的待办表）。
3. 用户解决额度后，实施迁移 P1 与回填；否则先落块、embedding 留空。
4. 只有以上齐备，才进入 AI-03 检索切换。

## 六、给接手 AI 的提示词（可直接粘贴）

你是 KnowledgeHub 的接手工程师。仓库在 D:\Project\KnowledgeHub（main，最新 43d59c8）。
先按顺序读：docs/ai-02-review-round4-20261229.md、docs/ai-02-round4-execution-audit.md、
docs/ai-02-pgvector-test-report.md、docs/ai-02-concurrency-test-report.md、
docs/ai-02-code-compatibility-audit.md、docs/ai-02-round5-recommendations.md。

现状：AI-02 只完成设计与隔离验证，未迁移；embedding 额度不可用（1113）；
代码有两处硬冲突（ai.ts 不传 dimensions、按数组顺序而非 index；ai-proxy 不透传 dimensions）。

严格约束：不执行真实数据库迁移；不改 AI 配额；不消耗 embedding 额度；不 push；
改动前先列出文件与原因，等我批准；每步给出实跑证据，不要凭代码推测通过。

当前任务：先修上面两处代码硬冲突（等待我批准），再补真并发测试，最后才谈 P1。

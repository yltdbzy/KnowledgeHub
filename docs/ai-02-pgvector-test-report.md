# AI-02 pgvector 测试报告（2026-12-29）

> 环境：本机无 Docker、无 psql、WSL 未安装，改用 PGlite 0.4.1（WASM PostgreSQL 16）+ pgvector 0.8.1，在临时目录运行；未连接任何真实 Supabase。

## 环境事实

| 项 | 值 |
| --- | --- |
| Docker | 未安装（docker: command not found） |
| psql / pg_ctl | 不存在 |
| WSL | 未安装 |
| 替代方案 | PGlite 0.4.1，pgvector 扩展版本 0.8.1 |
| 数据隔离 | 内存库，进程结束即销毁 |

## 覆盖与结果

| 编号 | 用例 | 结果 | 证据 |
| --- | --- | --- | --- |
| T11 | INSERT 后生成 pending/epoch=1 | 通过 | [{"status":"pending","version":0,"source_epoch":1},{"status":"pending","version":0,"source_epoch":1},{"status":"pending","version":0,"source_epoch":1} |
| T1 | 1 个 chunk 原子切换 | 通过 | pointer=1 chunks=1 ids=1 |
| T2 | 10 个 chunk 原子切换 | 通过 | pointer=2 chunks=10 ids=10 |
| T3 | 100 个 chunk 原子切换 | 通过 | pointer=3 chunks=100 ids=100 |
| T5 | 每篇文章只有一行当前指针 | 通过 | rows=1 |
| T7 | anon 只见已发布当前版本 | 通过 | [{"article_id":"11111111-1111-1111-1111-111111111111","c":100}] |
| T8 | anon 读草稿=0 | 通过 | rows=0 |
| T9 | 作者读自己草稿 | 通过 | [{"article_id":"11111111-1111-1111-1111-111111111111"},{"article_id":"22222222-2222-2222-2222-222222222222"}] |
| T10 | 作者读他人草稿=0 | 通过 | [{"article_id":"11111111-1111-1111-1111-111111111111"},{"article_id":"22222222-2222-2222-2222-222222222222"}] |
| T6 | 历史版本对 anon 不可见 | 通过 | rows=0 |
| T6b | 历史版本对作者也不可见 | 通过 | rows=0 |
| T12 | 更新后旧任务 finalize 失败 | 通过 | stale task |
| T12b | 更新后 pending/epoch+1/指针删除 | 通过 | {"status":"pending","source_epoch":5} ptr=0 |
| T13 | 第二个 worker begin 被拒 | 通过 | {"b1":{"version":5,"epoch":5}} |
| T13b | 租约过期可接管 | 通过 | {"version":6,"epoch":5} |
| T14 | 旧 worker abort 不影响新任务 | 通过 | {"abort":{"ok":false},"state":{"version":7,"locked_by":"w4","status":"processing"}} |
| T15 | 作者变更后 chunks 与指针清空 | 通过 | {"c":0,"p":0} |
| E1 | chunk 数量不匹配被拒 | 通过 | count mismatch 1 vs 2 |
| E2 | 空 embedding 被拒 | 通过 | empty embedding 1 |
| E3 | epoch 不匹配被拒 | 通过 | stale task |
| E4 | worker 不匹配被拒 | 通过 | stale task |
| E5 | version 不匹配被拒 | 通过 | stale task |
| E6 | 重复 abort 返回 false | 通过 | {"ok":false} |
| T16 | anon 调 RPC 正常 | 通过 | rows=3 |
| T16b | match_count 上限 50 | 通过 | rows=3 |
| HNSW | HNSW 索引存在且可用 | 通过 | Limit  (cost=4.01..4.76 rows=5 width=24) /   ->  Index Scan using article_chunks_hnsw_idx on article_chunks  (cost=4.01..47.62 rows=289 width=24) /    |
| D1 | 2048 维被 vector(1024) 拒绝 | 通过 | expected 1024 dimensions, not 2048 |

## 未覆盖

- 真实 Docker/PostgreSQL 的多会话并发（PGlite 单连接）。
- Supabase 的 auth.uid() 真实实现与 PostgREST 行为（测试用 current_setting 模拟）。
- 真实 1024 维 embedding（智谱额度 1113 未解决）。

## 结论

pgvector 类型与维度约束、HNSW 索引创建、当前版本指针切换（1/10/100 块）、历史版本对 anon 与作者均不可见、anon 调 security invoker RPC 正常，均通过；未发现权限不足或版本错乱。
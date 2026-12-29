# AI-02 第五轮建议与风险复核（2026-12-29）

## 一、第四轮设计的十个风险点复核

| 风险 | 结论 | 建议 |
| --- | --- | --- |
| 1. 删指针导致重建期无结果 | 一致性问题已解决，体验有代价 | 个人库重建在秒级，建议保留；若介意，改为保留旧指针直到新版本完成 |
| 2. finalize 与内容更新竞态 | 已封堵 | finalize 锁 state 行 + hash 校验；更新先提交则 finalize 报 stale；finalize 先提交则更新随后删指针 |
| 3. source_hash 是否只在 finalize | 建议折中 | stage 用 epoch 快速判断，finalize 强制重算 hash；100 块约 10-20ms，可接受 |
| 4. 历史清理误删新版本 | 无风险 | 只删 index_version 小于当前版本，且在同事务切指针之后 |
| 5. HNSW 部分索引是否匹配查询 | 匹配 | 查询带 embedding is not null 与指针版本；PGlite 实测可建、规划器可用 |
| 6. RLS 与 definer 绕过 | 需纪律 | 读走 invoker；写函数 definer 但内置 owner 校验并 revoke public/anon |
| 7. search_path 是否固定 | 必须固定 | 所有 definer 函数 set search_path = public |
| 8. 参数伪造 worker | 不可行 | worker 必须与 state.locked_by/version/epoch 同时匹配，而 begin 仅作者可调 |
| 9. 是否需要幂等键 | 已有等效机制 | begin 单条 UPDATE + version 递增；重复触发返回 0 行；可选加 request_id 日志 |
| 10. reset/abort/finalize 异常中断 | 设计覆盖 | abort 只删自己版本；finalize 原子；中断留 processing，10 分钟后可接管 |

## 二、P1 迁移前的条件清单

| 条件 | 状态 |
| --- | --- |
| 迁移 SQL 评审 | 完成（第四轮草案） |
| 隔离环境验证 | 部分完成：PGlite 27/27，通过 |
| pgvector/HNSW | 已在 PGlite 验证（pgvector 0.8.1），真实 Docker 未验 |
| 真并发测试 | 未完成（无 Docker/Postgres） |
| 代码改动（维度、index 对齐、代理透传） | 未批准、未实施 |
| embedding 额度 | 仍 1113，未解决 |
| 回填与索引函数 | 未实现 |

## 三、建议的下一步

1. 批准并实施两处代码修复（ai.ts 维度与顺序、ai-proxy 透传），这是索引能写对的前提。
2. 在本机安装 Docker Desktop（或提供可用的 PostgreSQL 连接串），跑一遍真并发与 HNSW 压测。
3. 解决 embedding 额度后再跑回填；否则可先落块不写向量。
4. 迁移 P1 与代码改动分开提交，便于回滚。

## 四、需要人工决策

- 更新期是否接受「索引重建前无结果」。
- 是否为「作者可检索自己草稿」保留 anon 与 authenticated 两套策略（当前设计：是）。
- 是否允许安装 Docker 或使用外部 PostgreSQL 做真并发验证。

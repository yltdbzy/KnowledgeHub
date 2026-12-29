# AI-02 代码兼容性审查（2026-12-29）

> 只审查，不修改业务代码。

| 检查项 | 结论 | 证据与影响 |
| --- | --- | --- |
| 1. embedding 维度与 vector(1024) 一致 | **不一致** | callEmbeddings 未传 dimensions，智谱默认 2048；建表后写入会被 vector(1024) 拒绝 |
| 2. ai-proxy 透传 dimensions | **未透传** | 代理 payload 只有 model + input，需增加 dimensions 并钳制 1024 |
| 3. 模型是否支持 1024 维 | 官方文档支持（256/512/1024/2048），未实测 | 额度 1113，无法真实调用 |
| 4. chunk 写入是否带 version/epoch/worker | 未实现 | 无写入代码；设计令牌四元组已定义 |
| 5. 检索 RPC 是否用当前指针 | 未接入 | 全站无 match_article_chunks 引用，仍是客户端 BM25 |
| 6. 检索数量是否 ≤50 | 设计满足 | RPC limit 钳制 50；前端 topK 上限 10，更严 |
| 7. 前端是否处理四种状态 | 未实现 | 无 ai_index_status 字段与组件 |
| 8. 内容修改是否触发重建 | 设计有，代码无 | 触发器方案已定；前端保存后无需额外调用 |
| 9. 删除/作者变更/取消是否残留 | 设计覆盖 | 删除走外键级联；作者变更触发器；abort 按版本删除 |
| 10. 请求失败是否残留半成品 | 设计可控 | stage 行无指针不可见；finalize 单事务；失败 abort 清理 |

## 需要改动的代码（待批准，未改）

- src/services/ai.ts：callEmbeddings 增加 dimensions:1024、按 data[].index 回填、断言维度等于 1024。
- supabase/functions/ai-proxy/index.ts：embedding 分支透传 dimensions 并钳制；校验仍限 32 条 / 2000 字符（低于官方 64 条 / 3072 token）。
- 新增 src/lib/chunk.ts 与 supabase/functions/ai-index/index.ts（AI-02 实施阶段）。

## 结论

当前代码与第四轮数据库设计存在两处硬冲突（维度、顺序），必须在 P1 迁移前修复，否则写入必然失败或向量错位。其余为尚未实现的增量能力，不影响现有功能。

# AI-02 并发与任务安全测试报告（2026-12-29）

> 限制：PGlite 是单连接 WASM 实例，无法建立两个真正并发的会话。以下用例按并发时序逐步执行，能证明令牌校验与状态机拒绝旧任务，但**不能替代真实并发压测**。

## 逻辑级结果

| 编号 | 用例 | 结果 | 证据 |
| --- | --- | --- | --- |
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

## 真并发待办（需 Docker/PostgreSQL）

| 用例 | 做法 | 判定 |
| --- | --- | --- |
| T12 真并发 | 会话 A finalize 时会话 B update 文章 | 若 update 先提交，finalize 必须报 stale |
| T13 真并发 | 两会话同时 begin | 只允许一行 RETURNING |
| T14 真并发 | 旧 worker abort 与新 worker finalize 同时 | 新版本指针与数据不受影响 |
| 租约竞态 | 锁过期瞬间两个 worker 同时 begin | 仍只有一个成功 |

## 结论

顺序执行下：旧 epoch/hash/worker 的写入与 finalize 均被拒绝，旧 worker abort 不影响新任务，作者变更清理彻底。真并发仍未验证。
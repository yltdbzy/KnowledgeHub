# AI-02 第七轮独立验收报告（2026-12-29）

> 验收对象：工作区未提交的第六轮改动，基准提交 `10665db`（main）。
> 验收方式：只读审查 + 重跑测试。本轮未改代码、未 commit/push、未连接数据库、未执行 P1、未调用真实 embedding。
> 环境：Windows + git-bash，Node v22.22.3，vitest 4.1.12；本机无 deno / docker / psql。

## 一、修改文件清单

验收开始时 `git status --porcelain` 只有 4 项代码文件（本报告生成为第 5 个文件，不属于第六轮代码改动）：

| 文件 | 状态 | 变更规模 | 内容 |
| --- | --- | --- | --- |
| `src/services/ai.ts` | 已修改 | +43 / −7 | 固定 1024 维、请求体透传 dimensions、按 `data[].index` 回填、维度断言 |
| `supabase/functions/ai-proxy/index.ts` | 已修改 | +18 / −2 | body 接收 dimensions、扣配额前校验、上游 payload 透传 |
| `supabase/functions/ai-proxy/embedding-dimensions.ts` | 新增 | 23 行 | 维度纯函数（缺省 1024、允许 256/512/1024、>1024 钳制） |
| `src/services/ai-embedding.node.test.ts` | 新增 | 251 行 / 9 例 | 请求体、维度拒绝、index 对齐、缺/重 index、helper 边界 |

`git diff --stat`：2 个已跟踪文件共 **61 insertions / 9 deletions**。`git diff --check` 无输出，退出码 0。

### 意外修改检查

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 是否存在意外修改 | 未发现 | 仅上述 4 个代码文件（外加本报告）；`package.json`、`package-lock.json`、`vite.config.ts`、`vitest.node.config.ts`、`tsconfig.check.json`、`.env.example` 均无 diff |
| 是否覆盖已有功能 | 未发现代码删除 | diff 只有 9 行删除，均为 `callEmbeddings` 旧请求体/旧取向量逻辑；Chat、检索、导出、配额逻辑未动 |
| 是否存在调试代码 | 产品代码无新增 | 新增行无 `console.*` / `debugger` / TODO；`ai.ts:293-294、573、651、731、757` 的日志为既有代码，diff 未触碰 |
| 是否存在不必要配置修改 | 无 | 配置文件 diff 为空；无新增依赖 |
| dist / 构建产物 | 未被覆盖 | `dist/index.html` 存在，`dist/assets` 仍为 30 项；本轮构建写入临时 outDir |
| 行尾 | 仅提示，不影响 diff | git 提示 LF 将被 CRLF 替换；diff 未出现整文件重写 |

## 二、代码审查结果

### 2.1 Embedding 维度

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 直连路径使用 1024 | 通过 | `ai.ts:462-466`，payload 带 `dimensions: EMBEDDING_DIMENSIONS`（常量 1024，`:443`） |
| 代理路径使用 1024 | 通过 | `ai.ts:462` 代理 body 带 `dimensions: 1024`；`ai-proxy/index.ts:123` 缺省 1024 |
| 两条路径一致 | 通过 | 前端两条分支共用同一常量；测试 `:113-146` 分别断言直连与代理请求体 |
| 是否存在绕过维度校验的入口 | 未发现 | `callEmbeddings` 为模块私有，仅 `testAiEmbedding`（`:546`）与 `semanticRerank`（`:561`）调用；全仓无其他 `/embeddings` 请求 |
| 索引写入路径是否都用 1024 | **无法验证（未实现）** | 全仓检索 `article_chunks` / `set_embedding` / `finalize_index` / `begin_index` / `ai_index` 均为 0 命中；当前没有任何写入路径 |
| 错误维度是否被静默接受 | 未发现 | `ai.ts:506-510` 在矩阵校验后断言 `dimension === 1024`，否则 `bad_embedding`；测试 `:148-159` 证明 2048 被拒 |

结论：**现有两条 embedding 调用路径都固定 1024，且没有旁路**；但“所有索引写入路径”目前不存在，不能做出通过结论，只能作为未来 `ai-index` 的硬要求。

### 2.2 Index 对齐

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 批量严格按 index 对齐 | 通过 | `ai.ts:488-504` 用 `ordered[item.index]` 回填；测试 `:175-201` 用乱序 `0,2,1,3` 证明置顶正确 |
| 是否可能重复使用同一向量 | 未发现 | 同一 index 第二次写入触发 `向量 index 重复`（`:500`）；测试 `:228-250` |
| 是否可能输入输出错位 | 未发现（批量缺 index 会报错） | `rows.length !== inputs.length` 先拒绝；批量无 index 时 `index=-1` → 报错（`:493-498`）；测试 `:203-226` |
| 单条兼容是否只适用单条 | 通过 | 仅 `rows.length === 1` 时按位置 0 兼容（`:491`）；多条的缺 index 不会走兼容 |
| 槽位完整性 | 通过 | `ordered` 的空洞交给 `assertEmbeddingMatrix`，报“第 i 条向量为空”（`ai-errors.ts:95-98`） |

边界说明：`if (ordered[index])` 对 `null` 向量不会触发重复检测，但随后 `assertEmbeddingMatrix` 会以“为空”拒绝，不会静默复用；不构成通过漏洞。

### 2.3 Proxy

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| dimensions 是否正确透传 | 通过（源码） | `ai-proxy/index.ts:148` 上游 payload 带 `dimensions`；`:7` 引入纯函数 |
| 非法维度是否在扣配额前拒绝 | 通过 | 解析在 `:122-129`，`consume_ai_quota` 在 `:139`，`auth.getUser` 在 `:136`；非法值直接 400 |
| 文本 embedding 是否受影响 | 未发现 | embeddings 分支独立；chat payload 未改 |
| 其他 AI 功能是否受影响 | 未发现 | 仅 `callEmbeddings` 与代理 embeddings 分支；Chat/点评/建议代码未改 |
| 代理端到端是否执行 | **未执行** | 本机无 Deno；仅做纯函数单测与 TS 语法解析 |

### 2.4 错误处理

| 场景 | 结论 | 证据 |
| --- | --- | --- |
| API 超时 | 沿用既有实现 | 前端 `fetchWithTimeout`（`ai.ts:232-245`）；代理 `AbortSignal.timeout`（`index.ts:157`） |
| 返回结构不合法 | 会拒绝，但分类可能退化 | `data` 非数组时 `rows.length` 不匹配 → `bad_embedding`；若对象自带 `length` 则在 `entries()` 处抛 TypeError（非 AiRequestError），不会静默接受 |
| 向量缺失 | 拒绝 | `assertEmbeddingMatrix` 报“第 i 条向量为空” |
| 维度错误 | 拒绝 | 2048 响应 → `bad_embedding`（测试 `:148-159`） |
| 批量部分失败 | 拒绝并降级 | 条数不符直接抛错；`semanticRerank` 捕获后退回词法（`ai.ts:572-575`） |
| 重试导致重复写入 | 不适用 | 当前无任何 embedding 写库路径；重试只会重复读/重排 |
| JSON 解析失败 | 分类为 `invalid_json` | `ai.ts:333-338` |

## 三、测试实际结果

| 命令 | 结果 | 关键输出 |
| --- | --- | --- |
| `npm test` | **失败（环境）** | `EPERM mkdir node_modules/.vite-temp`，退出码 1；与代码无关 |
| `vitest run --configLoader runner --config vitest.node.config.ts src/services/ai-embedding.node.test.ts` | 通过 | `9 tests passed`，457ms；`[aligned] top = 量子计算入门` |
| `vitest run --configLoader runner --config vitest.node.config.ts` | 通过 | `9 files / 59 tests passed`，676ms |
| `npm run typecheck` | 通过 | 无输出，退出码 0 |
| `vite build --configLoader runner --outDir %TEMP%/kh-ai02/dist-round7` | 通过 | `✓ built in 1.50s`，退出码 0；未写现有 dist |
| `git diff --check` | 通过 | 无输出，退出码 0 |
| 代理两个 TS 文件语法解析 | 通过 | `parseDiagnostics = 0`；`embedding-dimensions.ts` 单独 tsc 退出码 0 |

测试细节：

- 独立 embedding 测试 9 例覆盖：helper 缺省/钳制/非法值；直连与代理请求体 1024；2048 拒绝；单条缺 index 兼容；乱序 index 置顶；批量缺 index 降级；重复 index 拒绝。
- 乱序用例输入为 `[量子计算入门, 量子门进阶, 量子算法笔记]`，置顶为 `量子计算入门`，与 index 对齐预期一致。
- 缺 index 告警为“第 1 条向量缺少有效 index（undefined）”；重复 index 告警为“向量 index 重复：0”。
- 未调用真实智谱；未连接数据库；未执行迁移。

## 四、安全问题

| 编号 | 问题 | 级别 | 影响与建议 |
| --- | --- | --- | --- |
| S1 | 代理允许 256/512 维 | 中低 | 模型支持，但数据库是 `vector(1024)`；未来若索引写入误用 256/512，写入必失败。建议 AI-02 阶段只允许 1024，或把维度与目标表绑定，不接受任意客户端值 |
| S2 | >1024 静默钳制到 1024 | 中低 | 调用方请求 2048 会无提示拿到 1024，契约不一致。当前客户端只发 1024 且断言 1024，无现网影响；建议改为 400，而不是静默降级 |
| S3 | 1024 断言同时作用于语义重排 | 中 | 配置 768/1536 维自定义模型（如 nomic-embed-text）时，重排会失败并退回词法，设置页自检显示“维度不符”。这是第六轮引入的行为变化，不是崩溃；若需兼容，应把索引维度与重排维度解耦 |
| S4 | dimensions 无条件发送 | 中低 | 不支持该字段的 OpenAI 兼容服务可能 400；未做供应商矩阵实测。当前主用智谱，影响有限 |
| S5 | 非法维度在登录校验前返回 400 | 低 | 未登录调用者得到 400 而非 401；不泄露数据、不消耗配额，仅为响应顺序差异 |
| S6 | 配额在上游调用前扣除 | 低（既有） | 上游失败/超时仍消耗额度；第六轮未改配额逻辑，非本轮引入 |
| — | key/token 是否泄漏 | 通过 | aiFetch 日志仅 host/path/status/耗时（`ai.ts:276-296`）；代理错误为通用文案；测试无密钥 |
| — | 是否改动配额逻辑 | 通过 | diff 未触碰 `consume_ai_quota` |
| — | 是否新增调试后门 | 通过 | 产品代码无新增 console/debugger；测试中的 `console.log` 仅用于诊断 |

## 五、代理维度策略复核（只结论，未改代码）

| 规则 | 结论 | 理由 |
| --- | --- | --- |
| 缺省 dimensions = 1024 | **保留** | 与 `vector(1024)`、前端常量、HNSW 设计一致；老客户端不传也能得到可入库维度 |
| 允许 256 / 512 | **建议收紧，不建议长期保留** | 智谱支持，但本项目没有 256/512 的表与索引；开放只会给未来写入留下错配入口。若确需小维度，应绑定到明确用途，而不是任意客户端入参 |
| 大于 1024 钳制 | **建议改为拒绝** | 静默 2048→1024 会让调用方误判实际维度；当前客户端不受影响，但网关契约应显式 |
| 是否只允许 1024 | **AI-02 阶段建议只允许 1024** | 当前唯一调用方固定 1024、数据库固定 1024、无第二种用途；单值策略最易审计。多模型/多维度是后续需求，等有对应表再放开 |

补充：智谱 embedding-3 官方支持 256/512/1024/2048，默认 2048；本项目选 1024 是为 pgvector 与 HNSW。上述建议是“按当前调用场景收紧”，不是否认模型能力。

## 六、遗留风险

1. **真实 1024 维未验证**：智谱额度 1113 未解决，无法证明上游接受 `dimensions: 1024`；当前只有 mock 证据。
2. **代理未端到端**：无 Deno，`index.ts` 的接线（import、payload、配额顺序）只做了源码与语法检查，未实际发请求。
3. **无索引写入路径**：`ai-index` 未实现，“所有写入都用 1024”无法验收；未来写入必须复用同一维度并断言。
4. **自定义模型回归**：768/1536 维模型的语义重排会退回词法；是否需要兼容需产品决策。
5. **供应商兼容**：dimensions 字段对非智谱 OpenAI 兼容服务的支持未实测。
6. **测试覆盖缺口**：超时、非数组返回、null 向量、256/512 代理实际透传未单测；代理分支无集成测试。
7. **前端/边缘常量重复**：两处 1024 各自维护，存在漂移风险；当前测试只能发现行为漂移，不能强制同源。
8. **行尾提示**：LF→CRLF 为 Windows 正常提示，不影响功能；提交时注意不要产生整文件换行 diff。
9. **真并发与 P1**：仍未做（用户已决定暂缓）；与本轮代码验收无冲突。

## 七、是否建议提交

**建议本地提交（不 push），提交前由人工确认代理策略的两个后续项。**

理由：

- 三处硬冲突已按设计修复，且有 59 例测试、typecheck、临时 outDir 构建的实跑证据；没有意外文件、配置或调试代码。
- 当前唯一调用方固定 1024，S1/S2 属于“未来调用方/未来写入”的潜在风险，不阻塞现路径；S3 是已知行为取舍，失败会降级而非崩溃。
- 建议提交信息（中文，示例）：`fix(ai): 嵌入固定 1024 维并按 index 对齐`。
- 提交后下一轮建议优先做两件事：代理只允许 1024（或把维度绑定到表）、把语义重排维度与索引维度解耦；这两项完成前，不要让 `ai-index` 写入路径上线。

若验收方要求“现有自定义 embedding 模型零回归”，则应先处理 S3/S4 再提交；否则按当前 1024-only 目标，可以提交。

---

**本轮未执行**：git commit、git push、真实数据库迁移、P1、真实 embedding 调用。等待人工验收。

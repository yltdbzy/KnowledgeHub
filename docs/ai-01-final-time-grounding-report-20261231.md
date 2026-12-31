# AI-01 时间证据关联最终修订与验收报告（2026-12-31）

> 仓库：`D:\Project\KnowledgeHub` ｜ 分支：`main` ｜ 基线 HEAD：`094be0535e02dd9bd73b3cfe64168782f650dc02`
> 本轮性质：最终修订轮（Final Round）；仅修改时间证据关联分析及其离线测试；未调用真实 GLM / Embedding，未连接数据库，未 commit / push。

## 1. 修改文件清单

| 文件 | 动作 | 说明 |
| --- | --- | --- |
| `src/lib/ai-time-grounding.ts` | 修改（工作区未跟踪新增文件，本轮重写内部实现） | 目标动作绑定、局部语境判断、日期归属与计划/实际/未来语义修正 |
| `src/services/ai-round4.node.test.ts` | 修改（工作区未跟踪新增测试文件） | 保留原 15 项并新增第 16–34 项（共 34 项）；其中测试 9 按 P0-4 语义修正 1 处断言（见第 3 节） |
| `docs/ai-01-final-time-grounding-report-20261231.md` | 新增（本报告） | 最终验收报告 |

未修改任何其他业务模块、配置或受保护文件；工作区中 `src/services/ai.ts` 的修改为第四轮遗留的未提交改动（本轮未触碰，diff 仍为 +3/-37）。

## 2. 每个问题的修复方式

### P0-1：识别真正的目标动作（状态与目标动作绑定）
- 不再用单独 `/开始/`、`/已经/`、`/正在/` 判断目标动作发生，也不再对整句使用单一排除词。
- 对每个局部动作片段，先定位目标动作锚点（“学习/学”或目标词项位置），只检查**锚点之前的前缀语境**：
  - 前缀含 `考虑/思考/琢磨` → 仅“考虑”，`actualStart=false`、`ongoing=false`、不记录日期；
  - 前缀含 `讨论/提及/谈到/聊到/说起/咨询/询问` → 仅提及/讨论，`actualStart=false`、不记录日期；
  - 前缀含 `计划/打算/准备/决定/希望/想要/将在/…` → 仅计划，`actualStart=false`、日期进入 `plannedDates`；
  - 只有前缀含实际开始线索（`开始`、`已经/已`、`正在/目前在…`）且**没有**上述阻断语境时，才判定 `actualStart=true`（`正在…` 同时置 `ongoing=true`）。
- 结果：`开始考虑学习 Java`、`已经考虑学习 Java`、`正在考虑学习 Java`、`开始计划学习 Java`、`开始讨论学习 Java` 均不再被识别为实际开始/进行中；`已经开始学习 Java`、`正在学习 Java`、`从…开始学习 Java` 正常识别。

### P0-2：修复整句跳过问题
- 移除整句 `if (NON_ACTUAL_CONTEXT_CUE.test(clause)) continue;` 的一刀切跳过逻辑。
- 将来源先按句读（`。！？；!?\n，,`）切分，再在每个分句内部按连接词（`并且/并/同时/但是/但/然而/然后/接着/随后/之后/后来/另外/此外/而且/而`）切出**局部动作片段**，逐片段按动作前缀判断语境：
  - “作者讨论了学习 Java，并从 2026 年 1 月 5 日开始学习 Java。” → 第一片段判定为讨论（不产生日期证据），第二片段“从 2026 年 1 月 5 日开始学习 Java”识别为实际开始，`linkedDates=['2026年1月5日']`；
  - “作者提及 Java 学习计划，但从 2026 年 1 月 8 日开始学习 Python。” → 目标词项含 `java`，Python 片段不匹配目标对象（不串用日期）；Java 提及片段不产生开始证据；
  - “作者听说别人从 2026 年 1 月 5 日开始学习 Java。” → 检测到传闻/第三方主体（`听说/据说/据报道/别人/其他人/他人/有人`），不认定为作者行为。

### P0-3：日期必须绑定目标动作
- 日期只从**目标动作锚点之前的同一局部片段**提取，并且仅在片段被判定为“实际开始”时进入 `linkedDates`、被判定为“计划”时进入 `plannedDates`；考虑/讨论/第三方/无关事件片段中的日期一律忽略。
- 结果：
  - “作者在 2026 年 1 月 5 日开始考虑学习 Java。” → 考虑语境，日期不进入 `linkedDates`，提示“资料没有提供具体开始时间/日期”；
  - “作者从 2026 年 1 月 5 日开始学习 Java。” → `linkedDates=['2026年1月5日']`、`actualStart=true`；
  - “作者 1 月 5 日参加考试，从 1 月 8 日开始学习 Java。” → 仅 `['1月8日']`；
  - “作者 1 月 5 日参加考试，计划 2 月 10 日开始学习 Java。” → `plannedDates=['2月10日']`、`linkedDates=[]`、`actualStart=false`；
  - “作者讨论了学习 Java，并从 1 月 8 日开始学习 Java。” → `linkedDates=['1月8日']`。

### P0-4：区分过去、当前和未来计划
- 不再依据“计划词 + 日期”或任何日期大小判断未来：`futurePlan` 仅在计划片段前缀中出现明确未来意向线索（`准备/将在/将从/将于/将要/会从/会在/预计/争取`）时为 `true`；仅“计划/打算 + 日期”不置 `futurePlan`。
- 不读取系统当前时间、不引入时钟或外部日期比较；无可靠日期比较条件时采用中性表述。字段语义：
  - `planOnly = hasPlanEvidence && !actualStart`（只有计划证据、没有实际开始证据）；
  - `plannedDates` 保留计划日期，`futurePlan` 仅由明确未来线索触发。
- 提示词：只有计划日期时使用“资料记录了计划/安排时间（计划时间…），但未确认实际执行状态”等中性表述，明确不得说成已经开始，也不得仅凭计划时间断言尚未开始（旧“未来计划（尚未开始）”的肯定式表述已移除）。
- **测试 9 调整说明**：原测试 9 的原文为“作者计划从 2027 年 1 月 5 日开始学习 Java。”，此前断言 `futurePlan=true` 属于“计划词 + 日期自动判未来”；按 P0-4 语义将该断言改为 `futurePlan=false`，测试保留、其余断言（计划日期 2027-01-05、非实际开始、提示允许计划时间但不能说已开始）不变；这是本轮唯一调整的旧断言，特此说明。

## 3. 原 15 项测试保留情况

- 原 15 项测试全部保留（无删除、无跳过），测试 1–8、10–15 的输入与断言未改；
- 仅测试 9 的 `expect(analysis.futurePlan).toBe(true)` 按 P0-4 改为 `false`（原因见上），其余断言保持不变；全部通过。

## 4. 新增测试清单（第 16–34 项，共 19 项）

所有测试均直接调用真实的 `analyzeTimeGrounding()` 与 `buildTimeGroundingHint()`，同时校验分析字段与提示词结果。

| 编号 | 来源 / 场景 | 关键断言 | 结果 |
| --- | --- | --- | --- |
| 16 | “作者在2026年1月5日开始考虑学习 Java。” | `actualStart=false`、`linkedDates=[]`、`plannedDates=[]`；提示“资料没有提供具体开始时间/日期”，不含“2026年1月5日”；状态问法也非实际开始 | 通过 |
| 17 | “作者已经考虑学习 Java。” | `actualStart=false`、`ongoing=false`、`planOnly=false`；性质为无明确开始记录，提示不含实际开始文案 | 通过 |
| 18 | “作者目前正在考虑学习 Java。” | `actualStart=false`、`ongoing=false`；提示不含实际开始文案及“目前正在学习” | 通过 |
| 19 | “作者开始计划学习 Java。” | `actualStart=false`、`ongoing=false`、`planOnly=true`；提示“不得把计划说成已经开始” | 通过 |
| 20 | “作者已经开始学习 Java。” | `actualStart=true`；提示含“资料已明确说明实际是否已经开始” | 通过 |
| 21 | “作者目前正在学习 Java。” | `actualStart=true`、`ongoing=true`；提示含实际开始与“目前正在学习” | 通过 |
| 22 | “作者讨论了学习 Java，并从2026年1月5日开始学习 Java。” | `linkedDates=['2026年1月5日']`、`actualStart=true`；提示包含该日期且不落入“无具体开始时间” | 通过 |
| 23 | “作者提及 Java 学习计划，但从2026年1月8日开始学习 Python。” | `linkedDates=[]`、`plannedDates=[]`、`actualStart=false`；提示不含“2026年1月8日/1月8日” | 通过 |
| 24 | “作者听说别人从2026年1月5日开始学习 Java。” | `actualStart=false`、`linkedDates=[]`；提示无日期、无实际开始文案 | 通过 |
| 25 | “作者1月5日参加考试，从1月8日开始学习 Java。” | `linkedDates=['1月8日']`、`actualStart=true`；提示含“1月8日”不含“1月5日” | 通过 |
| 26 | “作者1月5日参加考试，计划2月10日开始学习 Java。” | `linkedDates=[]`、`plannedDates=['2月10日']`、`actualStart=false`；提示含“2月10日/计划或安排/不得说成已经开始”，不含“1月5日” | 通过 |
| 27 | “作者计划2025年1月5日开始学习 Java。” | `plannedDates=['2025年1月5日']`、`linkedDates=[]`、`actualStart=false`、`futurePlan=false`；提示含计划日期、无实际开始/未来计划文案 | 通过 |
| 28 | “作者计划1月5日参加考试，同时准备学习 Java。” | `linkedDates=[]`、`plannedDates=[]`、`actualStart=false`；提示不含“1月5日” | 通过 |
| 29 | “作者计划从2027年1月5日开始学习 Java，但资料没有说明是否已经执行。” | `plannedDates=['2027年1月5日']`、`linkedDates=[]`、`actualStart=false`、`futurePlan=false`；when/status 提示均不认定实际开始，含中性“未确认实际执行状态” | 通过 |
| 30 | 提示词：只有计划（“作者计划寒假学习 Java。”） | 无实际开始证据；提示含“没有说明已经开始/不得把计划说成已经开始”，不含实际开始文案 | 通过 |
| 31 | 提示词：只有计划日期（“作者准备从2027年1月5日开始学习 Java。”） | 提示含“计划时间‘2027年1月5日’/不得仅凭计划时间断言尚未开始”，不含肯定式“尚未开始”表述 | 通过 |
| 32 | 提示词：无关事件日期（“作者1月5日参加考试，计划寒假学习 Java。”） | `linkedDates=[]`、`plannedDates=[]`；提示不含“1月5日” | 通过 |
| 33 | 提示词：明确实际开始日期（“作者从2026年1月5日开始学习 Java。”） | `linkedDates=['2026年1月5日']`、`actualStart=true`；提示包含该日期 | 通过 |
| 34 | 普通非时间问题（“作者决定寒假学习什么？”） | `questionKind='none'`；`buildTimeGroundingHint` 返回 `null` | 通过 |

## 5. 完整测试结果

- 专项命令：`./node_modules/.bin/vitest run --configLoader runner --config vitest.node.config.ts src/services/ai-round4.node.test.ts src/services/ai-round3.node.test.ts`
  - `ai-round4.node.test.ts`：34/34 通过；`ai-round3.node.test.ts`：15/15 通过；合计 49/49，exit=0。
- 完整命令：`./node_modules/.bin/vitest run --configLoader runner --config vitest.node.config.ts`
  - **Test Files 14 passed (14)；Tests 190 passed (190)**，exit=0。
  - 分布：`ai-round4.node.test.ts` 34、`ai-answer.node.test.ts` 40、`ai-evidence.node.test.ts` 22、`ai-round3.node.test.ts` 15、`ai-query-rewrite.node.test.ts` 12、`ai-intent.node.test.ts` 9、`ai-embedding.node.test.ts` 12、`retrieval` 11、`ai-errors` 9、`importer` 7、`editor-draft` 6、`toc` 6、`export` 4、`review` 3。
  - 回归覆盖：q18 时间与计划测试（ai-round3 15/15）、q15 capability notice、q11/q12 定义证据闸门（ai-evidence 22/22）、q22 引用（ai-answer 40/40）、q23 创作意图（ai-intent 9/9）、查询改写（12/12）、引用归属提示（ai-answer / ai-query-rewrite 相关用例）全部通过。

## 6. TypeScript 检查结果

命令：`npm run typecheck`（`tsc -p tsconfig.check.json --noEmit`）→ 无错误输出，exit=0。

## 7. diff 检查结果

命令：`git diff --check` → exit=0（仅 Windows LF/CRLF 提示，无空白错误）。

## 8. Git 工作区状态

- HEAD：`094be0535e02dd9bd73b3cfe64168782f650dc02`（未 commit、未 push、未修改提交历史）。
- `git status --short`（本报告写入后）：

```text
 M src/services/ai.ts                              （第四轮遗留改动，本轮未触碰）
?? docs/ai-01-final-time-grounding-report-20261231.md  （本报告，新增）
?? docs/ai-02-handoff-20261231.md                  （此前遗留文档，未触碰）
?? src/lib/ai-time-grounding.ts                    （新增，本轮修改其内部实现）
?? src/services/ai-round4.node.test.ts             （新增，本轮新增 19 项测试）
```

- `git diff --stat`：`src/services/ai.ts | 40 +++++----- (3 insertions, 37 deletions)`（与第四轮结束时一致，本轮无新增 tracked 改动）。
- `git diff --name-only`：`src/services/ai.ts`；两个本轮相关文件仍为未跟踪新增文件（第四轮起即如此）。
- 第四轮/第五轮已有修改均保留，未被覆盖或丢弃。

## 9. 保护范围检查

- `git diff --name-only -- src/lib/ai-evidence.ts src/lib/ai-intent.ts src/lib/ai-answer.ts`：空（**零修改**）。
- 未修改：`fetchCorpus`、`rankDocuments`、`semanticRerank`、Embedding 调用与配置、1024 维与 index 对齐、数据库/SQL/RLS/RPC、AI 额度与代理、模型配置、前端页面/UI。
- `src/services/ai.ts` 本轮零修改（仅保留第四轮的 `import/export buildTimeGroundingHint` 接线改动，diff 仍为 +3/-37）。
- 未删除/跳过任何测试；新增测试未引入第三方依赖（仅复用现有 `tokenize`）。
- 未调用真实 GLM / Embedding，未连接数据库，未执行任何 git 写操作。

## 10. 尚存风险与未覆盖场景

1. **仍是词法/动作短语启发式，不是完整句法/语义解析**：动作锚点依赖“学习/学”或目标词项位置；复杂从句、倒装、被动句、反事实/条件句（“如果……就……”）可能误判或保守漏判。
2. **目标动作词表有限**：除 `学习/学` 外，其他动词（参加、报名、开始写…）主要依赖目标词项出现位置；同义动词（如“学起 Java”“攻读 Java”）未覆盖，可能保守返回无具体日期。
3. **连接词切分启发式**：按 `并/同时/但/而` 等切分局部片段，对“并购/合并/从而”等词内字可能误切；极端复杂句式可能丢失或错误归属语境。
4. **非作者/传闻过滤偏保守**：`听说/据说/据报道/别人/其他人/他人/有人` 会跳过整个片段，像“作者和别人一起开始学习 Java”也可能被跳过（保守不认定）。
5. **日期格式有限**：支持 `YYYY年M月D日` 与 `M月D日`，不支持 `YYYY-MM-DD`、相对日期（下周、三天后）等；未引入系统时钟，所有“未来/过去”判断只依赖明确语言线索，不做真实日期比较。
6. **提示词层生效**：只生成提示词约束，未新增答案后置校验；真实模型是否遵循需另行授权复测确认（本轮未执行真实模型调用）。
7. 本轮未覆盖真实多文章 / 多段落中跨句指代（如前一句说“从1月5日开始”，“学习 Java”出现在下一句），该场景会保守判为无具体开始日期。

## 11. 结论

所有离线测试（190/190，其中时间证据专项 34/34）、TypeScript 类型检查、`git diff --check`、保护范围与基线状态检查全部通过；原 15 项测试完整保留（仅测试 9 的 `futurePlan` 断言按 P0-4 语义修正并已说明）。

**时间证据关联模块最终修订完成，建议进入人工最终验收。**

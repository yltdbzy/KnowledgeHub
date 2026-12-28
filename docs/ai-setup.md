# AI 智能知识库配置与实现说明

对应路线图「阶段 8」。目标是：用户用自然语言提问，系统检索自己知识库中的片段，基于片段回答并给出可点击来源；
**检索不到时明确说没有**，不把猜测当成事实。

## 1. 三条配置路线（选一条即可）

| 路线 | 适用场景 | 成本 | 局限 |
| --- | --- | --- | --- |
| **A. 云端免费接口**（如智谱 GLM-4-Flash） | 想开箱即用，接受联网 | 0 元额度，按限流使用 | 需要注册拿 key；免费层有并发与频次限制 |
| **B. 本地 Ollama** | 只在自己电脑上用，注重隐私 | 0 元，吃本机算力 | 只有本机能调用；小模型回答偏简略 |
| **C. 不配置** | 只要「快速定位资料」 | 0 元，无风险 | 答案是原文摘录，不是自然语言成句 |

三条路线都**不需要改代码**，只差 `.env` 里几行。

## 2. 路线 A：云端 OpenAI 兼容接口

以智谱 GLM-4-Flash 为例（国内直连、注册即可免费调用）：

```bash
VITE_AI_BASE_URL=https://open.bigmodel.cn/api/paas/v4
VITE_AI_API_KEY=你的key
VITE_AI_MODEL=glm-4-flash
```

改完**必须重启开发服务器**（Ctrl+C 后重新 npm run dev），因为变量在启动时就注入了。

选模型时的三个坑：

- `glm-4-flash` 免费且稳定，实测 1 秒左右出答案，是免费档里最靠谱的一个；
- `glm-4-flashx` 名字几乎一样但**要收费**，调用直接返回「余额不足」；
- `glm-4.7-flash` 也能调通，但限流明显，偶尔返回空内容，不适合当主力。

任何 OpenAI 兼容服务都能填：DeepSeek、通义、Moonshot、硅基流动、OpenRouter、Groq 等，只要支持：

- `POST {BASE_URL}/chat/completions`，body `{ model, temperature, messages }`
- `POST {BASE_URL}/embeddings`，body `{ model, input: string[] }`（可选，用于语义重排）

## 3. 路线 B：本地 Ollama

```bash
# 1. 从 ollama.com 安装后，拉一个小模型
ollama pull qwen2.5:3b        # 约 2 GB，4 GB 内存可跑；7b 建议 8 GB 以上显存

# 2. .env 里填三行
VITE_AI_BASE_URL=http://127.0.0.1:11434/v1
VITE_AI_API_KEY=ollama        # 占位即可，Ollama 不校验
VITE_AI_MODEL=qwen2.5:3b
```

可选向量重排（检索更准，但慢一点）：

```bash
ollama pull nomic-embed-text
# .env 再加上
VITE_AI_EMBEDDING_MODEL=nomic-embed-text
```

注意事项：

1. **只有本机能用**。模型跑在你电脑上，别人访问你的网站时，他们浏览器里的 127.0.0.1 指向他们自己的电脑，请求到不了你这。
2. 首次提问要等模型加载（3B 约 2–5 秒），之后变快。本仓库对模型请求设了 **60 秒超时**，超时自动降级为检索摘录。
3. 浏览器控制台报 CORS 时，设置环境变量后重启 Ollama：

   ```powershell
   setx OLLAMA_ORIGINS "*"     # Windows，改完重开终端并重启 ollama
   ```

## 4. 路线 C：不配置

`VITE_AI_*` 全部留空，`/ai` 页展示 BM25 检索到的原文片段，界面标注「未配置大模型，展示的是检索结果」；
编辑页的摘要/标题/标签建议退化为关键词规则。**不产生费用，也没有 key 泄露风险。**

## 5. 关于免费额度的现实

- 智谱 `glm-4-flash` 长期免费，但仍有每分钟请求数限制；被限时页面会自动降级，不会白屏。
- Google Gemini 免费层按项目计算、官方不公开具体数值，实测 Flash 档可能只有个位数 RPM、每天几十次，**不适合当日常主力**；网传「1500 次/天」是早期型号的旧数据。
- 免费层常见隐性代价：部分平台会把输入用于改进模型。个人知识库送进去的是你自己的笔记，介意就选本地 Ollama。

## 6. 安全边界

`VITE_*` 变量会被**打包进前端 JS**，任何人打开开发者工具都能读到。因此：

- 个人本机使用：无所谓，即使泄露也刷不掉多少免费额度；
- 部署到公网：必须加一层代理，key 只存服务端，并在代理里做**登录校验 + 每用户每日限次**，
  否则陌生人能拿你的站点消耗你的额度。仓库内置了可直接部署的 `supabase/functions/ai-proxy`，见第 10 节；
- 公共仓库：**不要提交任何 key**。`.env*` 已在 `.gitignore` 中，上传前可跑 `bash scripts/check-secrets.sh` 自检。

## 7. 检索流程

1. `fetchCorpus(question)` 先取最近 400 篇已发布文章的**标题 + 摘要**（缓存 5 分钟），在本地粗排挑出 36 篇候选，再只为候选批量取正文（每篇缓存 10 分钟）——文章多了也不会每次提问都拉全站正文；
2. `tokenize()` 做中英混排切分：中文按二元组（bigram），英文按词，过滤停用词；
3. `rankDocuments()` 用 BM25 打分（标题权重 3、摘要 2、正文 1），取前 `topK × 3` 条候选；
4. 配置了向量模型时，`semanticRerank()` 把问题与候选一起向量化，按 `0.4 × 词法 + 0.6 × 余弦` 重排；
5. 取前 `topK` 条作为上下文交给大模型，提示词要求「只依据资料回答、用 [编号] 标注来源」；
6. 返回答案时同时返回来源卡片（标题、作者、日期、命中片段、跳转链接）。

**降级策略**：没有检索到片段时直接返回「没有检索到」，不调用模型；模型超时、限流、报错时，
退回「检索摘录 + 原因提示」，界面始终有内容可看。

## 8. 编辑页的 AI 建议

- **生成摘要**：模型生成 80 字以内摘要；未配置时按句打分取前几句（抽取式）。
- **标题建议**：模型给 3 个候选；未配置时用高频关键词拼一个标题草稿。
- **推荐标签**：模型优先复用已有标签；未配置时匹配正文中出现的已有标签 + 高频关键词，并自动创建缺失标签。

所有建议都写入可编辑的表单字段，用户可改可撤。

## 9. 服务端代理（公开部署推荐）

仓库自带 `supabase/functions/ai-proxy`：前端只发 `VITE_AI_PROXY_URL`，key 存在函数的环境变量里，调用前校验登录态并按 `ai_usage` 表做每日配额。

```bash
# 1) 先执行迁移：20261228120000_ai_review_ops.sql（含 ai_usage 与 consume_ai_quota）
# 2) 部署函数（需要 supabase CLI 与登录）
supabase functions deploy ai-proxy
# 3) 设置服务端 key（不要写进前端）
supabase secrets set AI_API_KEY=你的key
# 可选：AI_BASE_URL / AI_MODEL / AI_EMBEDDING_MODEL / AI_DAILY_LIMIT（默认 100 次/人/天）/ ALLOWED_ORIGIN
```

函数地址形如 `https://<project-ref>.supabase.co/functions/v1/ai-proxy`，填到 `.env`：

```bash
VITE_AI_PROXY_URL=https://<project-ref>.supabase.co/functions/v1/ai-proxy
```

此时 `.env` 里的 `VITE_AI_API_KEY` 可以整行删掉。代理模式下「测试连接」也会走代理，未登录会明确提示需要登录。

## 10. 注册防护（公开部署建议开启）

两层，缺一不可：

1. **后台频控**：Supabase Dashboard → Authentication → Rate Limits（不同版本叫 Attack Protection），把注册/登录的每小时次数调低；
2. **人机验证**：创建 Cloudflare Turnstile 站点，把 site key 填到 `VITE_TURNSTILE_SITE_KEY`，secret 填到 Supabase 的 Auth 设置里，注册表单会渲染验证组件。

前端另有 5 秒提交间隔，只挡误触与最粗糙的脚本，**不能替代后台频控**。

## 11. 已知边界

1. 语料只覆盖已发布文章，草稿不会进入检索（权限隔离）。
2. 长文档（PDF/TXT）尚未入库：需要补「上传 → 解析 → 按标题/段落切分 → 向量持久化」，
   可新增 `documents`、`document_chunks`（含 `embedding vector`）两张表，并用 pgvector 做近邻检索。
3. 多轮对话目前是单轮问答；页面保留消息流，可在 `askKnowledge()` 增加 `history` 参数并截断上下文实现多轮。
4. 前端检索上限 400 篇；数据量再大时建议把 `rankDocuments` 搬到后端或接入全文检索/向量库。

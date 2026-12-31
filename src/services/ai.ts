import { supabase } from '@/db/supabase';
import {
  buildAnswerNotice,
  findPossibleMisattributions,
  resolveRefusalKind,
  sanitizeCitations,
} from '@/lib/ai-answer';
import { detectAskIntent } from '@/lib/ai-intent';
import {
  buildModelSourceText,
  detectDefinitionQuestion,
  findUnsupportedDefinitionSentences,
  hasDefinitionEvidence,
} from '@/lib/ai-evidence';
import { AiRequestError, assertEmbeddingMatrix, describeAiError, kindFromStatus } from '@/lib/ai-errors';
import { buildReviewDigest } from '@/lib/review';
import {
  cosine,
  extractSnippet,
  extractiveSummary,
  pickKeywords,
  rankDocuments,
  stripMarkdown,
  tokenize,
  type KnowledgeDoc,
  type RankedDoc,
} from '@/lib/retrieval';

export type { KnowledgeDoc };

/**
 * 阶段 8：AI 智能知识库的前端实现。
 *
 * 设计原则：
 * - 检索永远可用：基于文章标题/摘要/正文的 BM25 词法检索，不依赖任何外部服务；
 * - 生成按配置启用：配置 VITE_AI_BASE_URL + VITE_AI_API_KEY + VITE_AI_MODEL 后，
 *   把检索到的片段作为唯一上下文交给大模型，并要求标注来源；
 * - 语义重排可选：配置 VITE_AI_EMBEDDING_MODEL 后，对候选片段做向量余弦重排，
 *   向量只在请求时计算，不写入数据库；
 * - 没有检索证据时不编造答案，直接说明未检索到。
 */

export interface AiSource {
  id: string;
  title: string;
  author: string;
  publishedAt: string | null;
  snippet: string;
  score: number;
  url: string;
}

export interface AiAnswer {
  /** llm：大模型基于检索片段生成；retrieval：仅返回检索结果摘录 */
  mode: 'llm' | 'retrieval';
  answer: string;
  sources: AiSource[];
  notice: string;
}

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  embeddingModel: string;
  topK: number;
  /** 服务端代理地址（Edge Function）：配置后浏览器不再持有 key，改由登录态 + 日配额转发 */
  proxyUrl: string;
}

function clampTopK(value: unknown, fallback = 5): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 10) : fallback;
}

/**
 * 桌面壳注入的运行时配置（来自本地 config.json），优先于构建期环境变量。
 * 这样同一个安装包换 key 只用改配置文件，不必重新打包。
 */
function runtimeAiConfig(): AiConfig | null {
  const injected = typeof window === 'undefined' ? null : window.__KH_CONFIG__;
  const ai = injected?.ai;
  if (!ai || (!ai.baseUrl && !ai.proxyUrl)) return null;
  return {
    baseUrl: String(ai.baseUrl ?? '').replace(/\/$/, ''),
    apiKey: ai.apiKey ?? '',
    model: ai.model || 'glm-4-flash',
    embeddingModel: ai.embeddingModel ?? '',
    topK: clampTopK(ai.topK),
    proxyUrl: ai.proxyUrl ?? '',
  };
}

export type AiConfigSource = 'local' | 'env' | 'none';

export function aiConfig(): AiConfig {
  const local = runtimeAiConfig();
  if (local) return local;

  const env = import.meta.env;
  return {
    baseUrl: (env.VITE_AI_BASE_URL ?? '').replace(/\/$/, ''),
    apiKey: env.VITE_AI_API_KEY ?? '',
    model: env.VITE_AI_MODEL ?? 'glm-4-flash',
    embeddingModel: env.VITE_AI_EMBEDDING_MODEL ?? '',
    topK: clampTopK(env.VITE_AI_TOP_K),
    proxyUrl: (env.VITE_AI_PROXY_URL ?? '').trim(),
  };
}

/** 当前配置来源：本地配置文件 / 构建期环境变量 / 未配置 */
export function aiConfigSource(): AiConfigSource {
  if (runtimeAiConfig()) return 'local';
  if (import.meta.env.VITE_AI_BASE_URL) return 'env';
  return 'none';
}

export function isLlmConfigured(config: AiConfig = aiConfig()): boolean {
  return Boolean(config.proxyUrl || (config.baseUrl && config.apiKey && config.model));
}

// 语料分两层缓存：先拉「标题 + 摘要」这类轻量元数据（5 分钟），再只为问题挑出的候选去取正文（10 分钟/篇）。
// 这样文章多了也不会每次提问都全量拉全站正文，首问耗时只和候选数量有关。
const CORPUS_TTL_MS = 5 * 60 * 1000;
const BODY_TTL_MS = 10 * 60 * 1000;
// 语料上限可通过 VITE_AI_CORPUS_LIMIT 调整，默认 400 篇，夹在 50–1000 之间
const META_LIMIT = Math.min(Math.max(Number(import.meta.env.VITE_AI_CORPUS_LIMIT) || 400, 50), 1000);
export const CORPUS_LIMIT = META_LIMIT;
const CANDIDATE_LIMIT = 36;

interface CorpusMeta {
  id: string;
  title: string;
  summary: string | null;
  author_name: string | null;
  published_at: string | null;
}

let metaCache: { rows: CorpusMeta[]; at: number } | null = null;
let metaInflight: Promise<CorpusMeta[]> | null = null;
const bodyCache = new Map<string, { content: string; at: number }>();

/** 文章发布、下架后调用，让下一次提问重新拉取语料 */
export function invalidateCorpusCache(): void {
  metaCache = null;
  bodyCache.clear();
}

async function loadMeta(): Promise<CorpusMeta[]> {
  const { data, error } = await supabase
    .from('articles')
    .select('id, title, summary, author_name, published_at')
    .eq('status', 'published')
    .eq('is_removed', false)
    .order('published_at', { ascending: false })
    .limit(META_LIMIT);
  if (error) throw error;
  return (data ?? []) as CorpusMeta[];
}

async function fetchMeta(): Promise<CorpusMeta[]> {
  if (metaCache && Date.now() - metaCache.at < CORPUS_TTL_MS) return metaCache.rows;
  if (metaInflight) return metaInflight;
  const promise = loadMeta();
  metaInflight = promise;
  try {
    const rows = await promise;
    metaCache = { rows, at: Date.now() };
    return rows;
  } finally {
    metaInflight = null;
  }
}

/** 中文没有空格，用「整串命中 + 2 字切片」在标题/摘要上粗排，只为挑候选，不做精排 */
function metaScore(question: string, row: CorpusMeta): number {
  const q = question.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!q) return 0;
  const title = row.title.toLowerCase();
  const summary = (row.summary ?? '').toLowerCase();
  let score = 0;
  if (title.includes(q)) score += 20;
  if (summary.includes(q)) score += 8;
  const grams = new Set<string>();
  for (const token of q.split(/[\s,，。、;；:：!！?？()（）《》]+/)) {
    if (token.length >= 2) grams.add(token);
    if (/^[\u4e00-\u9fa5]+$/.test(token)) {
      for (let i = 0; i + 2 <= token.length; i += 1) grams.add(token.slice(i, i + 2));
    }
  }
  for (const gram of grams) {
    if (title.includes(gram)) score += 3;
    else if (summary.includes(gram)) score += 1;
  }
  return score;
}

async function fetchBodies(ids: string[]): Promise<Map<string, string>> {
  const missing = ids.filter((id) => {
    const cached = bodyCache.get(id);
    return !cached || Date.now() - cached.at >= BODY_TTL_MS;
  });
  if (missing.length) {
    const { data, error } = await supabase.from('articles').select('id, content').in('id', missing);
    if (error) throw error;
    const at = Date.now();
    for (const row of (data ?? []) as { id: string; content: string }[]) {
      bodyCache.set(row.id, { content: row.content, at });
    }
  }
  const result = new Map<string, string>();
  for (const id of ids) result.set(id, bodyCache.get(id)?.content ?? '');
  return result;
}

async function fetchCorpus(question: string, candidateLimit = CANDIDATE_LIMIT): Promise<KnowledgeDoc[]> {
  const meta = await fetchMeta();
  if (!meta.length) return [];
  const scored = meta
    .map((row) => ({ row, score: metaScore(question, row) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(candidateLimit, 12));
  const bodies = await fetchBodies(scored.map((item) => item.row.id));
  return scored.map(({ row }) => ({
    id: row.id,
    title: row.title,
    summary: row.summary ?? '',
    content: bodies.get(row.id) ?? '',
    author_name: row.author_name ?? '',
    published_at: row.published_at,
  }));
}

const REQUEST_TIMEOUT_MS = 60_000;

/** 每次调用生成一个短 id：日志里能对上具体一次请求，且不含任何凭据 */
function newRequestId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
}

/** 带超时的 fetch：本地模型首字较慢，超时后交给上层降级，避免页面一直转圈 */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

interface AiFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

interface AiFetchResult {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/**
 * 统一的 AI 请求出口：
 * - 桌面版：交给 Electron 主进程转发。页面跑在 http://127.0.0.1:<port> 上，
 *   直连智谱等接口会被浏览器跨域（CORS）拦截并报 Failed to fetch，主进程（Node）没有这个限制；
 * - 网页版：保持原来的 fetch。
 */
async function aiFetch(
  url: string,
  init: AiFetchInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
  requestId = newRequestId(),
): Promise<AiFetchResult> {
  const started = Date.now();
  const method = init.method ?? 'POST';
  let host = '';
  let path = '';
  try {
    const parsed = new URL(url);
    host = parsed.host;
    path = parsed.pathname;
  } catch {
    host = url.slice(0, 40);
  }
  /** 只记录主机、路径、状态与耗时；header 里的 key / token 一律不入日志 */
  const log = (status: number, kind?: string) => {
    const line = JSON.stringify({
      requestId,
      host,
      path,
      method,
      status,
      ms: Date.now() - started,
      ...(kind ? { kind } : {}),
    });
    if (kind) console.warn('[ai]', line);
    else console.info('[ai]', line);
  };

  const desktop = typeof window === 'undefined' ? undefined : window.khDesktop;
  if (desktop && typeof desktop.aiRequest === 'function') {
    const result = await desktop.aiRequest({
      url,
      method,
      headers: init.headers ?? {},
      body: init.body ?? '',
      timeoutMs,
    });
    if (!result.ok) {
      const kind = /超时|timeout/i.test(result.error ?? '') ? 'timeout' : 'network';
      log(0, kind);
      throw new AiRequestError(kind, result.error || '网络请求失败', { requestId });
    }
    const status = result.status ?? 0;
    const text = result.body ?? '';
    log(status, status >= 400 ? kindFromStatus(status) : undefined);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw new AiRequestError('invalid_json', '返回内容不是合法 JSON', { requestId });
        }
      },
    };
  }

  try {
    const response = await fetchWithTimeout(url, { ...init, method }, timeoutMs);
    log(response.status, response.ok ? undefined : kindFromStatus(response.status));
    return {
      ok: response.ok,
      status: response.status,
      json: async () => {
        try {
          return (await response.json()) as unknown;
        } catch {
          throw new AiRequestError('invalid_json', '返回内容不是合法 JSON', { requestId });
        }
      },
    };
  } catch (error) {
    if (error instanceof AiRequestError) throw error;
    const kind = error instanceof Error && /超时/.test(error.message) ? 'timeout' : 'network';
    log(0, kind);
    throw new AiRequestError(kind, error instanceof Error ? error.message : '网络请求失败', {
      requestId,
      cause: error,
    });
  }
}

export interface AiProbeResult {
  text: string;
  latencyMs: number;
  requestId: string;
}

/** 「测试连接」用：发一句最短的确认，返回回复文本、耗时与 requestId（与生成回答共用同一出口） */
export async function testAiConnection(input: {
  baseUrl: string;
  apiKey: string;
  model: string;
  proxyUrl?: string;
  timeoutMs?: number;
}): Promise<AiProbeResult> {
  const requestId = newRequestId();
  const started = Date.now();
  const viaProxy = Boolean(input.proxyUrl);
  const endpoint = viaProxy ? String(input.proxyUrl) : input.baseUrl.replace(/\/$/, '') + '/chat/completions';
  const response = await aiFetch(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: viaProxy ? await proxyAuthorization(requestId) : 'Bearer ' + input.apiKey,
      },
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: '用一句话确认你在正常工作' }],
        max_tokens: 32,
      }),
    },
    input.timeoutMs ?? REQUEST_TIMEOUT_MS,
    requestId,
  );
  if (!response.ok) {
    throw new AiRequestError(kindFromStatus(response.status), 'HTTP ' + response.status, {
      status: response.status,
      requestId,
    });
  }
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const text = payload.choices?.[0]?.message?.content ?? '';
  if (!text.trim()) throw new AiRequestError('empty', '模型返回为空', { requestId });
  return { text, latencyMs: Date.now() - started, requestId };
}

/** 代理模式用登录态换访问权：key 只在服务端，浏览器拿不到 */
async function proxyAuthorization(requestId?: string): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new AiRequestError('unauthorized', '服务端代理模式需要先登录', { requestId });
  return 'Bearer ' + token;
}

async function callChat(
  messages: { role: 'system' | 'user'; content: string }[],
  config: AiConfig,
  requestId = newRequestId(),
): Promise<string> {
  const viaProxy = Boolean(config.proxyUrl);
  const endpoint = viaProxy ? config.proxyUrl : config.baseUrl + '/chat/completions';
  const response = await aiFetch(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: viaProxy ? await proxyAuthorization(requestId) : 'Bearer ' + config.apiKey,
      },
      body: viaProxy
        ? JSON.stringify({ messages, temperature: 0.2 })
        : JSON.stringify({ model: config.model, temperature: 0.2, messages }),
    },
    REQUEST_TIMEOUT_MS,
    requestId,
  );

  if (!response.ok) {
    throw new AiRequestError(kindFromStatus(response.status), `模型服务返回 ${response.status}`, {
      status: response.status,
      requestId,
    });
  }
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = payload.choices?.[0]?.message?.content?.trim();
  if (!content) throw new AiRequestError('empty', '模型没有返回内容', { requestId });
  return content;
}

/** 与数据库 vector(1024) 及索引设计保持一致；智谱 embedding-3 支持 256/512/1024/2048 */
const EMBEDDING_DIMENSIONS = 1024;

async function callEmbeddings(
  inputs: string[],
  config: AiConfig,
  requestId = newRequestId(),
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<number[][]> {
  const viaProxy = Boolean(config.proxyUrl);
  const endpoint = viaProxy ? config.proxyUrl : `${config.baseUrl}/embeddings`;
  const response = await aiFetch(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: viaProxy ? await proxyAuthorization(requestId) : `Bearer ${config.apiKey}`,
      },
      body: viaProxy
        ? JSON.stringify({ kind: 'embeddings', input: inputs, dimensions: EMBEDDING_DIMENSIONS })
        : JSON.stringify({
            model: config.embeddingModel,
            input: inputs,
            dimensions: EMBEDDING_DIMENSIONS,
          }),
    },
    timeoutMs,
    requestId,
  );
  if (!response.ok) {
    throw new AiRequestError(kindFromStatus(response.status), `向量服务返回 ${response.status}`, {
      status: response.status,
      requestId,
    });
  }
  const payload = (await response.json()) as {
    data?: { embedding?: number[]; index?: number }[];
  };
  try {
    const rows = payload.data ?? [];
    if (rows.length !== inputs.length) {
      throw new AiRequestError('bad_embedding', `向量条数不符：期望 ${inputs.length}，实际 ${rows.length}`);
    }

    // 服务端可能乱序返回：必须按 data[].index 回填；批量缺 index 直接报错，避免静默错位
    const ordered: (number[] | undefined)[] = new Array(inputs.length);
    for (const [position, item] of rows.entries()) {
      let index = -1;
      if (typeof item.index === 'number' && Number.isInteger(item.index)) index = item.index;
      else if (rows.length === 1) index = 0;
      if (index < 0 || index >= inputs.length) {
        throw new AiRequestError(
          'bad_embedding',
          `第 ${position + 1} 条向量缺少有效 index（${String(item.index)}）`,
        );
      }
      if (ordered[index]) {
        throw new AiRequestError('bad_embedding', `向量 index 重复：${index}`);
      }
      ordered[index] = item.embedding;
    }

    const { vectors, dimension } = assertEmbeddingMatrix(ordered, inputs.length);
    if (dimension !== EMBEDDING_DIMENSIONS) {
      throw new AiRequestError(
        'bad_embedding',
        `向量维度不符：期望 ${EMBEDDING_DIMENSIONS}，实际 ${dimension}`,
      );
    }
    return vectors;
  } catch (error) {
    if (error instanceof AiRequestError) {
      throw new AiRequestError(error.kind, error.message, { requestId });
    }
    throw error;
  }
}

export interface EmbeddingProbeResult {
  count: number;
  dimension: number;
  latencyMs: number;
  requestId: string;
}

/** 「测试向量」用：只发一句自检文本，校验条数与维度（不写库、不落盘） */
export async function testAiEmbedding(input: {
  baseUrl: string;
  apiKey: string;
  embeddingModel: string;
  proxyUrl?: string;
  timeoutMs?: number;
}): Promise<EmbeddingProbeResult> {
  const requestId = newRequestId();
  const started = Date.now();
  const config: AiConfig = {
    baseUrl: input.baseUrl,
    apiKey: input.apiKey,
    model: '',
    embeddingModel: input.embeddingModel,
    topK: 5,
    proxyUrl: input.proxyUrl ?? '',
  };
  const vectors = await callEmbeddings(['KnowledgeHub 向量自检'], config, requestId, input.timeoutMs);
  return {
    count: vectors.length,
    dimension: vectors[0]?.length ?? 0,
    latencyMs: Date.now() - started,
    requestId,
  };
}

/** 语义重排（可选）：把词法候选与问题一起向量化，按余弦相似度融合排序 */
async function semanticRerank(question: string, candidates: RankedDoc[], config: AiConfig): Promise<RankedDoc[]> {
  if (!config.embeddingModel || candidates.length < 2) return candidates;

  try {
    const inputs = [question, ...candidates.map((item) => `${item.doc.title}\n${item.doc.summary}`)];
    const vectors = await callEmbeddings(inputs, config);
    if (vectors.length !== inputs.length) return candidates;

    const [queryVector, ...docVectors] = vectors;
    const maxScore = Math.max(...candidates.map((item) => item.score), 1);
    return candidates
      .map((item, index) => ({
        doc: item.doc,
        score: (0.4 * item.score) / maxScore + 0.6 * cosine(queryVector, docVectors[index]),
      }))
      .sort((left, right) => right.score - left.score);
  } catch (error) {
    console.warn('语义重排失败，退回词法检索:', error);
    return candidates;
  }
}

function buildSource(item: RankedDoc, question: string): AiSource {
  return {
    id: item.doc.id,
    title: item.doc.title,
    author: item.doc.author_name || '佚名',
    publishedAt: item.doc.published_at,
    snippet: extractSnippet(item.doc.content || item.doc.summary, question),
    score: Number(item.score.toFixed(3)),
    url: `/articles/${item.doc.id}`,
  };
}

function retrievalExcerpt(ranked: RankedDoc[], question: string): string {
  return ranked
    .slice(0, 3)
    .map(
      (item, index) =>
        `[${index + 1}] 《${item.doc.title}》——${extractSnippet(item.doc.content, question, 120)}`,
    )
    .join('\n\n');
}

/**
 * 知识问答：先检索，再按配置决定是否调用大模型。
 * 没有检索结果时直接返回“未检索到”，不调用模型，避免无依据编造。
 */
export interface ArticleReviewInput {
  title: string;
  summary?: string;
  content: string;
}

/**
 * 生成一段「读者视角」的点评，用于文章发布后自动留言。
 * 配了大模型就用模型；没配或调用失败时退回可复现的规则版，保证功能始终可用。
 */
export async function generateArticleReview(input: ArticleReviewInput): Promise<string> {
  const config = aiConfig();
  const plain = stripMarkdown(input.content || '');
  const chars = plain.replace(/\s/g, '').length;
  const headings = (input.content.match(/^#{1,3}\s+/gm) ?? []).length;
  const paragraphs = plain.split(/\n{2,}/).filter((item) => item.trim()).length;
  const minutes = Math.max(1, Math.round(chars / 400));

  const fallback = [
    '读完《' + input.title + '》：约 ' + chars + ' 字、' + paragraphs + ' 个段落' + (headings ? '、' + headings + ' 个小标题' : '') + '，预计阅读 ' + minutes + ' 分钟。',
    headings ? '结构上用了小标题，扫读起来比较顺。' : '目前是连续段落，加两三个小标题会更好扫读。',
    chars < 300 ? '篇幅偏短，如果能补一个具体例子会更站得住。' : '篇幅适中，观点与素材的比例还不错。',
  ].join('');

  if (!isLlmConfigured(config)) {
    return (fallback + '（基础点评：未配置大模型）').slice(0, 480);
  }

  try {
    const excerpt = buildReviewDigest(input.content);
    const answer = await callChat(
      [
        {
          role: 'system',
          content:
            '你是一位挑剔但友善的读者。读完文章后写一段 200 字以内的中文点评，包含三部分：一句话概括文章讲了什么、一个具体的亮点、一条可执行的改进建议。不要空泛夸奖，不要用列表符号。',
        },
        {
          role: 'user',
          content: '标题：' + input.title + '\n摘要：' + (input.summary || '（无）') + '\n正文：\n' + excerpt,
        },
      ],
      config,
    );
    const trimmed = answer.trim();
    return (trimmed || fallback).slice(0, 480);
  } catch (error) {
    console.warn('AI 点评生成失败，退回规则版：', error);
    return (fallback + '（模型调用失败，已退回基础点评）').slice(0, 480);
  }
}

const TIME_ASK_PATTERN = /什么时候|何时|几号|哪天|哪一天/;
const START_STATUS_PATTERN =
  /(?:是不是|是否)[^。？?！!\n]{0,12}(?:已经开始|已经|开始)|已经[^。？?！!\n]{0,16}(?:吗|没有|没|了没)|开始了(?:吗|没有|没)/;
const EXPLICIT_DATE_PATTERN =
  /\d{4}\s*年(?:\s*\d{1,2}\s*月)?(?:\s*\d{1,2}\s*[日号])?|\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\d{1,2}\s*月|\d{1,2}\s*[日号]/;
const ACTUAL_START_EVIDENCE =
  /(?:已经|已)[^。！？；\n]{0,8}(?:开始|在学|学习|学了)|已开始|正在[^。！？；\n]{0,4}(?:学习|学)|开始了|现已(?:在学|开始)/;

/**
 * 时间/计划类问题的针对性提示（纯函数）：
 * - 资料有明确日期 → 允许按原文回答该日期；
 * - 资料只说计划/打算 → 要求区分“计划”与“已经开始”；
 * - 资料没有给出具体时间 → 要求说明“资料没有提供具体时间”，同时回答资料明确写到的部分，
 *   不得把“寒假”等时间词改写成其他节假日或具体日期。
 */
export function buildTimeGroundingHint(question: string, sourceText: string): string | null {
  const q = (question ?? '').trim();
  if (!q) return null;
  const asksStatus = START_STATUS_PATTERN.test(q);
  const asksTime = TIME_ASK_PATTERN.test(q);
  if (!asksStatus && !asksTime) return null;

  if (asksStatus) {
    if (ACTUAL_START_EVIDENCE.test(sourceText)) {
      return '资料已明确说明实际是否已经开始（如“已经开始”），请按资料原文回答，不要否认或改成其他状态。';
    }
    return '资料只提到计划/打算/安排，没有说明已经开始；回答必须区分“计划”与“已经发生”，不得把计划说成已经开始，并说明资料未说明是否已开始。';
  }

  const dateMatch = sourceText.match(EXPLICIT_DATE_PATTERN);
  if (dateMatch) {
    const date = dateMatch[0].replace(/\s+/g, ' ').trim();
    return `资料明确写到了具体时间“${date}”，请按资料原文回答这个时间，不得判为资料不足，也不要改成其他日期。`;
  }
  return '资料没有提供具体开始时间/日期：只能回答资料明确写到的安排或事实，并直接说明资料没有提供具体时间；不得把资料中的时间词改写成其他节假日或具体日期（如把“寒假”写成“元旦/元旦假期”），不得补充资料中不存在的节假日或具体日期，也不要因此把整题拒答。';
}

const REWRITE_SYSTEM_PROMPT =
  '你是检索查询改写助手。用户的问题在知识库中没有直接命中检索关键词。请根据提供的文章目录（标题、摘要与正文开头节选），把问题改写成 2-3 行中文检索关键词，每行一组，只输出关键词本身（不要编号、不要解释、不要回答问题）。' +
  '要求：1）问题包含多个概念/方面时，每个概念或方面单独占一行（例如问“共同身份和所处阶段”，可分成“大一 大二 学生 大学生”和“在校 经历 复读”两行）；' +
  '2）每行 2-5 个词，用空格分隔；' +
  '3）可以补充文章目录里出现的同义词或更具体的词（例如问题说“运动”，文章写“羽毛球”，可输出“羽毛球 体育课”）；' +
  '4）若目录里不同文章分别出现同一概念的不同具体词（如一篇写“大一”、另一篇写“大二”），请分别写进不同行，尽量让多篇文章都能被检索到。';

function buildRewriteCatalog(corpus: KnowledgeDoc[]): string {
  return corpus
    .slice(0, 12)
    .map((doc, index) => {
      const summary = (doc.summary ?? '').replace(/\s+/g, ' ').slice(0, 80);
      const body = stripMarkdown(doc.content ?? '')
        .replace(/\s+/g, ' ')
        .slice(0, 220);
      return `${index + 1}. 《${doc.title}》\n摘要：${summary || '（无）'}\n节选：${body}`;
    })
    .join('\n');
}

/** 解析模型返回的改写检索词：每行一组，去掉编号/引号/空行，最多 3 组 */
export function parseRewriteQueries(reply: string): string[] {
  const queries: string[] = [];
  for (const rawLine of (reply ?? '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    line = line.replace(/^(?:检索词|关键词|改写|查询)\s*[:：]\s*/, '');
    line = line.replace(/^(?:\d+[.、)）]|[-*•])\s*/, '');
    line = line
      .replace(/^["'“”‘’「」《》]+/, '')
      .replace(/["'“”‘’「」《》]+$/, '')
      .trim();
    line = line.replace(/[。；;]+$/g, '').trim();
    if (line.length < 2 || line.length > 50) continue;
    if (!queries.includes(line)) queries.push(line);
    if (queries.length >= 3) break;
  }
  return queries;
}

/** 合并多组改写检索词的 BM25 结果：按文档 id 去重，保留每篇最高分，再按分数排序 */
function mergeRankedDocs(groups: RankedDoc[][], limit: number): RankedDoc[] {
  const best = new Map<string, RankedDoc>();
  for (const group of groups) {
    for (const item of group) {
      const existing = best.get(item.doc.id);
      if (!existing || item.score > existing.score) best.set(item.doc.id, item);
    }
  }
  return Array.from(best.values())
    .sort((left, right) => right.score - left.score)
    .slice(0, limit);
}

export async function askKnowledge(question: string, options: { topK?: number } = {}): Promise<AiAnswer> {
  const config = aiConfig();
  const topK = options.topK ?? config.topK;
  const trimmed = question.trim();

  if (!trimmed) {
    return { mode: 'retrieval', answer: '', sources: [], notice: '先输入一个问题。' };
  }

  // 创作类请求在检索前直接拦下：不拉语料、不做 embedding、不调用大模型
  const intent = detectAskIntent(trimmed);
  if (intent.blocked) {
    return { mode: 'retrieval', answer: '', sources: [], notice: intent.notice ?? '' };
  }

  const corpus = await fetchCorpus(trimmed);
  if (!corpus.length) {
    return {
      mode: 'retrieval',
      answer: '',
      sources: [],
      notice: '知识库里还没有已发布文章，先写点内容再来提问。',
    };
  }

  const noHitResult = (): AiAnswer => ({
    mode: 'retrieval',
    answer: '',
    sources: [],
    notice: '没有检索到相关片段。换个说法或补充关键词再试，例如换成文章中出现的术语。',
  });

  const candidateLimit = Math.max(topK * 3, 12);
  let lexical = rankDocuments(trimmed, corpus, candidateLimit);
  let rewriteNote = '';
  if (!lexical.length) {
    if (!isLlmConfigured(config)) return noHitResult();

    // BM25 零命中：让大模型参考文章目录（标题+摘要+正文开头）改写检索词后二次检索（只重试一次）
    try {
      const rewriteReply = await callChat(
        [
          { role: 'system', content: REWRITE_SYSTEM_PROMPT },
          { role: 'user', content: `文章目录：\n${buildRewriteCatalog(corpus)}\n\n用户问题：${trimmed}` },
        ],
        config,
      );
      const rewrittenQueries = parseRewriteQueries(rewriteReply);
      if (rewrittenQueries.length > 0) {
        const groups = rewrittenQueries.map((queryTerm) => rankDocuments(queryTerm, corpus, candidateLimit));
        lexical = mergeRankedDocs(groups, candidateLimit);
        if (lexical.length) rewriteNote = '原始问题未直接命中，已用模型改写检索词后重试。';
      }
    } catch (error) {
      console.warn('检索词改写失败，保持无命中结果:', describeAiError(error));
    }
    if (!lexical.length) return noHitResult();
  }

  const ranked = (await semanticRerank(trimmed, lexical, config)).slice(0, topK);
  const sources = ranked.map((item) => buildSource(item, trimmed));
  // 本次实际传给模型的资料文本：前置证据判断与后置定义句检查都只看它，不读取其它文章
  const context = buildModelSourceText(ranked.map((item) => item.doc));
  const timeHint = buildTimeGroundingHint(trimmed, context);

  // 回答前证据闸门：定义/解释类问题必须能在本次资料里找到对应定义，否则直接拒答（不调用大模型）
  const definitionAsk = detectDefinitionQuestion(trimmed);
  if (definitionAsk.isDefinition) {
    const evidence = hasDefinitionEvidence(definitionAsk.concepts, context);
    if (!evidence.ok) {
      return {
        mode: 'retrieval',
        answer: '资料中没有提供相关信息。',
        sources,
        notice: '检索到的资料只提到相关名词，没有给出定义或解释，已直接拒答（未调用大模型）。',
      };
    }
  }

  if (!isLlmConfigured(config)) {
    return {
      mode: 'retrieval',
      answer: retrievalExcerpt(ranked, trimmed),
      sources,
      notice: '当前未配置大模型（VITE_AI_BASE_URL / VITE_AI_API_KEY / VITE_AI_MODEL），展示的是检索到的原文片段，未做任何生成。',
    };
  }

  try {
    const systemPrompt =
      '你是 KnowledgeHub 的知识库助手。只能依据用户提供的资料片段中明确写到的内容回答，禁止补充资料之外的事实、常识或推测。' +
      '资料以 [1]、[2] 编号。回答用中文，先给结论再给依据；用 [1]、[2] 这样的数字标注来源（例如句末写 [1]），不要输出 [编号] 字样。' +
      '回答前先核对资料原句：资料只出现名词、没有给出解释或定义时，不得输出该名词的定义、缩写、用途等任何解释性内容，也不能先按常识回答再补充资料不足。' +
      '如果资料只提到某个名词、没有给出解释或定义，不要用你已有的常识补全，直接说明“资料中没有提供相关信息”。' +
      '如果资料不足以回答问题，直接说明“资料中没有提供相关信息”，不要猜测。' +
      '引用编号只能标在资料明确支持的内容之后；推测、常识补充和创作内容不得标注引用，也不得伪装成知识库证据。' +
      '引用归属要逐条对应：引用编号只能标在明确写出该事实的来源之后，不得把其他来源的事实挂到没写该事实的来源上；“资料[n]中提到……”必须确保来源[n]确实写了这件事；同一句包含多个来源时分别对应标注。' +
      '多个来源说法不一致时（如一篇写“大一”、另一篇写“大二”），先如实并列各来源说法，再谨慎归纳共同点（如“在校大学生（大一/大二）”），不要只挑其中一个当作共同结论。' +
      '涉及时间与计划：只能使用资料中明确写到的时间（如“寒假”就保留“寒假”），不得把资料里的时间词改写成其他节假日或具体日期；资料只写“计划/打算/决定/想”时不得说成已经发生；资料没有给出具体时间时，要明确说明资料没有提供具体时间，同时回答资料明确写到的部分，不要整题拒答。' +
      (timeHint ? `\n${timeHint}` : '');
    const answer = await callChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `资料：\n${context}\n\n问题：${trimmed}` },
      ],
      config,
    );

    // 回答后置检查：出现资料中没有定义证据的定义句时，整段替换为拒答
    const unsupported = findUnsupportedDefinitionSentences(answer, context);
    if (unsupported.length > 0) {
      return {
        mode: 'retrieval',
        answer: '资料中没有提供相关信息。',
        sources,
        notice: buildAnswerNotice({
          sourceCount: sources.length,
          model: config.model,
          removed: 0,
          valid: 0,
          insufficient: true,
          replaced: true,
        }),
      };
    }

    // 引用编号逐个核对：越界、占位符与无依据句的引用会被清理，避免点开来源对不上
    const checked = sanitizeCitations(answer, sources.length);
    const refusal = resolveRefusalKind(checked.text, { externalRealtime: intent.kind === 'external_realtime' });
    const notice = buildAnswerNotice({
      sourceCount: sources.length,
      model: config.model,
      removed: checked.removed,
      valid: checked.valid,
      insufficient: refusal === 'insufficient',
      capabilityRefusal: refusal === 'capability',
      replaced: false,
    });

    // 窄范围归属提示（不删正文/不改引用）：仅当回答出现“资料[n]中提到…”且断言与来源[n]无字面交集时，在 notice 里提醒核对
    const sourceTexts = ranked.map((item) => {
      const doc = item.doc;
      return `${doc.title}\n${doc.summary ?? ''}\n${stripMarkdown(doc.content ?? '').slice(0, 1200)}`;
    });
    const misattributions = findPossibleMisattributions(checked.text, sourceTexts);
    const attributionWarning = misattributions.length
      ? `检测到可能的引用归属问题（${misattributions
          .map((item) => `资料[${item.sourceIndex}]中的“${item.claim.slice(0, 30)}”`)
          .join('、')}未在对应来源中找到足够的字面依据），请对照原文核实。`
      : '';

    return {
      mode: 'llm',
      answer: checked.text,
      sources,
      notice: `${notice}${rewriteNote}${attributionWarning}`,
    };
  } catch (error) {
    console.error('大模型调用失败:', describeAiError(error), error);
    return {
      mode: 'retrieval',
      answer: retrievalExcerpt(ranked, trimmed),
      sources,
      notice: `大模型调用失败（${describeAiError(error)}），已退回为检索结果摘录。${rewriteNote}`,
    };
  }
}

async function enhance(prompt: string, fallback: string): Promise<{ text: string; usedLlm: boolean }> {
  const config = aiConfig();
  if (!isLlmConfigured(config)) return { text: fallback, usedLlm: false };
  try {
    const text = await callChat(
      [
        {
          role: 'system',
          content: '你是中文写作助手，输出简洁、具体，不要解释过程，不要加引号或前缀。',
        },
        { role: 'user', content: prompt },
      ],
      config,
    );
    return { text: text.trim(), usedLlm: true };
  } catch (error) {
    console.error('AI 建议生成失败:', error);
    return { text: fallback, usedLlm: false };
  }
}

export async function suggestSummary(content: string): Promise<{ text: string; usedLlm: boolean }> {
  const plain = stripMarkdown(content).slice(0, 3000);
  return enhance(`为下面的文章写一句 80 字以内的中文摘要，只输出摘要本身：\n${plain}`, extractiveSummary(content, 110));
}

export async function suggestTitle(content: string): Promise<{ text: string; usedLlm: boolean }> {
  const plain = stripMarkdown(content).slice(0, 3000);
  const keywords = pickKeywords(content, 3).join('');
  return enhance(
    `根据下面的正文，给出 3 个不超过 20 字的中文标题候选，每行一个，不要编号：\n${plain}`,
    keywords ? `${keywords}：实践笔记` : '未命名笔记',
  );
}

export async function suggestTags(
  content: string,
  existingTags: string[] = [],
): Promise<{ text: string; usedLlm: boolean }> {
  const plain = stripMarkdown(content).slice(0, 3000);
  const matched = existingTags.filter((tag) => plain.includes(tag)).slice(0, 4);
  const keywords = pickKeywords(content, 6);
  const fallback = Array.from(new Set([...matched, ...keywords])).slice(0, 5).join('、');

  return enhance(
    `已有标签：${existingTags.join('、') || '无'}。为下面的正文推荐 3~5 个中文标签，优先复用已有标签，用顿号分隔，不要解释：\n${plain}`,
    fallback,
  );
}

export { tokenize };

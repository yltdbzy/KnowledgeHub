// @ts-nocheck
// Supabase Edge Function：AI 代理
// 目的：网页版不再把模型 key 打包进前端 JS——登录用户经请求校验与每日配额后，由服务端转发给模型服务。
// 部署：supabase functions deploy ai-proxy；supabase secrets set AI_API_KEY=你的key
// 可选 secrets：AI_BASE_URL、AI_MODEL、AI_DAILY_LIMIT（默认 100 次/人/天）、AI_EMBEDDING_MODEL、ALLOWED_ORIGIN
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { EMBEDDING_DIMENSIONS, resolveEmbeddingDimensions } from './embedding-dimensions.ts';

declare const Deno: {
  env: { get: (key: string) => string | undefined };
  serve: (handler: (request: Request) => Promise<Response>) => void;
};

const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? '';
const CORS: Record<string, string> = {
  // 生产环境务必把 ALLOWED_ORIGIN 设为实际站点；未设置时保持宽松，仅便于本地调试
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN || '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
};

const BASE_URL = (Deno.env.get('AI_BASE_URL') ?? 'https://open.bigmodel.cn/api/paas/v4').replace(/\/$/, '');
const API_KEY = Deno.env.get('AI_API_KEY') ?? '';
const MODEL = Deno.env.get('AI_MODEL') ?? 'glm-4-flash';
const EMBEDDING_MODEL = Deno.env.get('AI_EMBEDDING_MODEL') ?? '';
const DAILY_LIMIT = Number(Deno.env.get('AI_DAILY_LIMIT') ?? '100') || 100;

const MAX_BODY_BYTES = 128 * 1024;      // 请求体上限
const MAX_MESSAGES = 12;                // 单次对话消息条数
const MAX_CONTENT_CHARS = 12000;        // 单条消息长度
const MAX_INPUT_ITEMS = 32;             // embedding 输入条数
const MAX_INPUT_CHARS = 2000;           // 单条 embedding 文本
const UPSTREAM_TIMEOUT_MS = 45000;
const MAX_UPSTREAM_BYTES = 512 * 1024;  // 上游响应上限

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function badRequest(message: string): Response {
  return json({ error: message }, 400);
}

/** 校验 CORS 来源：设置了白名单就必须命中，未设置时放行（便于本地调试） */
function originAllowed(request: Request): boolean {
  if (!ALLOWED_ORIGIN) return true;
  const allowList = ALLOWED_ORIGIN.split(',').map((item) => item.trim()).filter(Boolean);
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  return allowList.includes('*') || allowList.includes(origin);
}

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

function validateChat(messages: unknown): ChatMessage[] | null {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) return null;
  const cleaned: ChatMessage[] = [];
  for (const item of messages) {
    if (!item || typeof item !== 'object') return null;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if (role !== 'system' && role !== 'user' && role !== 'assistant') return null;
    if (typeof content !== 'string') return null;
    if (content.length === 0 || content.length > MAX_CONTENT_CHARS) return null;
    cleaned.push({ role, content });
  }
  return cleaned;
}

function validateEmbeddings(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_INPUT_ITEMS) return null;
  const cleaned: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_INPUT_CHARS) return null;
    cleaned.push(item);
  }
  return cleaned;
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (!originAllowed(request)) return json({ error: 'origin not allowed' }, 403);
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!API_KEY) return json({ error: 'server missing AI_API_KEY' }, 500);

  const authorization = request.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return json({ error: 'login required' }, 401);

  // 先挡体积，再解析，最后才扣配额：畸形请求不能消耗用户额度
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) return json({ error: 'body too large' }, 413);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: 'body too large' }, 413);

  let body: {
    kind?: string;
    messages?: unknown;
    input?: unknown;
    dimensions?: unknown;
    temperature?: unknown;
    max_tokens?: unknown;
  };
  try {
    body = JSON.parse(raw);
  } catch {
    return badRequest('invalid json');
  }

  const kind = body.kind === 'embeddings' ? 'embeddings' : 'chat';
  if (kind !== 'embeddings' && body.kind && body.kind !== 'chat') return badRequest('invalid kind');

  const chat = kind === 'chat' ? validateChat(body.messages) : null;
  const inputs = kind === 'embeddings' ? validateEmbeddings(body.input) : null;
  if (kind === 'chat' && !chat) return badRequest('invalid messages');
  if (kind === 'embeddings' && !inputs) return badRequest('invalid input');
  if (kind === 'embeddings' && !EMBEDDING_MODEL) return badRequest('embeddings not configured');

  // 维度在扣配额前解析：非法值不消耗额度，也不会把无效参数发给上游
  let dimensions = EMBEDDING_DIMENSIONS;
  if (kind === 'embeddings') {
    const resolved = resolveEmbeddingDimensions(body.dimensions);
    if (resolved === null) return badRequest('invalid dimensions');
    dimensions = resolved;
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') as string,
    Deno.env.get('SUPABASE_ANON_KEY') as string,
    { global: { headers: { Authorization: authorization } } },
  );

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user) return json({ error: 'login required' }, 401);

  const { data: quota, error: quotaError } = await supabase.rpc('consume_ai_quota', { p_limit: DAILY_LIMIT });
  if (quotaError) return json({ error: 'quota', detail: quotaError.message }, 429);

  const target = kind === 'embeddings' ? BASE_URL + '/embeddings' : BASE_URL + '/chat/completions';
  const temperature = typeof body.temperature === 'number' ? Math.min(Math.max(body.temperature, 0), 1) : 0.2;
  const maxTokens = Number(body.max_tokens) > 0 ? Math.min(Number(body.max_tokens), 1600) : undefined;

  const payload =
    kind === 'embeddings'
      ? { model: EMBEDDING_MODEL, input: inputs, dimensions }
      : { model: MODEL, temperature, messages: chat, ...(maxTokens ? { max_tokens: maxTokens } : {}) };

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return json({ error: isTimeout ? 'upstream timeout' : 'upstream network error' }, isTimeout ? 504 : 502);
  }

  const text = await upstream.text();
  if (text.length > MAX_UPSTREAM_BYTES) return json({ error: 'upstream response too large' }, 502);

  if (!upstream.ok) {
    return json({ error: 'upstream error', status: upstream.status }, upstream.status >= 500 ? 502 : upstream.status);
  }

  return new Response(text, {
    status: 200,
    headers: {
      ...CORS,
      'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
      'X-Ai-Quota-Remaining': String(quota?.remaining ?? ''),
    },
  });
});

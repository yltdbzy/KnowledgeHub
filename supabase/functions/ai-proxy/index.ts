// @ts-nocheck
// Supabase Edge Function：AI 代理
// 目的：网页版不再把模型 key 打包进前端 JS——登录用户经每日配额校验后，由服务端转发给模型服务。
// 部署：
//   supabase functions deploy ai-proxy
//   supabase secrets set AI_API_KEY=你的key
// 可选 secrets：AI_BASE_URL（默认智谱）、AI_MODEL（默认 glm-4-flash）、AI_DAILY_LIMIT（默认 100 次/人/天）、
//              AI_EMBEDDING_MODEL、ALLOWED_ORIGIN（默认 *）
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

declare const Deno: {
  env: { get: (key: string) => string | undefined };
  serve: (handler: (request: Request) => Promise<Response>) => void;
};

const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? '*';
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const BASE_URL = (Deno.env.get('AI_BASE_URL') ?? 'https://open.bigmodel.cn/api/paas/v4').replace(/\/$/, '');
const API_KEY = Deno.env.get('AI_API_KEY') ?? '';
const MODEL = Deno.env.get('AI_MODEL') ?? 'glm-4-flash';
const EMBEDDING_MODEL = Deno.env.get('AI_EMBEDDING_MODEL') ?? '';
const DAILY_LIMIT = Number(Deno.env.get('AI_DAILY_LIMIT') ?? '100') || 100;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!API_KEY) return json({ error: 'server missing AI_API_KEY' }, 500);

  const authorization = request.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return json({ error: 'login required' }, 401);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') as string,
    Deno.env.get('SUPABASE_ANON_KEY') as string,
    { global: { headers: { Authorization: authorization } } },
  );

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user) return json({ error: 'login required' }, 401);

  const { data: quota, error: quotaError } = await supabase.rpc('consume_ai_quota', { p_limit: DAILY_LIMIT });
  if (quotaError) return json({ error: 'quota', detail: quotaError.message }, 429);

  let body: {
    kind?: 'chat' | 'embeddings';
    messages?: { role: string; content: string }[];
    input?: string[];
    temperature?: number;
    max_tokens?: number;
  };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid json' }, 400);
  }

  const isEmbedding = body.kind === 'embeddings';
  if (!isEmbedding && !Array.isArray(body.messages)) return json({ error: 'messages required' }, 400);

  const target = isEmbedding ? BASE_URL + '/embeddings' : BASE_URL + '/chat/completions';
  const payload = isEmbedding
    ? { model: EMBEDDING_MODEL || MODEL, input: body.input ?? [] }
    : {
        model: MODEL,
        temperature: typeof body.temperature === 'number' ? body.temperature : 0.2,
        messages: body.messages,
        ...(body.max_tokens ? { max_tokens: body.max_tokens } : {}),
      };

  const upstream = await fetch(target, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
    body: JSON.stringify(payload),
  });

  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { ...CORS, 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'X-Ai-Quota-Remaining': String(quota?.remaining ?? '') },
  });
});

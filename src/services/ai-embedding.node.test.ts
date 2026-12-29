import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import ts from 'typescript';

const h = vi.hoisted(() => {
  const rows = [
    {
      id: '11111111-1111-1111-1111-111111111111',
      title: '量子计算入门',
      summary: '量子比特与叠加态',
      author_name: '甲',
      published_at: null,
      content: '量子计算 量子比特 叠加 门 纠缠',
    },
    {
      id: '22222222-2222-2222-2222-222222222222',
      title: '量子算法笔记',
      summary: '量子算法与线路',
      author_name: '乙',
      published_at: null,
      content: '量子计算 算法 线路 测量',
    },
    {
      id: '33333333-3333-3333-3333-333333333333',
      title: '量子门进阶',
      summary: '量子门与纠缠',
      author_name: '丙',
      published_at: null,
      content: '量子计算 量子门 纠缠 测量',
    },
  ];
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.eq = () => builder;
  builder.order = () => builder;
  builder.limit = async () => ({ data: rows.map(({ content, ...r }) => r), error: null });
  builder.in = async (_col: string, ids: string[]) => ({
    data: rows.filter((r) => ids.includes(r.id)).map((r) => ({ id: r.id, content: r.content })),
    error: null,
  });
  return { rows, builder };
});

vi.mock('@/db/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) },
    from: () => h.builder,
  },
  supabaseConfigured: true,
}));

import { askKnowledge, invalidateCorpusCache, testAiEmbedding } from '@/services/ai';
import {
  EMBEDDING_DIMENSIONS,
  resolveEmbeddingDimensions,
} from '../../supabase/functions/ai-proxy/embedding-dimensions';

function jsonResponse(payload: unknown): Response {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

function vector(length: number, value = 0.01): number[] {
  return new Array(length).fill(value);
}

/** 1024 维单位向量：只有前两维非零，便于比较余弦 */
function axis(a: number, b: number): number[] {
  const v = new Array(EMBEDDING_DIMENSIONS).fill(0);
  v[0] = a;
  v[1] = b;
  return v;
}

function useAiWindow() {
  (globalThis as any).window = {
    __KH_CONFIG__: {
      ai: {
        baseUrl: 'https://probe.local/v4',
        apiKey: 'probe-key',
        model: 'glm-4-flash',
        embeddingModel: 'embedding-3',
        topK: 3,
        proxyUrl: '',
      },
    },
  };
}

type ProxyHandler = (request: Request) => Promise<Response>;

interface ProxyHarness {
  handler: ProxyHandler;
  calls: { quota: number; upstream: number; payloads: Array<{ url: string; body: any }> };
}

/** 上游响应需要 .text() 与 .headers，供 ai-proxy 读取 */
function upstreamResponse(payload: unknown): Response {
  const text = JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    text: async () => text,
    headers: new Headers({ 'content-type': 'application/json' }),
  } as unknown as Response;
}

/**
 * 在 Node 里执行真实的 ai-proxy 处理器：
 * 转译 index.ts，把远程 import 与本地 helper import 换成测试桩，再用 Deno.serve 捕获 handler。
 * 这样验证的是「非法维度在扣配额前返回 400」的真实控制流，而不只是纯函数。
 */
function loadProxyHandler(): ProxyHarness {
  const indexPath = fileURLToPath(
    new URL('../../supabase/functions/ai-proxy/index.ts', import.meta.url),
  );
  const source = readFileSync(indexPath, 'utf8');
  const patched = source
    .replace(
      "import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';",
      'const { createClient } = globalThis.__proxyDeps;',
    )
    .replace(
      "import { EMBEDDING_DIMENSIONS, resolveEmbeddingDimensions } from './embedding-dimensions.ts';",
      'const { EMBEDDING_DIMENSIONS, resolveEmbeddingDimensions } = globalThis.__proxyDeps;',
    );
  if (patched.includes('https://esm.sh/') || patched.includes("from './embedding-dimensions.ts'")) {
    throw new Error('ai-proxy 的 import 结构变了，请同步测试桩');
  }
  const js = ts.transpileModule(patched, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
  }).outputText;

  const env: Record<string, string> = {
    SUPABASE_URL: 'https://supabase.test',
    SUPABASE_ANON_KEY: 'anon-key',
    AI_BASE_URL: 'https://ai.test/v4',
    AI_API_KEY: 'test-key',
    AI_MODEL: 'glm-test',
    AI_EMBEDDING_MODEL: 'embedding-test',
    AI_DAILY_LIMIT: '10',
    ALLOWED_ORIGIN: '',
  };
  const calls = { quota: 0, upstream: 0, payloads: [] as Array<{ url: string; body: any }> };
  const supabase = {
    auth: {
      getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }),
    },
    rpc: async () => {
      calls.quota += 1;
      return { data: { remaining: 9 }, error: null };
    },
  };
  let handler: ProxyHandler | null = null;
  (globalThis as any).__proxyDeps = {
    createClient: () => supabase,
    EMBEDDING_DIMENSIONS,
    resolveEmbeddingDimensions,
  };
  (globalThis as any).Deno = {
    env: { get: (key: string) => env[key] },
    serve: (fn: ProxyHandler) => {
      handler = fn;
    },
  };
  globalThis.fetch = (async (url: any, init: any) => {
    calls.upstream += 1;
    const body = JSON.parse(String(init?.body ?? '{}'));
    calls.payloads.push({ url: String(url), body });
    if (String(url).endsWith('/embeddings')) {
      return upstreamResponse({ data: [{ index: 0, embedding: vector(EMBEDDING_DIMENSIONS) }] });
    }
    return upstreamResponse({ choices: [{ message: { content: 'ok' } }] });
  }) as any;

  new Function(js)();
  if (!handler) throw new Error('Deno.serve 没有捕获到 handler');
  return { handler, calls };
}

async function callProxy(handler: ProxyHandler, payload: unknown): Promise<Response> {
  return handler(
    new Request('https://proxy.test/ai-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
      body: JSON.stringify(payload),
    }),
  );
}

afterEach(() => {
  delete (globalThis as any).window;
  delete (globalThis as any).Deno;
  delete (globalThis as any).__proxyDeps;
  vi.restoreAllMocks();
  invalidateCorpusCache();
});

describe('resolveEmbeddingDimensions', () => {
  test('未传返回 1024，显式 1024 通过', () => {
    expect(resolveEmbeddingDimensions(undefined)).toBe(EMBEDDING_DIMENSIONS);
    expect(resolveEmbeddingDimensions(1024)).toBe(EMBEDDING_DIMENSIONS);
  });

  test('256/512/2048 及其他非法值全部拒绝', () => {
    const invalid: unknown[] = [256, 512, 2048, 0, -1, 1.5, '1024', 'abc', null, true, {}, []];
    for (const value of invalid) {
      expect(resolveEmbeddingDimensions(value)).toBeNull();
    }
  });
});

describe('callEmbeddings 请求体与响应校验', () => {
  test('直连请求带 dimensions=1024', async () => {
    let body: any = null;
    globalThis.fetch = (async (_url: any, init: any) => {
      body = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ data: [{ index: 0, embedding: vector(EMBEDDING_DIMENSIONS) }] });
    }) as any;

    const result = await testAiEmbedding({
      baseUrl: 'https://probe.local/v4',
      apiKey: 'probe-key',
      embeddingModel: 'embedding-3',
    });

    expect(body).toMatchObject({ model: 'embedding-3', dimensions: EMBEDDING_DIMENSIONS });
    expect(result.dimension).toBe(EMBEDDING_DIMENSIONS);
  });

  test('代理请求带 kind 与 dimensions=1024', async () => {
    let body: any = null;
    globalThis.fetch = (async (_url: any, init: any) => {
      body = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({ data: [{ index: 0, embedding: vector(EMBEDDING_DIMENSIONS) }] });
    }) as any;

    await testAiEmbedding({
      baseUrl: 'https://probe.local/v4',
      apiKey: '',
      embeddingModel: 'embedding-3',
      proxyUrl: 'https://probe.local/functions/v1/ai-proxy',
    });

    expect(body).toMatchObject({ kind: 'embeddings', dimensions: EMBEDDING_DIMENSIONS });
    expect(body.model).toBeUndefined();
  });

  test('2048 维响应被拒绝', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({ data: [{ index: 0, embedding: vector(2048) }] })) as any;

    await expect(
      testAiEmbedding({
        baseUrl: 'https://probe.local/v4',
        apiKey: 'probe-key',
        embeddingModel: 'embedding-3',
      }),
    ).rejects.toMatchObject({ kind: 'bad_embedding' });
  });

  test('单条响应缺 index 时按位置兼容', async () => {
    globalThis.fetch = (async () =>
      jsonResponse({ data: [{ embedding: vector(EMBEDDING_DIMENSIONS) }] })) as any;

    const result = await testAiEmbedding({
      baseUrl: 'https://probe.local/v4',
      apiKey: 'probe-key',
      embeddingModel: 'embedding-3',
    });
    expect(result.dimension).toBe(EMBEDDING_DIMENSIONS);
  });
});

describe('批量向量按 index 对齐', () => {
  test('乱序返回时按 index 回填，排名不被带偏', async () => {
    useAiWindow();
    let inputs: string[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (String(url).endsWith('/embeddings')) {
        inputs = body.input as string[];
        return jsonResponse({
          data: [
            { index: 0, embedding: axis(1, 0) },
            { index: 2, embedding: axis(0, 1) },
            { index: 1, embedding: axis(1, 0) },
            { index: 3, embedding: axis(0, 1) },
          ],
        });
      }
      return jsonResponse({ choices: [{ message: { content: 'ok [1]' } }] });
    }) as any;

    const answer = await askKnowledge('量子计算');
    const titles = inputs.slice(1).map((s) => s.split('\n')[0]);
    console.log('[aligned] inputs =', JSON.stringify(titles));
    console.log('[aligned] top =', answer.sources[0]?.title);

    expect(titles).toHaveLength(3);
    expect(answer.sources[0]?.title).toBe(titles[0]);
  });

  test('批量缺 index 报错并退回词法检索', async () => {
    useAiWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = (async (url: any) => {
      if (String(url).endsWith('/embeddings')) {
        return jsonResponse({
          data: [
            { embedding: axis(1, 0) },
            { embedding: axis(0, 1) },
            { embedding: axis(0, 1) },
            { embedding: axis(0, 1) },
          ],
        });
      }
      return jsonResponse({ choices: [{ message: { content: 'ok [1]' } }] });
    }) as any;

    const answer = await askKnowledge('量子计算');
    const error = warn.mock.calls[0]?.[1] as Error;
    console.log('[missing-index] warn =', error?.message);

    expect(answer.sources).toHaveLength(3);
    expect(error?.message).toContain('缺少有效 index');
  });

  test('index 重复被拒绝', async () => {
    useAiWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = (async (url: any) => {
      if (String(url).endsWith('/embeddings')) {
        return jsonResponse({
          data: [
            { index: 0, embedding: axis(1, 0) },
            { index: 0, embedding: axis(0, 1) },
            { index: 2, embedding: axis(0, 1) },
            { index: 3, embedding: axis(0, 1) },
          ],
        });
      }
      return jsonResponse({ choices: [{ message: { content: 'ok [1]' } }] });
    }) as any;

    await askKnowledge('量子计算');
    const error = warn.mock.calls[0]?.[1] as Error;
    console.log('[duplicate-index] warn =', error?.message);

    expect(error?.message).toContain('index 重复');
  });
});

describe('ai-proxy 维度契约（真实 Deno.serve 处理器）', () => {
  test('缺省与显式 1024 放行，且各扣一次配额', async () => {
    const { handler, calls } = loadProxyHandler();

    const defaultRes = await callProxy(handler, { kind: 'embeddings', input: ['hello'] });
    const explicitRes = await callProxy(handler, {
      kind: 'embeddings',
      input: ['hello'],
      dimensions: 1024,
    });

    expect(defaultRes.status).toBe(200);
    expect(explicitRes.status).toBe(200);
    expect(calls.quota).toBe(2);
    expect(calls.upstream).toBe(2);
    expect(calls.payloads[0]?.body.dimensions).toBe(1024);
    expect(calls.payloads[1]?.body.dimensions).toBe(1024);
  });

  test('256/512/2048/null/字符串/0/负数/小数在配额前拒绝', async () => {
    const { handler, calls } = loadProxyHandler();
    const invalid: unknown[] = [256, 512, 2048, null, '1024', 0, -1, 1.5];

    for (const dimensions of invalid) {
      const res = await callProxy(handler, { kind: 'embeddings', input: ['hello'], dimensions });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe('invalid dimensions');
    }

    expect(calls.quota).toBe(0);
    expect(calls.upstream).toBe(0);
  });

  test('chat 请求不受影响', async () => {
    const { handler, calls } = loadProxyHandler();
    const res = await callProxy(handler, {
      kind: 'chat',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.status).toBe(200);
    expect(calls.quota).toBe(1);
    expect(calls.upstream).toBe(1);
    expect(calls.payloads[0]?.url).toBe('https://ai.test/v4/chat/completions');
    expect(calls.payloads[0]?.body).not.toHaveProperty('dimensions');
  });
});

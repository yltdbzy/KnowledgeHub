import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isAiRequestError } from '@/lib/ai-errors';
import { aiConfig, testAiConnection, testAiEmbedding } from '@/services/ai';

const config = aiConfig();
const set = { baseUrl: config.baseUrl, apiKey: config.apiKey, model: config.model };

let server: Server;
let port = 0;
let mode = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '';
    req.resume();
    req.on('end', () => {
      if (mode === 'timeout') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: '慢回复' } }] }));
        }, 800);
        return;
      }
      if (mode === 'invalid-json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('<html>not json</html>');
        return;
      }
      if (url.startsWith('/embeddings-bad')) {
        // 1 条输入却回 2 条、维度还不一致，用来验证维度校验
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3] }] }));
        return;
      }
      const status = Number(mode);
      if (status === 401) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"bad key"}'); return; }
      if (status === 429) { res.writeHead(429, { 'Content-Type': 'application/json' }); res.end('{"error":"quota"}'); return; }
      if (status === 500) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"boom"}'); return; }
      if (mode === 'empty') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '   ' } }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '正常回复' } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  port = typeof address === 'object' && address ? address.port : 0;
});

afterAll(() => {
  server?.close();
});

const mock = () => ({ baseUrl: 'http://127.0.0.1:' + port, apiKey: 'test-key', model: 'mock', timeoutMs: 2000 });

async function expectKind(run: () => Promise<unknown>, kind: string) {
  try {
    await run();
    throw new Error('预期失败但成功了');
  } catch (error) {
    expect(isAiRequestError(error)).toBe(true);
    if (isAiRequestError(error)) {
      expect(error.kind).toBe(kind);
      expect(error.requestId).toBeTruthy();
    }
  }
}

describe('真实服务（智谱）', () => {
  it('Chat 调用成功并返回耗时与 requestId', async () => {
    const result = await testAiConnection(set);
    expect(result.text.trim().length).toBeGreaterThan(0);
    expect(result.latencyMs).toBeGreaterThan(0);
    expect(result.requestId.length).toBeGreaterThan(4);
  });

  it('Embedding 探测：成功则校验维度，限流/无额度则如实记录', async () => {
    try {
      const result = await testAiEmbedding({ ...set, embeddingModel: 'embedding-3' });
      expect(result.count).toBe(1);
      expect(result.dimension).toBeGreaterThan(0);
      console.log('embedding OK dimension =', result.dimension, 'latency =', result.latencyMs);
    } catch (error) {
      expect(isAiRequestError(error)).toBe(true);
      if (isAiRequestError(error)) {
        expect(['rate_limited', 'bad_request', 'unauthorized', 'forbidden']).toContain(error.kind);
        console.log('embedding 不可用:', error.kind, 'requestId', error.requestId);
      }
    }
  }, 60000);
});

describe('错误分类（本地 mock 服务）', () => {
  it('401 → unauthorized', async () => {
    mode = '401';
    await expectKind(() => testAiConnection(mock()), 'unauthorized');
  });
  it('429 → rate_limited', async () => {
    mode = '429';
    await expectKind(() => testAiConnection(mock()), 'rate_limited');
  });
  it('500 → server', async () => {
    mode = '500';
    await expectKind(() => testAiConnection(mock()), 'server');
  });
  it('空内容 → empty', async () => {
    mode = 'empty';
    await expectKind(() => testAiConnection(mock()), 'empty');
  });
  it('非 JSON → invalid_json', async () => {
    mode = 'invalid-json';
    await expectKind(() => testAiConnection(mock()), 'invalid_json');
  });
  it('超时 → timeout', async () => {
    mode = 'timeout';
    await expectKind(() => testAiConnection({ ...mock(), timeoutMs: 200 }), 'timeout');
  });
  it('向量条数与维度不符 → bad_embedding', async () => {
    mode = 'bad';
    await expectKind(
      () => testAiEmbedding({ baseUrl: 'http://127.0.0.1:' + port + '/embeddings-bad', apiKey: 'k', embeddingModel: 'm' }),
      'bad_embedding',
    );
  });
  it('代理模式未登录 → unauthorized', async () => {
    await expectKind(() => testAiConnection({ ...mock(), proxyUrl: 'http://127.0.0.1:' + port + '/proxy' }), 'unauthorized');
  });
});

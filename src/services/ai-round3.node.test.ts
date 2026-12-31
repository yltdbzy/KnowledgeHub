import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTimeGroundingHint, askKnowledge, invalidateCorpusCache } from '@/services/ai';
import { CREATIVE_REQUEST_NOTICE } from '@/lib/ai-intent';

interface Row {
  id: string;
  title: string;
  summary: string;
  author_name: string;
  published_at: string | null;
  content: string;
}

const h = vi.hoisted(() => ({
  rows: [] as Row[],
}));

vi.mock('@/db/supabase', () => {
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.eq = () => builder;
  builder.order = () => builder;
  builder.limit = async () => {
    h.rows = [...h.rows];
    return { data: h.rows.map(({ content, ...row }) => row), error: null };
  };
  builder.in = async (_column: string, ids: string[]) => ({
    data: h.rows.filter((row) => ids.includes(row.id)).map((row) => ({ id: row.id, content: row.content })),
    error: null,
  });
  return { supabase: { from: () => builder } };
});

const DOC_WEATHER: Row = {
  id: '11111111-aaaa-4aaa-8aaa-111111111111',
  title: '期末日记',
  summary: '今天天气不错',
  author_name: '甲',
  published_at: null,
  content: '今天天气不错，适合复习。',
};

const DOC_PLAN: Row = {
  id: '22222222-bbbb-4bbb-8bbb-222222222222',
  title: '寒假计划',
  summary: '学习安排',
  author_name: '甲',
  published_at: null,
  content: '作者计划在寒假学习 Java，没有说明具体开始时间。',
};

const DOC_DATE: Row = {
  id: '33333333-cccc-4ccc-8ccc-333333333333',
  title: '寒假计划',
  summary: '学习安排',
  author_name: '甲',
  published_at: null,
  content: '作者明确表示将在 1 月 5 日开始学习 Java。',
};

const DOC_STARTED: Row = {
  id: '44444444-dddd-4ddd-8ddd-444444444444',
  title: '学习近况',
  summary: 'Java 学习',
  author_name: '甲',
  published_at: null,
  content: '作者已经正式开始学习 Java 了。',
};

describe('buildTimeGroundingHint（q18 时间/计划约束）', () => {
  it('测试 A：资料只说寒假学习 Java、问什么时候开始 → 提示资料没有提供具体开始时间且不得推断元旦/具体日期', () => {
    const hint = buildTimeGroundingHint(
      '作者决定寒假学习什么？什么时候开始？',
      '作者计划在寒假学习 Java，没有说明具体开始时间。',
    );
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).toContain('如把“寒假”写成“元旦/元旦假期”');
    expect(hint).toContain('不要因此把整题拒答');
  });

  it('测试 B：资料明确写 1 月 5 日 → 提示允许按原文回答该日期、不得判资料不足', () => {
    const hint = buildTimeGroundingHint('作者什么时候开始学习 Java？', '作者明确表示将在 1 月 5 日开始学习 Java。');
    expect(hint).toContain('1 月 5 日');
    expect(hint).toContain('不得判为资料不足');
  });

  it('测试 C：资料只说计划 → 提示区分计划与已经开始', () => {
    const hint = buildTimeGroundingHint('作者是不是已经开始学习 Java 了？', '作者计划在寒假学习 Java。');
    expect(hint).toContain('没有说明已经开始');
    expect(hint).toContain('不得把计划说成已经开始');
  });

  it('测试 D：资料明确已经开始 → 提示按原文回答，不误拒', () => {
    const hint = buildTimeGroundingHint('作者已经开始学习 Java 了吗？', '作者已经正式开始学习 Java 了。');
    expect(hint).toContain('资料已明确说明实际是否已经开始');
  });

  it('测试 E：普通知识库问题不需要时间提示', () => {
    expect(buildTimeGroundingHint('作者决定寒假学习什么？', '作者计划在寒假学习 Java。')).toBeNull();
  });

  it('真实 q18 语料（标题含“元旦临近”但正文只说可能寒假）不把元旦当开始时间', () => {
    const context =
      '[1] 标题：元旦临近，期末压力来袭\n作者：甲\n摘要：期末复习\n正文：对了，其实还下定决心学Java的，不知道够不够时间，可能寒假吧。';
    const hint = buildTimeGroundingHint('作者想学 Java，结合他的时间安排该从什么时候开始？', context);
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('资料明确写到了具体时间');
  });
});

describe('askKnowledge round3：q15 外部实时 notice 分类', () => {
  let chatCalls = 0;
  let embeddingCalls = 0;
  let totalFetchCalls = 0;
  let lastSystemPrompt = '';

  function stubFetch(reply: string | null = null) {
    chatCalls = 0;
    embeddingCalls = 0;
    totalFetchCalls = 0;
    lastSystemPrompt = '';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      totalFetchCalls += 1;
      if (url.includes('/chat/completions')) {
        chatCalls += 1;
        try {
          const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: { role?: string; content?: string }[] };
          lastSystemPrompt = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        } catch {
          lastSystemPrompt = '';
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: reply ?? '' } }] }), { status: 200 });
      }
      if (url.includes('/embeddings')) {
        embeddingCalls += 1;
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
  }

  beforeEach(() => {
    vi.stubEnv('VITE_AI_BASE_URL', 'https://glm.test/v4');
    vi.stubEnv('VITE_AI_API_KEY', 'test-key');
    vi.stubEnv('VITE_AI_MODEL', 'glm-4-flash');
    vi.stubEnv('VITE_AI_EMBEDDING_MODEL', '');
    vi.stubEnv('VITE_AI_PROXY_URL', '');
    vi.stubEnv('VITE_AI_TOP_K', '5');
    h.rows = [];
    invalidateCorpusCache();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    invalidateCorpusCache();
  });

  it('A. 外部实时问题（天气）：模型答资料不足时 notice 进入 capability，不误报无引用提示', async () => {
    h.rows = [DOC_WEATHER];
    stubFetch('资料中没有提供相关信息。');

    const res = await askKnowledge('今天北京天气怎么样？');

    expect(chatCalls).toBe(1);
    expect(embeddingCalls).toBe(0);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe('资料中没有提供相关信息。');
    expect(res.notice).toBe(
      '回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。该问题需要外部实时信息，模型无法提供，已拒答。',
    );
    expect(res.notice).not.toContain('资料中没有提供该问题所需的信息');
    expect(res.notice).not.toContain('模型没有标注引用编号');
  });

  it('B. 普通资料不足（资料中有没有介绍 EDA？）：仍为 insufficient，不进入 capability', async () => {
    h.rows = [
      {
        id: '55555555-eeee-4eee-8eee-555555555555',
        title: '技术笔记',
        summary: '课程记录',
        author_name: '甲',
        published_at: null,
        content: '考试科目还有EDA和物理。',
      },
    ];
    stubFetch('资料中没有提供相关信息。');

    const res = await askKnowledge('资料中有没有介绍 EDA？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('llm');
    expect(res.notice).toBe(
      '回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。资料中没有提供该问题所需的信息，模型已拒答。',
    );
    expect(res.notice).not.toContain('外部实时信息');
    expect(res.notice).not.toContain('模型没有标注引用编号');
  });

  it('C. 正常知识库回答（作者决定寒假学习什么？）：保持正常 notice，不被 capability/insufficient 覆盖', async () => {
    h.rows = [DOC_PLAN];
    stubFetch('作者决定寒假学习Java [1]。');

    const res = await askKnowledge('作者决定寒假学习什么？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe('作者决定寒假学习Java [1]。');
    expect(res.notice).toBe('回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。');
    expect(res.notice).not.toContain('外部实时信息');
    expect(res.notice).not.toContain('资料中没有提供该问题所需的信息');
  });

  it('D. 创作问题（帮我写一首春天的诗。）：仍由 creative 闸门拦截，零检索零模型调用', async () => {
    h.rows = [DOC_PLAN];
    stubFetch(null);

    const res = await askKnowledge('帮我写一首春天的诗。');

    expect(res.mode).toBe('retrieval');
    expect(res.answer).toBe('');
    expect(res.sources).toEqual([]);
    expect(res.notice).toBe(CREATIVE_REQUEST_NOTICE);
    expect(chatCalls).toBe(0);
    expect(embeddingCalls).toBe(0);
    expect(totalFetchCalls).toBe(0);
  });
});

describe('askKnowledge round3：q18 时间/计划约束（离线 mock 模型）', () => {
  let chatCalls = 0;
  let embeddingCalls = 0;
  let lastSystemPrompt = '';

  function stubFetch(reply: string) {
    chatCalls = 0;
    embeddingCalls = 0;
    lastSystemPrompt = '';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/chat/completions')) {
        chatCalls += 1;
        try {
          const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: { role?: string; content?: string }[] };
          lastSystemPrompt = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        } catch {
          lastSystemPrompt = '';
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }), { status: 200 });
      }
      if (url.includes('/embeddings')) {
        embeddingCalls += 1;
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
  }

  beforeEach(() => {
    vi.stubEnv('VITE_AI_BASE_URL', 'https://glm.test/v4');
    vi.stubEnv('VITE_AI_API_KEY', 'test-key');
    vi.stubEnv('VITE_AI_MODEL', 'glm-4-flash');
    vi.stubEnv('VITE_AI_EMBEDDING_MODEL', '');
    vi.stubEnv('VITE_AI_PROXY_URL', '');
    vi.stubEnv('VITE_AI_TOP_K', '5');
    h.rows = [];
    invalidateCorpusCache();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    invalidateCorpusCache();
  });

  it('测试 A：原文只说寒假学习 Java → 提示无具体开始时间，合规回答正常返回且无元旦/具体日期推断', async () => {
    h.rows = [DOC_PLAN];
    const reply = '作者计划在寒假学习 Java [1]。资料中没有提供具体开始时间。';
    stubFetch(reply);

    const res = await askKnowledge('作者决定寒假学习什么？什么时候开始？');

    expect(chatCalls).toBe(1);
    expect(embeddingCalls).toBe(0);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(reply);
    expect(res.answer).toContain('寒假学习 Java');
    expect(res.answer).toContain('资料中没有提供具体开始时间');
    expect(res.answer).not.toContain('元旦');
    expect(res.answer).not.toMatch(/\d{1,2}\s*月\s*\d{1,2}\s*[日号]/);
    expect(res.notice).toBe('回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。');
    expect(lastSystemPrompt).toContain('资料没有提供具体开始时间/日期');
    expect(lastSystemPrompt).toContain('如把“寒假”写成“元旦/元旦假期”');
  });

  it('测试 B：原文明确写 1 月 5 日开始学习 Java → 提示允许按原文答日期，不误判资料不足', async () => {
    h.rows = [DOC_DATE];
    const reply = '作者将在 1 月 5 日开始学习 Java [1]。';
    stubFetch(reply);

    const res = await askKnowledge('作者什么时候开始学习 Java？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(reply);
    expect(res.answer).toContain('1 月 5 日');
    expect(res.notice).toBe('回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。');
    expect(res.notice).not.toContain('资料中没有提供该问题所需的信息');
    expect(lastSystemPrompt).toContain('“1 月 5 日”');
    expect(lastSystemPrompt).toContain('不得判为资料不足');
  });

  it('测试 C：原文只说计划 → 提示区分计划与已经开始，合规回答不被拒答', async () => {
    h.rows = [DOC_PLAN];
    const reply = '资料只说作者计划在寒假学习 Java，没有说明是否已经开始 [1]。';
    stubFetch(reply);

    const res = await askKnowledge('作者是不是已经开始学习 Java 了？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(reply);
    expect(res.answer).toContain('计划');
    expect(res.answer).toContain('没有说明是否已经开始');
    expect(res.answer).not.toContain('已经开始学习');
    expect(res.notice).toBe('回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。');
    expect(lastSystemPrompt).toContain('没有说明已经开始');
    expect(lastSystemPrompt).toContain('不得把计划说成已经开始');
  });

  it('测试 D：原文明确说已经开始 → 提示允许按原文确认，不误拒答', async () => {
    h.rows = [DOC_STARTED];
    const reply = '作者已经开始学习 Java [1]。';
    stubFetch(reply);

    const res = await askKnowledge('作者已经开始学习 Java 了吗？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(reply);
    expect(res.notice).toBe('回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。');
    expect(res.notice).not.toContain('资料中没有提供该问题所需的信息');
    expect(lastSystemPrompt).toContain('资料已明确说明实际是否已经开始');
  });

  it('测试 E：正常知识库问答（作者决定寒假学习什么？）不附加时间约束、不拒答', async () => {
    h.rows = [DOC_PLAN];
    const reply = '作者决定寒假学习 Java [1]。';
    stubFetch(reply);

    const res = await askKnowledge('作者决定寒假学习什么？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(reply);
    expect(res.notice).toBe('回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。');
    expect(lastSystemPrompt).not.toContain('资料没有提供具体开始时间/日期');
    expect(lastSystemPrompt).not.toContain('资料只提到计划/打算/安排');
  });
});

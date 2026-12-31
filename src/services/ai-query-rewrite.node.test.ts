import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askKnowledge, invalidateCorpusCache, parseRewriteQueries } from '@/services/ai';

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
  builder.limit = async () => ({ data: h.rows.map(({ content, ...row }) => row), error: null });
  builder.in = async (_column: string, ids: string[]) => ({
    data: h.rows.filter((row) => ids.includes(row.id)).map((row) => ({ id: row.id, content: row.content })),
    error: null,
  });
  return { supabase: { from: () => builder } };
});

const DOC_YUAN: Row = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '元旦临近，期末压力来袭',
  summary: '期末复习、抢课与技术栈计划',
  author_name: '甲',
  published_at: null,
  content: '今天是2026年12月29号。再过两天就元旦了。期末临近。明天要体育选课了。终于有羽毛球课了。今天回顾了一下大一写的自传。还有EDA和物理两个考试特别难考。',
};

const DOC_ZHUAN: Row = {
  id: '22222222-2222-4222-8222-222222222222',
  title: '自传：成长与梦想',
  summary: '复读与大学规划',
  author_name: '甲',
  published_at: null,
  content: '我喜欢打羽毛球，它让我舒缓压力、交到朋友。复读了一年，现在是大一新生，与很多大一新生不同，按正常轨迹应该是大二了。',
};

const DOC_FIRST: Row = {
  id: '33333333-3333-4333-8333-333333333333',
  title: '第一次',
  summary: '第一次用AI做小程序',
  author_name: '甲',
  published_at: null,
  content: '这是我第一次依靠ai开发了这个小程序。我一个大二学生只花费一天左右的时间便可以弄出来。',
};

describe('parseRewriteQueries', () => {
  it('去掉编号和引号、忽略空行/过短行，最多保留 3 组', () => {
    expect(parseRewriteQueries('1. 羽毛球 体育课\n2. "球类 运动"\n\n3. 好\n4. 第四条')).toEqual([
      '羽毛球 体育课',
      '球类 运动',
      '第四条',
    ]);
    expect(parseRewriteQueries('')).toEqual([]);
    expect(parseRewriteQueries('甲\n乙')).toEqual([]);
  });
});

describe('askKnowledge BM25 零命中查询改写', () => {
  let chatCalls = 0;
  let embeddingCalls = 0;
  let requests: { system: string; user: string }[] = [];

  function stubFetch(rewriteReply: string, answerReply: string, rewriteFails = false) {
    chatCalls = 0;
    embeddingCalls = 0;
    requests = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/chat/completions')) {
        chatCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: { role?: string; content?: string }[] };
        const system = body.messages?.find((m) => m.role === 'system')?.content ?? '';
        const user = body.messages?.find((m) => m.role === 'user')?.content ?? '';
        requests.push({ system, user });
        if (system.includes('检索查询改写助手')) {
          if (rewriteFails) return new Response('{"error":"boom"}', { status: 500 });
          return new Response(JSON.stringify({ choices: [{ message: { content: rewriteReply } }] }), { status: 200 });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: answerReply } }] }), { status: 200 });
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
    h.rows = [DOC_YUAN, DOC_ZHUAN, DOC_FIRST];
    invalidateCorpusCache();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    invalidateCorpusCache();
  });

  it('q21 型（运动→羽毛球）：零命中后改写检索词、二次检索命中 2 篇并正常作答', async () => {
    const answerReply = '《元旦临近，期末压力来袭》和《自传：成长与梦想》都提到过羽毛球 [1]。';
    stubFetch('羽毛球 体育课\n球类 运动', answerReply);

    const res = await askKnowledge('作者在几篇文章里都提到过哪项运动？');

    expect(chatCalls).toBe(2);
    expect(embeddingCalls).toBe(0);
    expect(requests[0].system).toContain('检索查询改写助手');
    expect(requests[0].user).toContain('羽毛球');
    expect(requests[0].user).toContain('作者在几篇文章里都提到过哪项运动？');
    expect(requests[1].system).toContain('你是 KnowledgeHub 的知识库助手');
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(answerReply);
    expect(res.sources).toHaveLength(2);
    expect(res.sources.map((s) => s.title).sort()).toEqual(['元旦临近，期末压力来袭', '自传：成长与梦想']);
    expect(res.notice).toContain('原始问题未直接命中，已用模型改写检索词后重试。');
    expect(res.notice).not.toContain('没有检索到相关片段');
  });

  it('q19 型（共同身份/阶段→大一/大二/学生）：零命中后改写检索词命中 3 篇并正常作答', async () => {
    const answerReply = '三篇文章写的是同一名在校大学生（大一/大二学生）[1]。';
    stubFetch('大一 大二 学生 在校经历', answerReply);

    const res = await askKnowledge('这三篇文章里，作者的共同身份和所处阶段是什么？');

    expect(chatCalls).toBe(2);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(answerReply);
    expect(res.sources).toHaveLength(3);
    expect(res.notice).toContain('原始问题未直接命中，已用模型改写检索词后重试。');
  });

  it('q19 型多行改写：身份/阶段分两行覆盖“大一、大二、学生、在校”，命中全部 3 篇', async () => {
    const answerReply = '三篇文章的作者都是在校大学生（大一/大二学生）[1][2][3]。';
    stubFetch('大一 大二 学生 大学生\n在校 经历 复读', answerReply);

    const res = await askKnowledge('这三篇文章里，作者的共同身份和所处阶段是什么？');

    expect(chatCalls).toBe(2);
    expect(requests[0].system).toContain('2-3 行');
    expect(requests[0].system).toContain('每个概念或方面单独占一行');
    expect(requests[0].system).toContain('分别写进不同行');
    expect(requests[0].user).toContain('大一新生');
    expect(requests[0].user).toContain('大二');
    expect(res.mode).toBe('llm');
    expect(res.sources).toHaveLength(3);
    expect(res.sources.map((s) => s.title).sort()).toEqual(['第一次', '元旦临近，期末压力来袭', '自传：成长与梦想'].sort());
    expect(res.notice).toContain('原始问题未直接命中，已用模型改写检索词后重试。');
  });

  it('q21 型多行改写：两行关键词合并去重后命中 2 篇运动相关文章', async () => {
    const answerReply = '《元旦临近，期末压力来袭》和《自传：成长与梦想》都提到过羽毛球 [1][2]。';
    stubFetch('羽毛球 体育课 羽毛球课\n球类 运动', answerReply);

    const res = await askKnowledge('作者在几篇文章里都提到过哪项运动？');

    expect(chatCalls).toBe(2);
    expect(requests[0].system).toContain('2-3 行');
    expect(requests[0].system).toContain('运动');
    expect(requests[0].system).toContain('羽毛球');
    expect(res.mode).toBe('llm');
    expect(res.sources).toHaveLength(2);
    expect(res.sources.map((s) => s.title).sort()).toEqual(['元旦临近，期末压力来袭', '自传：成长与梦想'].sort());
    expect(res.notice).toContain('原始问题未直接命中，已用模型改写检索词后重试。');
  });

  it('q19 提示词约束：多来源引用归属/不一致归纳规则注入，合规 mock 回答正常返回', async () => {
    const answerReply =
      '资料[1]称作者是大一新生，资料[2]中作者提到自己是大二学生；资料[3]写的是期末、考试与体育选课，没有提到年级。三篇文章的作者都是在校大学生（大一/大二学生）[1][2][3]。';
    stubFetch('大一 大二 学生 大学生\n在校 经历 复读', answerReply);

    const res = await askKnowledge('这三篇文章里，作者的共同身份和所处阶段是什么？');

    expect(chatCalls).toBe(2);
    expect(requests[1].system).toContain('引用编号只能标在明确写出该事实的来源之后');
    expect(requests[1].system).toContain('资料[n]中提到');
    expect(requests[1].system).toContain('多个来源说法不一致时');
    expect(requests[1].system).toContain('在校大学生（大一/大二）');
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(answerReply);
    expect(res.sources).toHaveLength(3);
    expect(res.notice).toContain('原始问题未直接命中，已用模型改写检索词后重试。');
    expect(res.notice).not.toContain('检测到可能的引用归属问题');
  });

  it('q19 真实误标回答：只在 notice 追加归属提示，正文与引用保持原样', async () => {
    const badAnswer =
      '作者的共同身份是大一新生。资料[1]中提到作者是一名大一新生，资料[2]中作者提到自己是大二学生，但这是在描述他第一次使用AI开发小程序的经历，并非作者当前的阶段，资料[3]中也提到作者是大一新生，并回顾了自己大一的自传。因此，可以确定作者的共同身份是大一新生。';
    stubFetch('大一 大二 学生 大学生\n在校 经历 复读', badAnswer);

    const res = await askKnowledge('这三篇文章里，作者的共同身份和所处阶段是什么？');

    expect(chatCalls).toBe(2);
    expect(res.mode).toBe('llm');
    expect(res.answer).toBe(badAnswer);
    expect(res.sources).toHaveLength(3);
    expect(res.notice).toContain('原始问题未直接命中，已用模型改写检索词后重试。');
    expect(res.notice).toContain('检测到可能的引用归属问题');
    expect(res.notice).toContain('资料[3]中的“作者是大一新生”');
    expect(res.notice).toContain('请对照原文核实');
  });

  it('改写后的检索词仍零命中：回退原“没有检索到相关片段”结果，不进入回答模型', async () => {
    stubFetch('量子 计算', '不应被调用');

    const res = await askKnowledge('作者在几篇文章里都提到过哪项运动？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('retrieval');
    expect(res.answer).toBe('');
    expect(res.sources).toEqual([]);
    expect(res.notice).toBe('没有检索到相关片段。换个说法或补充关键词再试，例如换成文章中出现的术语。');
  });

  it('改写调用失败：安全回退原无命中结果，不抛出异常', async () => {
    stubFetch('', '', true);

    const res = await askKnowledge('作者在几篇文章里都提到过哪项运动？');

    expect(chatCalls).toBe(1);
    expect(res.mode).toBe('retrieval');
    expect(res.answer).toBe('');
    expect(res.sources).toEqual([]);
    expect(res.notice).toBe('没有检索到相关片段。换个说法或补充关键词再试，例如换成文章中出现的术语。');
  });

  it('未配置大模型时零命中直接返回原结果，不发起任何模型调用', async () => {
    vi.stubEnv('VITE_AI_BASE_URL', '');
    vi.stubEnv('VITE_AI_API_KEY', '');
    stubFetch('羽毛球', '不应被调用');

    const res = await askKnowledge('作者在几篇文章里都提到过哪项运动？');

    expect(chatCalls).toBe(0);
    expect(embeddingCalls).toBe(0);
    expect(res.mode).toBe('retrieval');
    expect(res.answer).toBe('');
    expect(res.notice).toBe('没有检索到相关片段。换个说法或补充关键词再试，例如换成文章中出现的术语。');
  });

  it('BM25 原本有命中的问题不走改写（只调用 1 次回答模型）', async () => {
    const answerReply = '作者复读了一年 [1]。';
    stubFetch('不应触发改写', answerReply);

    const res = await askKnowledge('作者复读之后考上了哪所学校？');

    expect(chatCalls).toBe(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].system).toContain('你是 KnowledgeHub 的知识库助手');
    expect(requests[0].system).not.toContain('检索查询改写助手');
    expect(res.mode).toBe('llm');
    expect(res.notice).not.toContain('原始问题未直接命中');
  });

  it('改写命中资料后仍经过定义证据闸门：无定义证据时拒答', async () => {
    stubFetch('EDA 考试', '不应被调用');

    const res = await askKnowledge('什么是电子设计自动化？');

    expect(chatCalls).toBe(1); // 仅改写调用；回答模型的调用被前置闸门拦截
    expect(res.mode).toBe('retrieval');
    expect(res.answer).toBe('资料中没有提供相关信息。');
    expect(res.sources).toHaveLength(1);
    expect(res.notice).toContain('已直接拒答（未调用大模型）');
  });
});

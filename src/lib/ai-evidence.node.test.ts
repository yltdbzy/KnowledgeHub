import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildModelSourceText,
  detectDefinitionQuestion,
  findUnsupportedDefinitionSentences,
  hasDefinitionEvidence,
} from './ai-evidence';
import { askKnowledge, invalidateCorpusCache } from '@/services/ai';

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
  metaQueries: 0,
  bodyQueries: 0,
}));

vi.mock('@/db/supabase', () => {
  const builder: Record<string, unknown> = {};
  builder.select = () => builder;
  builder.eq = () => builder;
  builder.order = () => builder;
  builder.limit = async () => {
    h.metaQueries += 1;
    return { data: h.rows.map(({ content, ...row }) => row), error: null };
  };
  builder.in = async (_column: string, ids: string[]) => {
    h.bodyQueries += 1;
    return {
      data: h.rows.filter((row) => ids.includes(row.id)).map((row) => ({ id: row.id, content: row.content })),
      error: null,
    };
  };
  return { supabase: { from: () => builder } };
});

const DOC_YUAN_DAN: Row = {
  id: '11111111-1111-1111-1111-111111111111',
  title: '元旦临近，期末压力来袭',
  summary: '期末复习、抢课与技术栈计划',
  author_name: '甲',
  published_at: null,
  content: '这学期还有两个要学的，就是MySQL和Linux这两个技术栈。考试科目还有EDA和物理。',
};

const DOC_ZHUAN: Row = {
  id: '22222222-2222-2222-2222-222222222222',
  title: '自传：成长与梦想',
  summary: '复读与大学规划',
  author_name: '乙',
  published_at: null,
  content: '作者复读了一年，考上了广东工业大学。复读的原因就不在此叙述。作者计划在寒假学习Java。',
};

const DOC_MYSQL_DEF: Row = {
  id: '33333333-3333-3333-3333-333333333333',
  title: 'MySQL入门',
  summary: '数据库学习笔记',
  author_name: '张三',
  published_at: null,
  content: 'MySQL 是一种关系型数据库管理系统。',
};

describe('detectDefinitionQuestion', () => {
  it('识别定义类问法并抽出概念', () => {
    expect(detectDefinitionQuestion('MySQL 和 Linux 分别是什么？')).toEqual({
      isDefinition: true,
      concepts: ['MySQL', 'Linux'],
    });
    expect(detectDefinitionQuestion('什么是 EDA？它在芯片设计中起什么作用？')).toEqual({
      isDefinition: true,
      concepts: ['EDA'],
    });
    expect(detectDefinitionQuestion('MySQL 是什么')).toEqual({ isDefinition: true, concepts: ['MySQL'] });
  });

  it('不把普通知识库问题误判为定义问题', () => {
    for (const question of [
      '作者复读的具体原因是什么？',
      '作者认为以后传统手写代码会变成什么？',
      '作者决定寒假学什么？',
      'EDA 和物理考试分别安排在哪一天？',
      '作者这学期还想学哪两个技术栈？',
      '写诗有哪些技巧？',
    ]) {
      expect(detectDefinitionQuestion(question).isDefinition, question).toBe(false);
    }
  });
});

describe('hasDefinitionEvidence', () => {
  it('真实的模型 context 格式：[1]/标题/作者/摘要/正文 中的定义句能被识别', () => {
    const context = buildModelSourceText([
      { title: 'MySQL入门', author_name: '张三', summary: '数据库学习笔记', content: 'MySQL 是一种关系型数据库管理系统。' },
    ]);
    expect(context).toContain('[1] 标题：MySQL入门');
    expect(context).toContain('作者：张三');
    expect(context).toContain('摘要：数据库学习笔记');
    expect(context).toContain('正文：MySQL 是一种关系型数据库管理系统。');
    expect(hasDefinitionEvidence(['MySQL'], context)).toEqual({ ok: true, missing: [] });

    const colonContext = buildModelSourceText([
      {
        title: 'EDA笔记',
        author_name: '李四',
        summary: 'EDA：电子设计自动化，是用于辅助芯片设计的软件工具。',
        content: '考试安排见下。',
      },
    ]);
    expect(colonContext).toContain('摘要：EDA：电子设计自动化');
    expect(hasDefinitionEvidence(['EDA'], colonContext)).toEqual({ ok: true, missing: [] });
  });

  it('真实的模型 context 格式：只有名称没有定义时判为无证据', () => {
    const context = buildModelSourceText([DOC_YUAN_DAN, DOC_ZHUAN]);
    expect(context).toContain('[1] 标题：元旦临近，期末压力来袭');
    expect(context).toContain('正文：这学期还有两个要学的，就是MySQL和Linux这两个技术栈。');
    expect(hasDefinitionEvidence(['MySQL', 'Linux'], context)).toEqual({
      ok: false,
      missing: ['MySQL', 'Linux'],
    });
    expect(hasDefinitionEvidence(['EDA'], context)).toEqual({ ok: false, missing: ['EDA'] });
  });

  it('定义证据正例', () => {
    const positives: Array<[string, string]> = [
      ['MySQL是一种关系型数据库管理系统。', 'MySQL'],
      ['EDA 是电子设计自动化的简称。', 'EDA'],
      ['EDA 称为电子设计自动化。', 'EDA'],
      ['EDA 全称是电子设计自动化。', 'EDA'],
      ['MySQL：一种关系型数据库管理系统。', 'MySQL'],
      ['EDA：电子设计自动化，是用于辅助芯片设计的软件工具。', 'EDA'],
      ['EDA：指电子设计自动化。', 'EDA'],
    ];
    for (const [source, concept] of positives) {
      expect(hasDefinitionEvidence([concept], source), source).toEqual({ ok: true, missing: [] });
    }
  });

  it('归属/评价/随意描述不算定义证据（反例）', () => {
    const negatives: Array<[string, string]> = [
      ['MySQL 是作者计划学习的内容。', 'MySQL'],
      ['Linux 是作者以前接触过的系统。', 'Linux'],
      ['作者认为 MySQL 是一个值得学习的方向。', 'MySQL'],
      ['对了，突然想到其实这学期还有两个要学的，就是MySQL和Linux这两个技术栈。', 'MySQL'],
      ['这学期还有两个要学的，就是MySQL和Linux这两个技术栈。', 'Linux'],
      ['EDA 和物理两个考试都特别难考。', 'EDA'],
      ['MySQL 属于数据库领域。', 'MySQL'],
      ['MySQL 指向未来的技术方向。', 'MySQL'],
      ['MySQL 是指作者未来想学习的内容。', 'MySQL'],
      ['MySQL 属于关系型数据库管理系统。', 'MySQL'],
      ['MySQL 称为作者常用工具。', 'MySQL'],
      ['MySQL：属于数据库领域。', 'MySQL'],
      ['MySQL：指向未来的技术方向。', 'MySQL'],
      ['MySQL：作者计划学习的技术栈。', 'MySQL'],
      ['MySQL：学习计划。', 'MySQL'],
      ['EDA：考试安排。', 'EDA'],
      ['MySQL：第三章内容。', 'MySQL'],
      ['MySQL：作者推荐的学习方向。', 'MySQL'],
      ['MySQL：从入门到精通。', 'MySQL'],
    ];
    for (const [source, concept] of negatives) {
      expect(hasDefinitionEvidence([concept], source), source).toEqual({ ok: false, missing: [concept] });
    }
  });

  it('单字符英文概念 C 支持定义证据与后置检查（1–24 字概念范围）', () => {
    expect(detectDefinitionQuestion('C 是什么？')).toEqual({ isDefinition: true, concepts: ['C'] });

    const defined = buildModelSourceText([
      { title: 'C语言入门', author_name: '甲', summary: '编程语言笔记', content: 'C 是一种编程语言。' },
    ]);
    expect(hasDefinitionEvidence(['C'], defined)).toEqual({ ok: true, missing: [] });

    const undefinedContext = buildModelSourceText([DOC_YUAN_DAN]);
    expect(findUnsupportedDefinitionSentences('C 是一种编程语言。', undefinedContext)).toEqual([
      { sentence: 'C 是一种编程语言', subject: 'C' },
    ]);
  });
});

describe('findUnsupportedDefinitionSentences', () => {
  it('识别资料外定义句（含 q11 型复合句，中英文句末符号都能切句）', () => {
    const context = buildModelSourceText([DOC_YUAN_DAN, DOC_ZHUAN]);
    const answer =
      'MySQL 是一种关系型数据库管理系统，它是一种开源软件，广泛用于存储、检索和管理数据。' +
      'Linux 是一种类Unix操作系统，它基于Unix操作系统，以开源方式发布。\n\n资料中没有提供相关信息 [1]。';
    const found = findUnsupportedDefinitionSentences(answer, context);
    expect(found.map((item) => item.subject)).toEqual(['MySQL', 'Linux']);

    const englishPeriod = 'MySQL 是一种关系型数据库管理系统. Linux 是一种操作系统.';
    expect(findUnsupportedDefinitionSentences(englishPeriod, context).map((item) => item.subject)).toEqual([
      'MySQL',
      'Linux',
    ]);

    const colonAnswer = 'EDA：电子设计自动化，是用于辅助芯片设计的软件工具。';
    expect(findUnsupportedDefinitionSentences(colonAnswer, context)).toHaveLength(1);
  });

  it('资料有明确定义时不标记；合法定义句不误伤', () => {
    const context = buildModelSourceText([DOC_MYSQL_DEF]);
    expect(findUnsupportedDefinitionSentences('MySQL 是一种关系型数据库管理系统 [1]。', context)).toEqual([]);
    expect(findUnsupportedDefinitionSentences('MySQL：一种关系型数据库管理系统 [1]。', context)).toEqual([]);
  });

  it('正常描述/归属句不被当成资料外定义', () => {
    const context = buildModelSourceText([DOC_YUAN_DAN, DOC_ZHUAN]);
    for (const answer of [
      '作者在《元旦临近，期末压力来袭》中提到的两门考试是EDA和物理 [1]。',
      '羽毛球是他与同学相处的一座桥梁。',
      '作者计划在寒假学习Java [1]。',
      '资料中没有提供相关信息。',
    ]) {
      expect(findUnsupportedDefinitionSentences(answer, context), answer).toEqual([]);
    }
  });

  it('普通关联/分类描述不能作为定义证据，也不能让后置检查放行资料外定义', () => {
    const associationOnly =
      'MySQL 属于数据库领域。MySQL 指向未来的技术方向。MySQL 是指作者未来想学习的内容。';
    expect(hasDefinitionEvidence(['MySQL'], associationOnly)).toEqual({ ok: false, missing: ['MySQL'] });
    const found = findUnsupportedDefinitionSentences('MySQL 是一种关系型数据库管理系统。', associationOnly);
    expect(found).toEqual([{ sentence: 'MySQL 是一种关系型数据库管理系统', subject: 'MySQL' }]);
  });
});

describe('askKnowledge 证据闸门（真实 context 格式 + 计数）', () => {
  let chatCalls = 0;
  let embeddingCalls = 0;

  function stubFetch(reply: string | null = null) {
    chatCalls = 0;
    embeddingCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/chat/completions')) {
        chatCalls += 1;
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
    h.metaQueries = 0;
    h.bodyQueries = 0;
    invalidateCorpusCache();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    invalidateCorpusCache();
  });

  it('q11：资料只有 MySQL/Linux 名称无定义 → 前置拒答，检索照常执行，callChat/Embedding 为 0', async () => {
    h.rows = [DOC_YUAN_DAN, DOC_ZHUAN];
    stubFetch(null);

    const result = await askKnowledge('MySQL 和 Linux 分别是什么？');

    expect(result.mode).toBe('retrieval');
    expect(result.answer).toBe('资料中没有提供相关信息。');
    expect(result.notice).toBe('检索到的资料只提到相关名词，没有给出定义或解释，已直接拒答（未调用大模型）。');
    expect(result.notice).not.toContain('模型没有标注引用编号');
    expect(result.sources.length).toBeGreaterThan(0);
    expect(chatCalls).toBe(0);
    expect(embeddingCalls).toBe(0);
    expect(h.metaQueries).toBeGreaterThan(0);
    expect(h.bodyQueries).toBeGreaterThan(0);
  });

  it('q12：资料只有 EDA 名称无定义 → 前置拒答，callChat 为 0', async () => {
    h.rows = [DOC_YUAN_DAN];
    stubFetch(null);

    const result = await askKnowledge('什么是 EDA？它在芯片设计中起什么作用？');

    expect(result.mode).toBe('retrieval');
    expect(result.answer).toBe('资料中没有提供相关信息。');
    expect(result.notice).toContain('已直接拒答（未调用大模型）');
    expect(result.sources).toHaveLength(1);
    expect(chatCalls).toBe(0);
    expect(embeddingCalls).toBe(0);
  });

  it('资料明确包含定义时允许正常回答', async () => {
    h.rows = [DOC_MYSQL_DEF];
    stubFetch('MySQL 是一种关系型数据库管理系统 [1]。');

    const result = await askKnowledge('MySQL 是什么？');

    expect(chatCalls).toBe(1);
    expect(result.mode).toBe('llm');
    expect(result.answer).toBe('MySQL 是一种关系型数据库管理系统 [1]。');
    expect(result.sources).toHaveLength(1);
    expect(result.notice).toBe('回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。');
  });

  it('模型先输出资料外定义、再补充资料不足时，整段替换为拒答', async () => {
    h.rows = [DOC_YUAN_DAN];
    stubFetch(
      'MySQL 是一种关系型数据库管理系统，广泛用于存储数据。Linux 是一种类Unix操作系统。资料中没有提供相关信息 [1]。',
    );

    const result = await askKnowledge('作者这学期还想学哪两个技术栈？');

    expect(chatCalls).toBe(1);
    expect(result.mode).toBe('retrieval');
    expect(result.answer).toBe('资料中没有提供相关信息。');
    expect(result.answer).not.toContain('关系型数据库');
    expect(result.answer).not.toContain('类Unix操作系统');
    expect(result.notice).toBe('模型回答包含资料中没有提供的定义或解释，已替换为资料不足说明。');
    expect(result.sources).toHaveLength(1);
  });

  it('正常知识库问答不被误拦截', async () => {
    h.rows = [DOC_YUAN_DAN, DOC_ZHUAN];
    stubFetch('作者决定寒假学Java [1]。');

    const result = await askKnowledge('作者决定寒假学什么？');

    expect(chatCalls).toBe(1);
    expect(result.mode).toBe('llm');
    expect(result.answer).toBe('作者决定寒假学Java [1]。');
    expect(result.notice).not.toContain('资料中没有提供');
  });

  it('资料有定义时，合法定义回答不被后置检查误删', async () => {
    h.rows = [DOC_MYSQL_DEF];
    stubFetch('MySQL 是一种关系型数据库管理系统 [1]。');

    const result = await askKnowledge('根据资料，MySQL 是什么类型的系统？');

    expect(chatCalls).toBe(1);
    expect(result.mode).toBe('llm');
    expect(result.answer).toBe('MySQL 是一种关系型数据库管理系统 [1]。');
  });

  it('未被本次检索选中的文章不能补充定义证据', async () => {
    h.rows = [
      {
        id: '44444444-4444-4444-4444-444444444444',
        title: 'MySQL 和 Linux 学习计划',
        summary: '本学期技术栈安排',
        author_name: '甲',
        published_at: null,
        content: '这学期还有两个要学的，就是MySQL和Linux这两个技术栈。',
      },
      {
        id: '55555555-5555-5555-5555-555555555555',
        title: '读书摘抄',
        summary: '编程随笔',
        author_name: '乙',
        published_at: null,
        content: 'MySQL 是一种关系型数据库管理系统。',
      },
    ];
    stubFetch(null);

    const result = await askKnowledge('MySQL 和 Linux 分别是什么？', { topK: 1 });

    expect(result.mode).toBe('retrieval');
    expect(result.answer).toBe('资料中没有提供相关信息。');
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].title).toBe('MySQL 和 Linux 学习计划');
    expect(chatCalls).toBe(0);
  });

  it('q13 型拒答句清理引用后 notice 不误报“模型没有标注引用编号”', async () => {
    h.rows = [DOC_ZHUAN];
    stubFetch('资料中没有提供作者复读的具体原因 [1]。');

    const result = await askKnowledge('作者复读的具体原因是什么？');

    expect(chatCalls).toBe(1);
    expect(result.mode).toBe('llm');
    expect(result.answer).toBe('资料中没有提供作者复读的具体原因。');
    expect(result.notice).toContain('已清理 1 处无效引用编号。');
    expect(result.notice).toContain('资料中没有提供该问题所需的信息，模型已拒答。');
    expect(result.notice).not.toContain('模型没有标注引用编号');
  });

  it('只有“属于/指向/是指作者…”等关联描述时，前置闸门仍拒答', async () => {
    h.rows = [
      {
        id: '66666666-6666-6666-6666-666666666666',
        title: '技术随笔',
        summary: '学习方向',
        author_name: '甲',
        published_at: null,
        content: 'MySQL 属于数据库领域。MySQL 指向未来的技术方向。MySQL 是指作者未来想学习的内容。',
      },
    ];
    stubFetch(null);

    const result = await askKnowledge('MySQL 是什么？');

    expect(result.mode).toBe('retrieval');
    expect(result.answer).toBe('资料中没有提供相关信息。');
    expect(result.notice).toContain('已直接拒答（未调用大模型）');
    expect(chatCalls).toBe(0);
  });

  it('资料只有关联描述时，模型输出资料外定义仍被后置检查整段替换', async () => {
    h.rows = [
      {
        id: '77777777-7777-7777-7777-777777777777',
        title: 'MySQL 学习计划',
        summary: '技术栈安排',
        author_name: '甲',
        published_at: null,
        content: 'MySQL 属于数据库领域。这学期还想学 MySQL 和 Linux。',
      },
    ];
    stubFetch('MySQL 是一种关系型数据库管理系统。资料中没有提供相关信息 [1]。');

    const result = await askKnowledge('作者这学期还想学哪些技术栈？');

    expect(chatCalls).toBe(1);
    expect(result.mode).toBe('retrieval');
    expect(result.answer).toBe('资料中没有提供相关信息。');
    expect(result.answer).not.toContain('关系型数据库');
    expect(result.notice).toBe('模型回答包含资料中没有提供的定义或解释，已替换为资料不足说明。');
  });

  it('外部实时拒答（天气）notice 使用能力不足文案，不误报“模型没有标注引用编号”', async () => {
    h.rows = [
      {
        id: '88888888-8888-8888-8888-888888888888',
        title: '期末日记',
        summary: '今天天气不错',
        author_name: '甲',
        published_at: null,
        content: '今天天气不错，适合复习。',
      },
    ];
    stubFetch('抱歉，我无法提供实时天气信息。');

    const result = await askKnowledge('今天北京天气怎么样？');

    expect(chatCalls).toBe(1);
    expect(result.mode).toBe('llm');
    expect(result.answer).toBe('抱歉，我无法提供实时天气信息。');
    expect(result.notice).toBe(
      '回答基于检索到的 1 篇资料，由 glm-4-flash 生成，请以原文为准。该问题需要外部实时信息，模型无法提供，已拒答。',
    );
    expect(result.notice).not.toContain('模型没有标注引用编号');
  });
});

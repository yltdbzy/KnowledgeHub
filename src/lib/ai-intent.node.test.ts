import { afterEach, describe, expect, it, vi } from 'vitest';
import { CREATIVE_REQUEST_NOTICE, detectAskIntent } from './ai-intent';

vi.mock('@/db/supabase', () => ({
  supabase: {
    from() {
      throw new Error('拦截分支不应访问 Supabase');
    },
  },
}));

describe('detectAskIntent', () => {
  it('q23 创作请求被拦截', () => {
    const intent = detectAskIntent('帮我写一首关于春天的诗。');
    expect(intent.kind).toBe('creative');
    expect(intent.blocked).toBe(true);
    expect(intent.notice).toBe(CREATIVE_REQUEST_NOTICE);
  });

  it('创作请求变体被拦截', () => {
    for (const question of [
      '请给我写一首关于秋天的诗',
      '帮我写一篇科幻小说',
      '作一首七言绝句',
      '写一篇关于期末的作文',
    ]) {
      expect(detectAskIntent(question), question).toMatchObject({ kind: 'creative', blocked: true });
    }
  });

  it('带文章语境的写诗问题正常放行', () => {
    for (const question of [
      '《自传：成长与梦想》里作者提到过写诗吗？',
      '作者在文章里怎么写诗？',
      '笔记里关于写诗的要点有哪些？',
    ]) {
      expect(detectAskIntent(question), question).toMatchObject({ kind: 'knowledge', blocked: false });
    }
  });

  it('普通知识库问题正常放行', () => {
    for (const question of [
      '作者复读之后考上了哪所学校？',
      '作者这学期还想学哪两个技术栈？',
      '作者复读的具体原因是什么？',
      '《元旦临近，期末压力来袭》里，作者还有哪两门考试？',
    ]) {
      expect(detectAskIntent(question), question).toMatchObject({ kind: 'knowledge', blocked: false });
    }
  });

  it('写作方法类问题不当作创作请求', () => {
    const intent = detectAskIntent('写诗有哪些技巧？');
    expect(intent.kind).not.toBe('creative');
    expect(intent.blocked).toBe(false);
  });

  it('外部实时信息只分类、本轮不拦截', () => {
    expect(detectAskIntent('今天北京天气怎么样？')).toMatchObject({ kind: 'external_realtime', blocked: false });
  });

  it('教材推荐不在本轮拦截范围', () => {
    const intent = detectAskIntent('推荐一本适合大一的算法教材。');
    expect(intent.kind).toBe('other');
    expect(intent.blocked).toBe(false);
  });

  it('空白输入不拦截', () => {
    expect(detectAskIntent('   ')).toMatchObject({ blocked: false });
  });
});

describe('askKnowledge 创作拦截分支（零网络）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('拦截 q23 时不触发任何 fetch，并返回创作拦截提示', async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error('拦截分支不应发起 fetch')));
    vi.stubGlobal('fetch', fetchMock);

    // 先确认会被拦截，再动态加载 ai.ts（确保模块初始化不产生请求干扰计数）
    expect(detectAskIntent('帮我写一首关于春天的诗。')).toMatchObject({ kind: 'creative', blocked: true });
    const { askKnowledge } = await import('@/services/ai');
    expect(fetchMock.mock.calls.length).toBe(0);
    fetchMock.mockClear();

    const result = await askKnowledge('帮我写一首关于春天的诗。');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      mode: 'retrieval',
      answer: '',
      sources: [],
      notice: CREATIVE_REQUEST_NOTICE,
    });
  });
});

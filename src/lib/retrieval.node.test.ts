import { describe, expect, it } from 'vitest';
import {
  cosine,
  extractSnippet,
  extractiveSummary,
  pickKeywords,
  rankDocuments,
  stripMarkdown,
  tokenize,
  type KnowledgeDoc,
} from './retrieval';

function doc(partial: Partial<KnowledgeDoc> & { id: string }): KnowledgeDoc {
  return {
    title: '',
    summary: '',
    content: '',
    author_name: '测试',
    published_at: null,
    ...partial,
  };
}

describe('tokenize', () => {
  it('把中文切成二元组并保留英文词', () => {
    const tokens = tokenize('标签体系与 Markdown 笔记');
    expect(tokens).toContain('标签');
    expect(tokens).toContain('签体');
    expect(tokens).toContain('markdown');
  });

  it('过滤停用词', () => {
    expect(tokenize('这是一个关于标签的问题')).not.toContain('这个');
  });
});

describe('rankDocuments', () => {
  const docs = [
    doc({
      id: 'a',
      title: '标签体系怎么建',
      summary: '用少量稳定的标签串起分散的笔记。',
      content: '标签体系要克制，标签数量不要膨胀。',
    }),
    doc({
      id: 'b',
      title: '阅读方法：主题阅读',
      summary: '围绕一个问题读多本书。',
      content: '主题阅读适合快速进入一个新领域。',
    }),
    doc({
      id: 'c',
      title: '每周回顾模板',
      summary: '回顾本周输入与输出。',
      content: '每周回顾记录进展、阻塞与下一步。',
    }),
  ];

  it('按相关度排序并返回最高分文档', () => {
    const ranked = rankDocuments('标签体系', docs, 3);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].doc.id).toBe('a');
  });

  it('没有匹配词时返回空数组', () => {
    expect(rankDocuments('量子纠缠', docs)).toEqual([]);
  });

  it('遵守 limit 上限', () => {
    expect(rankDocuments('笔记', docs, 1).length).toBeLessThanOrEqual(1);
  });
});

describe('extractSnippet', () => {
  it('截取命中词附近的片段', () => {
    const content = '开头无关内容。'.repeat(20) + '标签体系需要克制。' + '结尾无关内容。'.repeat(20);
    const snippet = extractSnippet(content, '标签体系', 60);
    expect(snippet).toContain('标签');
    expect(snippet.length).toBeLessThanOrEqual(62);
  });

  it('短正文原样返回', () => {
    expect(extractSnippet('很短的一段话。', '标签')).toBe('很短的一段话。');
  });
});

describe('extractiveSummary', () => {
  it('把长文压缩到长度上限内', () => {
    const content = '标签体系要克制。'.repeat(30);
    const summary = extractiveSummary(content, 60);
    expect(summary.length).toBeGreaterThan(0);
    expect(summary.length).toBeLessThanOrEqual(70);
  });

  it('去掉 Markdown 标记', () => {
    const plain = stripMarkdown('# 标题\n\n**加粗**与代码');
    expect(plain).toContain('标题');
    expect(plain).not.toContain('# ');
    expect(plain).not.toContain('**');
  });
});

describe('pickKeywords', () => {
  it('优先返回重复出现的关键词', () => {
    const keywords = pickKeywords('标签 标签 标签 笔记 笔记 检索', 3);
    expect(keywords[0]).toBe('标签');
  });
});

describe('cosine', () => {
  it('相同向量相似度为 1，正交向量为 0', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });
});

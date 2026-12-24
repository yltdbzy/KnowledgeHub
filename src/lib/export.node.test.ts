import { describe, expect, it } from 'vitest';
import { articleToMarkdown, buildFrontMatter, bundleToJson, safeFileName } from './export';

const article = {
  title: '标签体系: 从分类到索引',
  summary: '一句话摘要',
  content: '正文内容段落。',
  status: 'published',
  created_at: '2026-12-01T00:00:00.000Z',
  published_at: '2026-12-02T00:00:00.000Z',
  tag_names: ['标签', '方法'],
  category_name: '方法',
};

describe('buildFrontMatter', () => {
  it('包含标题、标签、分类与日期，并给含冒号的标题加引号', () => {
    const front = buildFrontMatter(article);
    expect(front.startsWith('---')).toBe(true);
    expect(front).toContain('title: "标签体系: 从分类到索引"');
    expect(front).toContain('tags: [标签, 方法]');
    expect(front).toContain('date: 2026-12-02T00:00:00.000Z');
  });
});

describe('articleToMarkdown', () => {
  it('输出可直接再次导入的 Markdown', () => {
    const markdown = articleToMarkdown(article);
    expect(markdown).toContain('# 标签体系: 从分类到索引');
    expect(markdown).toContain('正文内容段落。');
    expect(markdown.trim().startsWith('---')).toBe(true);
  });
});

describe('safeFileName', () => {
  it('去掉路径分隔符与非法字符', () => {
    expect(safeFileName('a/b:c*d?e')).toBe('a-b-c-d-e');
    expect(safeFileName('   ')).toBe('knowledgehub');
  });
});

describe('bundleToJson', () => {
  it('导出结构包含版本与文章列表', () => {
    const parsed = JSON.parse(bundleToJson([article]));
    expect(parsed.app).toBe('KnowledgeHub');
    expect(parsed.version).toBe(1);
    expect(parsed.articles).toHaveLength(1);
    expect(typeof parsed.exportedAt).toBe('string');
  });
});

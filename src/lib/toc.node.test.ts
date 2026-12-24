import { describe, expect, it } from 'vitest';
import { extractHeadings, headingId, stripInlineMarkup } from './toc';
import { renderMarkdown } from './markdown';

const fence = String.fromCharCode(96).repeat(3);

describe('stripInlineMarkup', () => {
  it('去掉行内标记与链接语法', () => {
    expect(stripInlineMarkup('**加粗**与[链接](https://a.com)')).toBe('加粗与链接');
    expect(stripInlineMarkup('[[目标笔记|别名]]')).toBe('别名');
  });
});

describe('headingId', () => {
  it('中文保留汉字，重复标题追加序号', () => {
    const used = new Map<string, number>();
    const first = headingId('标签体系', 0, used);
    const second = headingId('标签体系', 1, used);
    expect(first).toBe('h-标签体系');
    expect(second).toBe('h-标签体系-2');
  });

  it('空标题回退到序号', () => {
    const used = new Map<string, number>();
    expect(headingId('***', 2, used)).toBe('h-3');
  });
});

describe('extractHeadings', () => {
  it('按顺序提取 1~3 级标题并跳过代码块', () => {
    const markdown = [
      '# 一级标题',
      '',
      '正文',
      '',
      '## 二级标题',
      '',
      fence,
      '## 代码里的井号',
      fence,
      '',
      '### 三级标题',
      '#### 四级不收录',
    ].join('\n');

    const headings = extractHeadings(markdown);
    expect(headings.map((item) => item.level)).toEqual([1, 2, 3]);
    expect(headings.map((item) => item.text)).toEqual(['一级标题', '二级标题', '三级标题']);
  });
});

describe('renderMarkdown 与目录锚点一致', () => {
  it('正文标题带 id，且与 extractHeadings 结果一致', () => {
    const markdown = ['# 概述', '', '## 细节', '', '正文'].join('\n');
    const html = renderMarkdown(markdown);
    const headings = extractHeadings(markdown);

    for (const item of headings) {
      expect(html).toContain(item.id);
    }
    expect(html).toContain('id="h-概述"');
    expect(html).toContain('id="h-细节"');
  });

  it('渲染双向链接为 /wiki 地址', () => {
    const html = renderMarkdown('参见 [[标签体系]] 与 [[标签体系|前一节]]。');
    expect(html).toContain('/wiki/%E6%A0%87%E7%AD%BE%E4%BD%93%E7%B3%BB');
    expect(html).toContain('>前一节</a>');
  });
});

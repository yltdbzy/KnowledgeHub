import { describe, expect, it } from 'vitest';
import { parseNote, splitFrontMatter, splitTags } from './importer';

describe('splitFrontMatter', () => {
  it('解析 YAML front matter 并保留正文', () => {
    const raw = ['---', 'title: 我的笔记', 'tags: [a, b]', 'category: 方法', '---', '', '正文'].join('\n');
    const { meta, body } = splitFrontMatter(raw);
    expect(meta.title).toBe('我的笔记');
    expect(meta.tags).toBe('[a, b]');
    expect(body.trim()).toBe('正文');
  });

  it('没有 front matter 时正文原样返回', () => {
    const raw = '# 标题\n\n正文';
    const { meta, body } = splitFrontMatter(raw);
    expect(meta).toEqual({});
    expect(body).toBe(raw);
  });
});

describe('splitTags', () => {
  it('支持数组、逗号、顿号三种写法并去重', () => {
    expect(splitTags('[标签, 笔记]')).toEqual(['标签', '笔记']);
    expect(splitTags('标签，笔记')).toEqual(['标签', '笔记']);
    expect(splitTags('标签、笔记、标签')).toEqual(['标签', '笔记']);
    expect(splitTags(undefined)).toEqual([]);
  });
});

describe('parseNote', () => {
  it('优先使用 front matter 的标题，并解析标签和分类', () => {
    const raw = ['---', 'title: 卡片笔记法', 'tags: [笔记, 方法]', 'category: 方法', '---', '', '正文段落。'].join('\n');
    const note = parseNote('card.md', raw);
    expect(note.title).toBe('卡片笔记法');
    expect(note.tags).toEqual(['笔记', '方法']);
    expect(note.category).toBe('方法');
    expect(note.content).toBe('正文段落。');
  });

  it('没有标题时用首个 H1 并从正文移除该行', () => {
    const raw = ['# 我的标题', '', '第一段正文。'].join('\n');
    const note = parseNote('untitled.md', raw);
    expect(note.title).toBe('我的标题');
    expect(note.content).not.toContain('# 我的标题');
    expect(note.content).toContain('第一段正文。');
  });

  it('都没有时回退到文件名，摘要取首段', () => {
    const note = parseNote('weekly_review.md', '这周复盘：三件完成的事。\n\n更多内容');
    expect(note.title).toBe('weekly review');
    expect(note.summary).toContain('这周复盘');
  });

  it('保留空正文，交由调用方拒绝导入', () => {
    const note = parseNote('empty.md', '   ');
    expect(note.content).toBe('');
  });
});

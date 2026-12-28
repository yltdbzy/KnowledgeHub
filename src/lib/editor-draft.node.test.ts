import { describe, expect, it } from 'vitest';
import {
  DRAFT_MAX_BYTES,
  clearDraft,
  draftKey,
  hasDraftContent,
  parseDraft,
  readDraft,
  serializeSnapshot,
  writeDraft,
} from './editor-draft';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  } as Storage;
}

const base = { title: '标题', summary: '', content: '正文', categoryId: '', coverUrl: '', tagIds: ['b', 'a'] };

describe('editor-draft', () => {
  it('空白与非法内容解析为 null', () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft('')).toBeNull();
    expect(parseDraft('not json')).toBeNull();
    expect(parseDraft('[]')).toBeNull();
  });

  it('写入后可读回，并保留字段', () => {
    const storage = memoryStorage();
    expect(writeDraft('abc', base, storage)).toBe(true);
    const draft = readDraft('abc', storage);
    expect(draft?.title).toBe('标题');
    expect(draft?.tagIds).toEqual(['b', 'a']);
    expect(draft?.savedAt).toBeGreaterThan(0);
    expect(hasDraftContent(draft)).toBe(true);
  });

  it('tagIds 顺序不同不算改动', () => {
    const a = serializeSnapshot({ ...base, tagIds: ['a', 'b'] });
    const b = serializeSnapshot({ ...base, tagIds: ['b', 'a'] });
    expect(a).toBe(b);
  });

  it('超过上限不写入', () => {
    const storage = memoryStorage();
    const huge = { ...base, content: 'x'.repeat(DRAFT_MAX_BYTES + 1) };
    expect(writeDraft('big', huge, storage)).toBe(false);
    expect(readDraft('big', storage)).toBeNull();
  });

  it('清理后读不到草稿', () => {
    const storage = memoryStorage();
    writeDraft(null, base, storage);
    expect(readDraft(null, storage)).not.toBeNull();
    clearDraft(null, storage);
    expect(readDraft(null, storage)).toBeNull();
  });

  it('key 区分新文章与具体文章', () => {
    expect(draftKey(null)).toBe('knowledgehub:editor-draft:new');
    expect(draftKey('id-1')).toBe('knowledgehub:editor-draft:id-1');
  });
});

/**
 * 编辑器的本地草稿：写到 localStorage，用于「意外关闭后恢复」。
 * 纯函数便于测试；storage 由调用方传入。
 */
export interface DraftInput {
  title: string;
  summary: string;
  content: string;
  categoryId: string;
  coverUrl: string;
  tagIds: string[];
}

export interface EditorDraft extends DraftInput {
  savedAt: number;
}

/** 单个草稿上限 256KB，避免把浏览器的 5MB 配额吃满 */
export const DRAFT_MAX_BYTES = 256 * 1024;

export function draftKey(articleId?: string | null): string {
  return `knowledgehub:editor-draft:${articleId || 'new'}`;
}

/** 用于判断「是否有未保存改动」：tagIds 排序后比较，避免顺序变化导致误判 */
export function serializeSnapshot(input: DraftInput): string {
  return JSON.stringify({
    title: input.title,
    summary: input.summary,
    content: input.content,
    categoryId: input.categoryId,
    coverUrl: input.coverUrl,
    tagIds: [...input.tagIds].sort(),
  });
}

export function parseDraft(raw: string | null): EditorDraft | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<EditorDraft> | null;
    // 数组也是 object，但草稿必须是普通对象
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const savedAt = Number(value.savedAt);
    return {
      title: typeof value.title === 'string' ? value.title : '',
      summary: typeof value.summary === 'string' ? value.summary : '',
      content: typeof value.content === 'string' ? value.content : '',
      categoryId: typeof value.categoryId === 'string' ? value.categoryId : '',
      coverUrl: typeof value.coverUrl === 'string' ? value.coverUrl : '',
      tagIds: Array.isArray(value.tagIds) ? value.tagIds.filter((item): item is string => typeof item === 'string') : [],
      savedAt: Number.isFinite(savedAt) ? savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function readDraft(articleId: string | null | undefined, storage: Storage): EditorDraft | null {
  try {
    return parseDraft(storage.getItem(draftKey(articleId)));
  } catch {
    return null;
  }
}

/** 返回 false 表示没写入（内容过大或浏览器拒绝），调用方不必报错 */
export function writeDraft(articleId: string | null | undefined, draft: DraftInput, storage: Storage): boolean {
  const payload: EditorDraft = { ...draft, savedAt: Date.now() };
  let text: string;
  try {
    text = JSON.stringify(payload);
  } catch {
    return false;
  }
  if (text.length > DRAFT_MAX_BYTES) return false;
  try {
    storage.setItem(draftKey(articleId), text);
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(articleId: string | null | undefined, storage: Storage): void {
  try {
    storage.removeItem(draftKey(articleId));
  } catch {
    /* 隐私模式下忽略 */
  }
}

/** 草稿是否包含任何可恢复的内容 */
export function hasDraftContent(draft: EditorDraft | null): boolean {
  if (!draft) return false;
  return Boolean(draft.title.trim() || draft.summary.trim() || draft.content.trim());
}

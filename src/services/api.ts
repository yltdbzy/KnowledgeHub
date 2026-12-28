import { supabase } from '@/db/supabase';
import type { ExportableArticle } from '@/lib/export';
import type {
  Article,
  ArticleListItem,
  AuthorSummary,
  CategoryStat,
  Comment,
  CommentNode,
  OperationLog,
  PlatformOverview,
  Profile,
  PublicProfile,
  ReportStatus,
  ReportTarget,
  ReportWithTarget,
  ArticleRevision,
  BacklinkItem,
  NotificationItem,
  TablesInsert,
  TablesUpdate,
  TagStat,
} from '@/types/types';

export const PAGE_SIZE = 8;

export interface ArticleQuery {
  page?: number;
  pageSize?: number;
  keyword?: string;
  categoryId?: string;
  tagId?: string;
  sort?: 'latest' | 'oldest' | 'hot';
  authorId?: string;
  /** 仅在按作者查询时生效：区分草稿与已发布。 */
  status?: 'draft' | 'published';
}

export interface Paged<T> {
  items: T[];
  total: number;
}

function sanitizeKeyword(keyword?: string): string {
  return (keyword ?? '').trim().replace(/[%_,()\\]/g, ' ').slice(0, 60);
}

async function hydrate(rows: Article[]): Promise<ArticleListItem[]> {
  if (!rows.length) return [];

  const categoryIds = Array.from(new Set(rows.map((row) => row.category_id).filter((v): v is string => Boolean(v))));
  const articleIds = rows.map((row) => row.id);

  const categories = categoryIds.length
    ? ((await supabase.from('categories').select('id, name').in('id', categoryIds)).data ?? [])
    : [];

  const links = (await supabase.from('article_tags').select('article_id, tag_id').in('article_id', articleIds)).data ?? [];
  const tagIds = Array.from(new Set(links.map((link) => link.tag_id)));
  const tags = tagIds.length
    ? ((await supabase.from('tags').select('id, name').in('id', tagIds)).data ?? [])
    : [];

  const categoryMap = new Map(categories.map((item) => [item.id, item.name]));
  const tagMap = new Map(tags.map((item) => [item.id, item.name]));
  const tagNamesByArticle = new Map<string, string[]>();

  for (const link of links) {
    const name = tagMap.get(link.tag_id);
    if (!name) continue;
    const list = tagNamesByArticle.get(link.article_id) ?? [];
    list.push(name);
    tagNamesByArticle.set(link.article_id, list);
  }

  return rows.map((row) => ({
    ...row,
    category_name: row.category_id ? categoryMap.get(row.category_id) ?? null : null,
    tag_names: tagNamesByArticle.get(row.id) ?? [],
  }));
}

export async function listArticles(query: ArticleQuery = {}): Promise<Paged<ArticleListItem>> {
  const page = Math.max(query.page ?? 1, 1);
  const pageSize = query.pageSize ?? PAGE_SIZE;
  const keyword = sanitizeKeyword(query.keyword);

  let tagArticleIds: string[] | null = null;
  if (query.tagId) {
    const { data, error } = await supabase
      .from('article_tags')
      .select('article_id')
      .eq('tag_id', query.tagId);
    if (error) throw error;
    tagArticleIds = (data ?? []).map((row) => row.article_id);
    if (!tagArticleIds.length) return { items: [], total: 0 };
  }

  let request = supabase.from('articles').select('*', { count: 'exact' });

  if (query.authorId) {
    request = request.eq('author_id', query.authorId).eq('is_removed', false);
    if (query.status) request = request.eq('status', query.status);
  } else {
    request = request.eq('status', 'published').eq('is_removed', false);
  }

  if (query.categoryId) request = request.eq('category_id', query.categoryId);
  if (tagArticleIds) request = request.in('id', tagArticleIds);
  if (keyword) {
    request = request.or(`title.ilike.%${keyword}%,summary.ilike.%${keyword}%,content.ilike.%${keyword}%`);
  }

  if (query.sort === 'hot') {
    request = request.order('view_count', { ascending: false }).order('published_at', { ascending: false });
  } else if (query.sort === 'oldest') {
    request = request.order('published_at', { ascending: true, nullsFirst: false });
  } else {
    request = request.order('published_at', { ascending: false, nullsFirst: false });
  }

  const from = (page - 1) * pageSize;
  const { data, count, error } = await request.range(from, from + pageSize - 1);
  if (error) throw error;

  const rows = Array.isArray(data) ? data : [];
  return { items: await hydrate(rows), total: count ?? rows.length };
}

export async function getArticle(id: string): Promise<ArticleListItem | null> {
  const { data, error } = await supabase.from('articles').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [hydrated] = await hydrate([data]);
  return hydrated ?? null;
}

export async function getArticleTagIds(articleId: string): Promise<string[]> {
  const { data, error } = await supabase.from('article_tags').select('tag_id').eq('article_id', articleId);
  if (error) throw error;
  return (data ?? []).map((row) => row.tag_id);
}

export interface ArticleInput {
  id?: string;
  title: string;
  summary: string;
  content: string;
  status: 'draft' | 'published';
  category_id: string | null;
  /** 封面地址：留空表示不设置封面（迁移未执行时也不会写入该列） */
  cover_url?: string | null;
}

import { generateArticleReview, invalidateCorpusCache } from './ai';

export async function createArticle(input: ArticleInput): Promise<string> {
  invalidateCorpusCache();
  const id = input.id ?? crypto.randomUUID();
  const payload: TablesInsert<'articles'> = {
    id,
    title: input.title,
    summary: input.summary,
    content: input.content,
    status: input.status,
    category_id: input.category_id,
  };
  if (input.cover_url) payload.cover_url = input.cover_url;

  const { error } = await supabase.from('articles').insert(payload);
  if (error) throw error;

  if (input.status === 'published') void requestAiReview(id, input);
  return id;
}

export async function updateArticle(id: string, input: ArticleInput): Promise<void> {
  invalidateCorpusCache();
  const payload: TablesUpdate<'articles'> = {
    title: input.title,
    summary: input.summary,
    content: input.content,
    status: input.status,
    category_id: input.category_id,
  };
  if (input.cover_url !== undefined) payload.cover_url = input.cover_url || null;

  const { error } = await supabase.from('articles').update(payload).eq('id', id);
  if (error) throw error;

  if (input.status === 'published') void requestAiReview(id, input);
}

export async function deleteArticle(id: string): Promise<void> {
  invalidateCorpusCache();
  const { error } = await supabase.from('articles').delete().eq('id', id);
  if (error) throw error;
}

/** 标签整体替换交给数据库函数在一个事务里完成，避免「先删后插失败」把标签清空 */
export async function setArticleTags(articleId: string, tagIds: string[]): Promise<void> {
  const { error } = await supabase.rpc('replace_article_tags', {
    p_article_id: articleId,
    p_tag_ids: tagIds,
  });
  if (!error) return;

  // 迁移未执行时退回原逻辑，保证旧库仍可用
  if (/function .*replace_article_tags|does not exist/i.test(error.message)) {
    const { error: deleteError } = await supabase.from('article_tags').delete().eq('article_id', articleId);
    if (deleteError) throw deleteError;
    if (!tagIds.length) return;
    const { error: insertError } = await supabase
      .from('article_tags')
      .insert(tagIds.map((tagId) => ({ article_id: articleId, tag_id: tagId })));
    if (insertError) throw insertError;
    return;
  }
  throw error;
}

export async function createTag(name: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_tag', { p_name: name });
  if (error) throw error;
  return data as string;
}

/** 游客与登录用户共用：同一访客 30 分钟内重复打开只计一次。 */
export async function trackArticleView(articleId: string): Promise<void> {
  const { error } = await supabase.rpc('track_article_view', { p_article_id: articleId });
  if (error) throw error;
}

export async function setLike(articleId: string, liked: boolean): Promise<void> {
  if (liked) {
    const { error } = await supabase.from('likes').insert({ article_id: articleId });
    if (error) throw error;
  } else {
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) throw new Error('请先登录');
    const { error } = await supabase.from('likes').delete().eq('article_id', articleId).eq('user_id', userId);
    if (error) throw error;
  }
}

export async function setFavorite(articleId: string, favorited: boolean): Promise<void> {
  if (favorited) {
    const { error } = await supabase.from('favorites').insert({ article_id: articleId });
    if (error) throw error;
  } else {
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) throw new Error('请先登录');
    const { error } = await supabase.from('favorites').delete().eq('article_id', articleId).eq('user_id', userId);
    if (error) throw error;
  }
}

export async function hasLiked(articleId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('likes')
    .select('id')
    .eq('article_id', articleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function hasFavorited(articleId: string, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('favorites')
    .select('id')
    .eq('article_id', articleId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function listComments(articleId: string): Promise<Comment[]> {
  const { data, error } = await supabase
    .from('comments')
    .select('*')
    .eq('article_id', articleId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

export const COMMENT_PAGE_SIZE = 30;

export interface CommentPage {
  items: CommentNode[];
  /** 本页返回的顶层评论条数，用作下一页的 offset（回复不算） */
  rootCount: number;
  hasMore: boolean;
}

/**
 * 顶层评论分页：先取一页顶层评论，再按父 id 批量取它们的回复。
 * 这样老文章不会因为前 200 条全是回复而看不到早期讨论。
 */
export async function listCommentPage(
  articleId: string,
  offset = 0,
  limit = COMMENT_PAGE_SIZE,
): Promise<CommentPage> {
  const { data: roots, error } = await supabase
    .from('comments')
    .select('*')
    .eq('article_id', articleId)
    .is('parent_id', null)
    .eq('is_hidden', false)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw error;

  const rootRows = (roots ?? []) as Comment[];
  const ids = rootRows.map((row) => row.id);
  let replies: Comment[] = [];
  if (ids.length) {
    const { data: childRows, error: childError } = await supabase
      .from('comments')
      .select('*')
      .in('parent_id', ids)
      .eq('is_hidden', false)
      .order('created_at', { ascending: true });
    if (childError) throw childError;
    replies = (childRows ?? []) as Comment[];
  }

  return {
    items: buildCommentTree([...rootRows, ...replies]),
    rootCount: rootRows.length,
    hasMore: rootRows.length >= limit,
  };
}

/** 把扁平评论整理成两级树：顶层按时间倒序，回复按时间正序挂在顶层下 */
export function buildCommentTree(rows: Comment[]): CommentNode[] {
  const byId = new Map<string, CommentNode>();
  const roots: CommentNode[] = [];

  for (const row of rows) {
    if (row.is_hidden) continue;
    byId.set(row.id, { ...row, children: [] });
  }

  for (const node of byId.values()) {
    if (node.parent_id && byId.has(node.parent_id)) {
      byId.get(node.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const byNewest = (a: CommentNode, b: CommentNode) => b.created_at.localeCompare(a.created_at);
  const byOldest = (a: CommentNode, b: CommentNode) => a.created_at.localeCompare(b.created_at);

  roots.sort(byNewest);
  for (const root of roots) root.children.sort(byOldest);
  return roots;
}

export async function listCommentTree(articleId: string): Promise<CommentNode[]> {
  return buildCommentTree(await listComments(articleId));
}

export async function addComment(articleId: string, content: string, parentId?: string | null): Promise<void> {
  const payload: { article_id: string; content: string; parent_id?: string } = { article_id: articleId, content };
  if (parentId) payload.parent_id = parentId;
  const { error } = await supabase.from('comments').insert(payload);
  if (error) throw error;
}

/** 这篇文章是否已经有过 AI 点评：生成前先查，避免改文章重发时白烧一次模型调用 */
export async function hasAiReview(articleId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('comments')
    .select('id')
    .eq('article_id', articleId)
    .eq('is_ai', true)
    .limit(1);
  if (error) throw error;
  return Boolean(data && data.length);
}

/** 作者或管理员删除自己文章下的 AI 点评，返回删除条数 */
export async function deleteAiComment(articleId: string): Promise<number> {
  const { data, error } = await supabase.rpc('delete_ai_comment', { p_article_id: articleId });
  if (error) throw error;
  return Number(data ?? 0);
}

/** 用户是否开启「发布后自动点评」；迁移没执行时按开启处理，不让功能整块失效 */
export async function getAiReviewEnabled(userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('profiles')
    .select('ai_review_enabled')
    .eq('id', userId)
    .maybeSingle();
  if (error) return true;
  return (data as { ai_review_enabled?: boolean } | null)?.ai_review_enabled !== false;
}

export async function setAiReviewEnabled(userId: string, enabled: boolean): Promise<void> {
  const { error } = await supabase.from('profiles').update({ ai_review_enabled: enabled }).eq('id', userId);
  if (error) throw error;
}

/** 以机器人身份给文章留一条 AI 点评（同一篇文章只会有一条） */
export async function postAiComment(articleId: string, content: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('post_ai_comment', {
    p_article_id: articleId,
    p_content: content,
  });
  if (error) throw error;
  return (data as string | null) ?? null;
}

/** 发布成功后异步点评，失败不影响主流程 */
async function requestAiReview(articleId: string, input: ArticleInput): Promise<void> {
  try {
    // 已经点评过就不再生成：幂等写入只挡重复落库，不挡重复调用模型
    if (await hasAiReview(articleId)) return;
    const { data: auth } = await supabase.auth.getUser();
    if (auth.user && !(await getAiReviewEnabled(auth.user.id))) return;

    const review = await generateArticleReview({
      title: input.title,
      summary: input.summary,
      content: input.content,
    });
    if (!review) return;
    await postAiComment(articleId, review);
  } catch (error) {
    console.warn('AI 点评写入失败：', error);
  }
}

export async function listFavorites(userId: string, page = 1): Promise<Paged<ArticleListItem>> {
  const pageSize = PAGE_SIZE;
  const from = (Math.max(page, 1) - 1) * pageSize;
  const { data, count, error } = await supabase
    .from('favorites')
    .select('article_id, created_at', { count: 'exact' })
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw error;

  const articleIds = (data ?? []).map((row) => row.article_id);
  if (!articleIds.length) return { items: [], total: count ?? 0 };

  const { data: articles, error: articleError } = await supabase.from('articles').select('*').in('id', articleIds);
  if (articleError) throw articleError;

  const hydrated = await hydrate(Array.isArray(articles) ? articles : []);
  const order = new Map(articleIds.map((id, index) => [id, index]));
  hydrated.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { items: hydrated, total: count ?? hydrated.length };
}

export interface PlatformStats {
  published: number;
  tags: number;
  drafts: number;
}

export async function getPlatformStats(userId?: string): Promise<PlatformStats> {
  const publishedPromise = supabase
    .from('articles')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'published')
    .eq('is_removed', false);
  const tagsPromise = supabase.from('tags').select('id', { count: 'exact', head: true });
  const draftsPromise = userId
    ? supabase
        .from('articles')
        .select('id', { count: 'exact', head: true })
        .eq('author_id', userId)
        .eq('status', 'draft')
        .eq('is_removed', false)
    : Promise.resolve({ count: 0, error: null });

  const [published, tags, drafts] = await Promise.all([publishedPromise, tagsPromise, draftsPromise]);

  return {
    published: published.count ?? 0,
    tags: tags.count ?? 0,
    drafts: drafts.count ?? 0,
  };
}

export async function getCategoryStats(): Promise<CategoryStat[]> {
  const { data, error } = await supabase
    .from('category_stats')
    .select('id, name, sort_order, article_count')
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return (Array.isArray(data) ? data : []).map((row) => ({
    id: row.id ?? '',
    name: row.name ?? '',
    sort_order: row.sort_order ?? 0,
    article_count: row.article_count ?? 0,
  }));
}

export async function getTagStats(limit = 18): Promise<TagStat[]> {
  const { data, error } = await supabase
    .from('tag_stats')
    .select('id, name, article_count')
    .order('article_count', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (Array.isArray(data) ? data : []).map((row) => ({
    id: row.id ?? '',
    name: row.name ?? '',
    article_count: row.article_count ?? 0,
  }));
}

export async function listAllTags(): Promise<TagStat[]> {
  const { data, error } = await supabase.from('tags').select('id, name').order('name', { ascending: true }).limit(200);
  if (error) throw error;
  return ((data ?? []) as { id: string; name: string }[]).map((tag) => ({ ...tag, article_count: 0 }));
}

export async function updateProfile(userId: string, bio: string): Promise<void> {
  const { error } = await supabase.from('profiles').update({ bio }).eq('id', userId);
  if (error) throw error;
}

export async function listUsers(keyword?: string): Promise<Profile[]> {
  let request = supabase
    .from('profiles')
    .select('id, username, role, bio, created_at, updated_at, email, phone, avatar_url, disabled, ai_review_enabled')
    .order('created_at', { ascending: true })
    .limit(200);

  const term = sanitizeKeyword(keyword);
  if (term) request = request.ilike('username', `%${term}%`);

  const { data, error } = await request;
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

export async function setUserDisabled(userId: string, disabled: boolean): Promise<void> {
  const { error } = await supabase.rpc('admin_set_user_disabled', {
    p_user_id: userId,
    p_disabled: disabled,
  });
  if (error) throw error;
}

export async function setUserRole(userId: string, role: 'user' | 'admin'): Promise<void> {
  const { error } = await supabase.rpc('admin_set_user_role', {
    p_user_id: userId,
    p_role: role,
  });
  if (error) throw error;
}

export type AdminArticleFilter = 'all' | 'published' | 'draft' | 'removed';

export interface AdminArticleQuery {
  page?: number;
  filter?: AdminArticleFilter;
  categoryId?: string;
  keyword?: string;
}

export async function adminListArticles(query: AdminArticleQuery = {}): Promise<Paged<ArticleListItem>> {
  const pageSize = PAGE_SIZE;
  const from = (Math.max(query.page ?? 1, 1) - 1) * pageSize;

  let request = supabase.from('articles').select('*', { count: 'exact' });

  if (query.filter === 'published') {
    request = request.eq('status', 'published').eq('is_removed', false);
  } else if (query.filter === 'draft') {
    request = request.eq('status', 'draft').eq('is_removed', false);
  } else if (query.filter === 'removed') {
    request = request.eq('is_removed', true);
  }

  if (query.categoryId) request = request.eq('category_id', query.categoryId);

  const term = sanitizeKeyword(query.keyword);
  if (term) request = request.or(`title.ilike.%${term}%,summary.ilike.%${term}%`);

  const { data, count, error } = await request
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  return { items: await hydrate(rows), total: count ?? rows.length };
}

export interface CommentWithArticle {
  id: string;
  article_id: string;
  article_title: string;
  author_name: string;
  content: string;
  created_at: string;
  /** 管理员是否已隐藏该评论（迁移未执行时恒为 false） */
  is_hidden: boolean;
}

interface CommentQuery {
  page?: number;
  userId?: string;
  keyword?: string;
}

type CommentJoinRow = {
  id: string;
  article_id: string;
  author_name: string | null;
  content: string;
  created_at: string;
  is_hidden?: boolean;
  articles: { title: string } | null;
};

async function fetchComments({ page = 1, userId, keyword }: CommentQuery): Promise<Paged<CommentWithArticle>> {
  const from = (Math.max(page, 1) - 1) * PAGE_SIZE;
  const term = sanitizeKeyword(keyword);

  const run = (withHidden: boolean) => {
    let request = supabase
      .from('comments')
      .select(
        withHidden
          ? 'id, article_id, author_name, content, created_at, is_hidden, articles(title)'
          : 'id, article_id, author_name, content, created_at, articles(title)',
        { count: 'exact' },
      );
    if (userId) request = request.eq('user_id', userId);
    if (term) request = request.ilike('content', `%${term}%`);
    return request.order('created_at', { ascending: false }).range(from, from + PAGE_SIZE - 1);
  };

  // 迁移未执行时 is_hidden 不存在，退回到不含该列的查询，保证后台可用
  let result = await run(true);
  if (result.error && /is_hidden/.test(result.error.message)) {
    result = await run(false);
  }
  const { data, count, error } = result;
  if (error) throw error;

  const rows = (data ?? []) as unknown as CommentJoinRow[];
  return {
    items: rows.map((row) => ({
      id: row.id,
      article_id: row.article_id,
      article_title: row.articles?.title ?? '文章已不可见',
      author_name: row.author_name ?? '佚名',
      content: row.content,
      created_at: row.created_at,
      is_hidden: Boolean(row.is_hidden),
    })),
    total: count ?? rows.length,
  };
}

export function adminListComments(query: CommentQuery = {}): Promise<Paged<CommentWithArticle>> {
  return fetchComments(query);
}

export function listMyComments(userId: string, page = 1): Promise<Paged<CommentWithArticle>> {
  return fetchComments({ userId, page });
}

export async function deleteComment(commentId: string): Promise<void> {
  const { error } = await supabase.from('comments').delete().eq('id', commentId);
  if (error) throw error;
}

export async function createCategory(name: string, sortOrder = 0): Promise<void> {
  const { error } = await supabase.from('categories').insert({ name, sort_order: sortOrder });
  if (error) throw error;
}

export async function renameCategory(categoryId: string, name: string): Promise<void> {
  const { error } = await supabase.from('categories').update({ name }).eq('id', categoryId);
  if (error) throw error;
}

export async function deleteCategory(categoryId: string): Promise<void> {
  const { error } = await supabase.from('categories').delete().eq('id', categoryId);
  if (error) throw error;
}

export async function setArticleRemoved(articleId: string, removed: boolean): Promise<void> {
  invalidateCorpusCache();
  const { error } = await supabase.rpc('admin_set_article_removed', {
    p_article_id: articleId,
    p_removed: removed,
  });
  if (error) throw error;
}

export async function usernameTaken(username: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('username_taken', { p_username: username });
  if (error) throw error;
  return Boolean(data);
}

/* -------------------------------------------------------------------------- */
/* 阶段 4：举报与内容审核                                                       */
/* -------------------------------------------------------------------------- */

export interface ReportInput {
  targetType: ReportTarget;
  targetId: string;
  reason: string;
  detail?: string;
}

export async function submitReport({ targetType, targetId, reason, detail = '' }: ReportInput): Promise<void> {
  const { error } = await supabase.rpc('submit_report', {
    p_target_type: targetType,
    p_target_id: targetId,
    p_reason: reason,
    p_detail: detail,
  });
  if (error) throw error;
}

export type ReportFilter = 'all' | ReportStatus;

/** 后台举报列表：补上被举报对象的标题与跳转地址 */
export async function adminListReports(filter: ReportFilter = 'pending', page = 1): Promise<Paged<ReportWithTarget>> {
  const from = (Math.max(page, 1) - 1) * PAGE_SIZE;

  let request = supabase.from('reports').select('*', { count: 'exact' });
  if (filter !== 'all') request = request.eq('status', filter);

  const { data, count, error } = await request
    .order('created_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  if (error) throw error;

  const rows = (data ?? []) as ReportWithTarget[];
  const articleIds = rows.filter((row) => row.target_type === 'article').map((row) => row.target_id);
  const commentIds = rows.filter((row) => row.target_type === 'comment').map((row) => row.target_id);

  const [articles, comments] = await Promise.all([
    articleIds.length
      ? supabase.from('articles').select('id, title').in('id', articleIds)
      : Promise.resolve({ data: [] as { id: string; title: string }[], error: null }),
    commentIds.length
      ? supabase.from('comments').select('id, article_id, content').in('id', commentIds)
      : Promise.resolve({ data: [] as { id: string; article_id: string; content: string }[], error: null }),
  ]);

  const articleMap = new Map(((articles.data ?? []) as { id: string; title: string }[]).map((row) => [row.id, row]));
  const commentMap = new Map(
    ((comments.data ?? []) as { id: string; article_id: string; content: string }[]).map((row) => [row.id, row]),
  );

  return {
    items: rows.map((row) => {
      if (row.target_type === 'article') {
        const target = articleMap.get(row.target_id);
        return {
          ...row,
          target_title: target?.title ?? '文章已不可见',
          target_url: target ? `/articles/${target.id}` : '',
        };
      }
      const target = commentMap.get(row.target_id);
      return {
        ...row,
        target_title: target ? `评论：${target.content.slice(0, 40)}` : '评论已删除',
        target_url: target ? `/articles/${target.article_id}` : '',
      };
    }),
    total: count ?? rows.length,
  };
}

export type ReportAction = 'dismiss' | 'hide_comment' | 'remove_article';

export async function adminHandleReport(reportId: string, action: ReportAction): Promise<void> {
  const { error } = await supabase.rpc('admin_handle_report', { p_report_id: reportId, p_action: action });
  if (error) throw error;
}

export async function setCommentHidden(commentId: string, hidden: boolean): Promise<void> {
  const { error } = await supabase.rpc('admin_set_comment_hidden', {
    p_comment_id: commentId,
    p_hidden: hidden,
  });
  if (error) throw error;
}

/* -------------------------------------------------------------------------- */
/* 阶段 4：操作日志                                                             */
/* -------------------------------------------------------------------------- */

export async function adminListLogs(page = 1): Promise<Paged<OperationLog>> {
  const from = (Math.max(page, 1) - 1) * PAGE_SIZE;
  const { data, count, error } = await supabase
    .from('operation_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  if (error) throw error;
  return { items: (data ?? []) as OperationLog[], total: count ?? 0 };
}

/* -------------------------------------------------------------------------- */
/* 阶段 5：数据统计                                                             */
/* -------------------------------------------------------------------------- */

const EMPTY_OVERVIEW: PlatformOverview = {
  users: 0,
  published: 0,
  drafts: 0,
  comments: 0,
  likes: 0,
  favorites: 0,
  views: 0,
  pending_reports: 0,
};

/** 平台总览：迁移未执行时返回全 0，页面仍可正常渲染 */
export async function getPlatformOverview(): Promise<PlatformOverview> {
  const { data, error } = await supabase.rpc('platform_overview');
  if (error || !data) {
    if (error && !/platform_overview/.test(error.message)) console.error('加载平台统计失败:', error);
    return EMPTY_OVERVIEW;
  }
  return { ...EMPTY_OVERVIEW, ...(data as unknown as Partial<PlatformOverview>) };
}

/* -------------------------------------------------------------------------- */
/* 阶段 4 / 6：公开资料与作者列表                                               */
/* -------------------------------------------------------------------------- */

export async function getPublicProfile(userId: string): Promise<PublicProfile | null> {
  const { data, error } = await supabase.rpc('public_profile', { p_user_id: userId });
  if (error) throw error;
  return (data as unknown as PublicProfile | null) ?? null;
}

/** 有已发布文章的作者，用于搜索页的作者筛选 */
export async function listPublicAuthors(limit = 100): Promise<AuthorSummary[]> {
  const { data, error } = await supabase.rpc('list_public_authors', { p_limit: limit });
  if (error) {
    if (!/list_public_authors/.test(error.message)) console.error('加载作者列表失败:', error);
    return [];
  }
  return (data ?? []) as AuthorSummary[];
}

/** 同分类 / 同标签的相关文章，用于详情页推荐 */
export async function listRelatedArticles(article: ArticleListItem, limit = 4): Promise<ArticleListItem[]> {
  const result = await listArticles({
    pageSize: limit + 1,
    categoryId: article.category_id ?? undefined,
    sort: 'hot',
  });
  return result.items.filter((item) => item.id !== article.id).slice(0, limit);
}

export async function usernameTakenCheck(username: string): Promise<boolean> {
  return usernameTaken(username);
}

/* -------------------------------------------------------------------------- */
/* 阶段 3 增强：版本历史                                                        */
/* -------------------------------------------------------------------------- */

export async function listRevisions(articleId: string): Promise<ArticleRevision[]> {
  const { data, error } = await supabase
    .from('article_revisions')
    .select('*')
    .eq('article_id', articleId)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return (data ?? []) as ArticleRevision[];
}

export async function restoreRevision(revisionId: string): Promise<void> {
  const { error } = await supabase.rpc('restore_article_revision', { p_revision_id: revisionId });
  if (error) throw error;
}

/* -------------------------------------------------------------------------- */
/* 双向链接：解析目标笔记与反向链接                                              */
/* -------------------------------------------------------------------------- */

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** 按标题找已发布文章；不存在时返回 null，由 /wiki 页引导创建 */
export async function findArticleByTitle(title: string): Promise<{ id: string; title: string } | null> {
  const { data, error } = await supabase
    .from('articles')
    .select('id, title')
    .eq('status', 'published')
    .eq('is_removed', false)
    .ilike('title', escapeLike(title.trim()))
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/** 哪些文章引用了 [[title]] */
export async function listBacklinks(title: string, excludeId?: string, limit = 8): Promise<BacklinkItem[]> {
  const pattern = `%[[${escapeLike(title.trim())}]]%`;
  let request = supabase
    .from('articles')
    .select('id, title, summary, author_name, created_at, published_at')
    .eq('status', 'published')
    .eq('is_removed', false)
    .ilike('content', pattern)
    .order('published_at', { ascending: false })
    .limit(limit);
  if (excludeId) request = request.neq('id', excludeId);

  const { data, error } = await request;
  if (error) throw error;
  return (data ?? []) as BacklinkItem[];
}

/* -------------------------------------------------------------------------- */
/* 通知中心：我的文章收到的新评论 + 对我评论的回复                                */
/* -------------------------------------------------------------------------- */

type NotificationRow = {
  id: string;
  article_id: string;
  author_name: string | null;
  content: string;
  created_at: string;
  parent_id: string | null;
  articles: { id: string; title: string } | null;
};

/** 通知来自 notifications 表（写入时由触发器投递，已读状态存库）；旧库没有该表时退回按评论实时拼接 */
export async function getMyNotifications(userId: string): Promise<NotificationItem[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('id, kind, article_id, article_title, actor_name, content_preview, created_at, read_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    if (/notifications|schema cache|does not exist/i.test(error.message)) {
      return getMyNotificationsFromComments(userId);
    }
    throw error;
  }

  type Row = {
    id: string;
    kind: 'comment' | 'reply';
    article_id: string | null;
    article_title: string;
    actor_name: string;
    content_preview: string;
    created_at: string;
    read_at: string | null;
  };

  return ((data ?? []) as Row[]).map((row) => ({
    id: row.id,
    kind: row.kind,
    article_id: row.article_id ?? '',
    article_title: row.article_title || '文章已不可见',
    author_name: row.actor_name || '读者',
    content: row.content_preview,
    created_at: row.created_at,
    read_at: row.read_at,
  }));
}

export async function markNotificationsRead(ids?: string[]): Promise<number> {
  const { data, error } = await supabase.rpc('mark_notifications_read', { p_ids: ids ?? null });
  if (error) throw error;
  return Number(data ?? 0);
}

async function getMyNotificationsFromComments(userId: string): Promise<NotificationItem[]> {
  const [onMyArticles, myComments] = await Promise.all([
    supabase
      .from('comments')
      .select('id, article_id, author_name, content, created_at, parent_id, articles!inner(id, title, author_id)')
      .eq('articles.author_id', userId)
      .neq('user_id', userId)
      .eq('is_hidden', false)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.from('comments').select('id').eq('user_id', userId).limit(200),
  ]);

  if (onMyArticles.error) throw onMyArticles.error;
  if (myComments.error) throw myComments.error;

  const myCommentIds = ((myComments.data ?? []) as { id: string }[]).map((row) => row.id);
  let replies: NotificationRow[] = [];

  if (myCommentIds.length) {
    const { data, error } = await supabase
      .from('comments')
      .select('id, article_id, author_name, content, created_at, parent_id, articles(id, title)')
      .in('parent_id', myCommentIds)
      .neq('user_id', userId)
      .eq('is_hidden', false)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw error;
    replies = (data ?? []) as unknown as NotificationRow[];
  }

  const mapRow = (row: NotificationRow, kind: 'comment' | 'reply'): NotificationItem => ({
    id: row.id,
    kind,
    article_id: row.article_id,
    article_title: row.articles?.title ?? '文章已不可见',
    author_name: row.author_name ?? '读者',
    content: row.content,
    created_at: row.created_at,
    read_at: null,
  });

  return [...((onMyArticles.data ?? []) as unknown as NotificationRow[]).map((row) => mapRow(row, 'comment')),
    ...replies.map((row) => mapRow(row, 'reply'))]
    .sort((left, right) => right.created_at.localeCompare(left.created_at))
    .slice(0, 30);
}

/* -------------------------------------------------------------------------- */
/* 标签维护：改名与合并                                                         */
/* -------------------------------------------------------------------------- */

export async function renameTag(tagId: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('标签名不能为空');
  const { error } = await supabase.from('tags').update({ name: trimmed }).eq('id', tagId);
  if (error) throw error;
}

/** 合并标签：把源标签的文章关联迁移到目标标签，然后删除源标签 */
export async function mergeTags(sourceId: string, targetId: string): Promise<number> {
  if (sourceId === targetId) return 0;

  const { data, error } = await supabase.from('article_tags').select('article_id').eq('tag_id', sourceId);
  if (error) throw error;

  const rows = (data ?? []) as { article_id: string }[];
  if (rows.length) {
    const { error: upsertError } = await supabase
      .from('article_tags')
      .upsert(
        rows.map((row) => ({ article_id: row.article_id, tag_id: targetId })),
        { onConflict: 'article_id,tag_id' },
      );
    if (upsertError) throw upsertError;
  }

  const { error: deleteLinks } = await supabase.from('article_tags').delete().eq('tag_id', sourceId);
  if (deleteLinks) throw deleteLinks;

  const { error: deleteTag } = await supabase.from('tags').delete().eq('id', sourceId);
  if (deleteTag) throw deleteTag;

  return rows.length;
}
/* -------------------------------------------------------------------------- */
/* 数据导出：收集作者自己的全部文章（含草稿）                                     */
/* -------------------------------------------------------------------------- */

export async function collectArticlesForExport(userId: string): Promise<ExportableArticle[]> {
  const { data, error } = await supabase
    .from('articles')
    .select('*')
    .eq('author_id', userId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;

  const articles = (data ?? []) as Article[];
  const ids = articles.map((article) => article.id);

  const links = ids.length
    ? ((await supabase.from('article_tags').select('article_id, tag_id').in('article_id', ids)).data ?? [])
    : [];
  const tags = (await supabase.from('tags').select('id, name')).data ?? [];
  const categories = (await supabase.from('categories').select('id, name')).data ?? [];

  const tagName = new Map((tags as { id: string; name: string }[]).map((tag) => [tag.id, tag.name]));
  const categoryName = new Map((categories as { id: string; name: string }[]).map((item) => [item.id, item.name]));
  const tagsByArticle = new Map<string, string[]>();
  for (const link of links as { article_id: string; tag_id: string }[]) {
    const name = tagName.get(link.tag_id);
    if (!name) continue;
    tagsByArticle.set(link.article_id, [...(tagsByArticle.get(link.article_id) ?? []), name]);
  }

  return articles.map((article) => ({
    title: article.title,
    summary: article.summary,
    content: article.content,
    status: article.status,
    created_at: article.created_at,
    published_at: article.published_at,
    cover_url: article.cover_url,
    category_name: article.category_id ? categoryName.get(article.category_id) ?? null : null,
    tag_names: tagsByArticle.get(article.id) ?? [],
    author_name: article.author_name,
  }));
}




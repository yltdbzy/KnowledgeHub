import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArticleRow } from '@/components/article/ArticleRow';
import { EmptyState } from '@/components/common/EmptyState';
import {
  PAGE_SIZE,
  getCategoryStats,
  getTagStats,
  listArticles,
  listPublicAuthors,
} from '@/services/api';
import type { ArticleListItem, AuthorSummary, CategoryStat, TagStat } from '@/types/types';

interface ArticleBrowserProps {
  initialCategoryId?: string;
  initialTagId?: string;
  initialAuthorId?: string;
  initialKeyword?: string;
  showKeyword?: boolean;
  showCategoryFilter?: boolean;
  showTagFilter?: boolean;
  showAuthorFilter?: boolean;
}

type SortKey = 'latest' | 'oldest' | 'hot';

const sortOptions: { value: SortKey; label: string }[] = [
  { value: 'latest', label: '最新发布' },
  { value: 'oldest', label: '最早发布' },
  { value: 'hot', label: '最多阅读' },
];

export function ArticleBrowser({
  initialCategoryId = '',
  initialTagId = '',
  initialAuthorId = '',
  initialKeyword = '',
  showKeyword = true,
  showCategoryFilter = true,
  showTagFilter = true,
  showAuthorFilter = true,
}: ArticleBrowserProps) {
  const [draftKeyword, setDraftKeyword] = useState(initialKeyword);
  const [keyword, setKeyword] = useState(initialKeyword);
  const [categoryId, setCategoryId] = useState(initialCategoryId);
  const [tagId, setTagId] = useState(initialTagId);
  const [authorId, setAuthorId] = useState(initialAuthorId);
  const [sort, setSort] = useState<SortKey>('latest');
  const [page, setPage] = useState(1);

  const [categories, setCategories] = useState<CategoryStat[]>([]);
  const [tags, setTags] = useState<TagStat[]>([]);
  const [authors, setAuthors] = useState<AuthorSummary[]>([]);
  const [items, setItems] = useState<ArticleListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tasks: Promise<unknown>[] = [];
    if (showCategoryFilter) {
      tasks.push(
        getCategoryStats().then((stats) => {
          setCategories(stats);
        }),
      );
    }
    if (showTagFilter) {
      tasks.push(
        getTagStats(30).then((stats) => {
          setTags(stats);
        }),
      );
    }
    if (showAuthorFilter) {
      tasks.push(
        listPublicAuthors(50).then((list) => {
          setAuthors(list);
        }),
      );
    }
    Promise.all(tasks).catch((err) => console.error('加载筛选项失败:', err));
  }, [showCategoryFilter, showTagFilter, showAuthorFilter]);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    listArticles({
      page,
      keyword,
      categoryId: categoryId || undefined,
      tagId: tagId || undefined,
      authorId: authorId || undefined,
      status: authorId ? 'published' : undefined,
      sort,
    })
      .then((result) => {
        setItems(result.items);
        setTotal(result.total);
      })
      .catch((err) => {
        console.error('加载文章失败:', err);
        setError('文章加载失败，请稍后重试');
      })
      .finally(() => setLoading(false));
  }, [page, keyword, categoryId, tagId, authorId, sort]);

  useEffect(() => {
    load();
  }, [load]);

  const totalPages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
  const resetFilters = () => {
    setDraftKeyword('');
    setKeyword('');
    setCategoryId('');
    setTagId('');
    setAuthorId('');
    setSort('latest');
    setPage(1);
  };

  const serialBase = total - (page - 1) * PAGE_SIZE;
  const hasFilter = Boolean(keyword || categoryId || tagId || authorId || sort !== 'latest');

  return (
    <div className="min-w-0">
      <div className="border border-border bg-card p-5 md:p-6">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setKeyword(draftKeyword);
            setPage(1);
          }}
          className="flex flex-col gap-3 md:flex-row md:items-center"
        >
          {showKeyword ? (
            <label className="flex flex-1 items-center gap-2 border border-input bg-background px-3">
              <span className="sig-index shrink-0">检索</span>
              <input
                value={draftKeyword}
                onChange={(event) => setDraftKeyword(event.target.value)}
                placeholder="输入标题、摘要或正文关键词"
                className="h-11 w-full min-w-0 border-0 bg-transparent text-base outline-none"
                aria-label="关键词"
              />
            </label>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            {showCategoryFilter ? (
              <select
                value={categoryId}
                onChange={(event) => {
                  setCategoryId(event.target.value);
                  setPage(1);
                }}
                className="h-11 min-w-0 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                aria-label="按分类筛选"
              >
                <option value="">全部分类</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            ) : null}
            {showTagFilter ? (
              <select
                value={tagId}
                onChange={(event) => {
                  setTagId(event.target.value);
                  setPage(1);
                }}
                className="h-11 min-w-0 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                aria-label="按标签筛选"
              >
                <option value="">全部标签</option>
                {tags.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.name}
                  </option>
                ))}
              </select>
            ) : null}
            {showAuthorFilter && authors.length ? (
              <select
                value={authorId}
                onChange={(event) => {
                  setAuthorId(event.target.value);
                  setPage(1);
                }}
                className="h-11 min-w-0 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                aria-label="按作者筛选"
              >
                <option value="">全部作者</option>
                {authors.map((author) => (
                  <option key={author.id} value={author.id}>
                    {author.username}（{author.article_count}）
                  </option>
                ))}
              </select>
            ) : null}
            <select
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as SortKey);
                setPage(1);
              }}
              className="h-11 min-w-0 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              aria-label="排序方式"
            >
              {sortOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <button type="submit" className="sig-btn sig-btn-primary">
              搜索
            </button>
          </div>
        </form>

        {hasFilter ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
            <span>当前筛选：</span>
            {keyword ? <span className="sig-chip">关键词「{keyword}」</span> : null}
            {categoryId ? (
              <span className="sig-chip">
                分类「{categories.find((item) => item.id === categoryId)?.name ?? '已选分类'}」
              </span>
            ) : null}
            {tagId ? (
              <span className="sig-chip">标签「{tags.find((item) => item.id === tagId)?.name ?? '已选标签'}」</span>
            ) : null}
            {authorId ? (
              <span className="sig-chip">
                作者「{authors.find((item) => item.id === authorId)?.username ?? '已选作者'}」
              </span>
            ) : null}
            {sort !== 'latest' ? (
              <span className="sig-chip">{sortOptions.find((item) => item.value === sort)?.label}</span>
            ) : null}
            <button type="button" onClick={resetFilters} className="text-primary underline-offset-4 hover:underline">
              清除筛选
            </button>
          </div>
        ) : null}
      </div>

      <div className="mt-6 flex items-baseline justify-between gap-4">
        <p className="sig-index">RESULTS</p>
        <p className="text-xs text-muted-foreground">共 {total} 篇</p>
      </div>

      {error ? (
        <p role="alert" className="border-t border-border py-6 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="mt-1">
        {loading ? (
          <div className="space-y-4 py-6">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="h-24 animate-pulse bg-muted" />
            ))}
          </div>
        ) : items.length ? (
          items.map((article, index) => (
            <ArticleRow key={article.id} article={article} serial={serialBase - index} keyword={keyword} />
          ))
        ) : (
          <EmptyState
            index="NO MATCH"
            title="没有找到匹配的文章"
            description="换一个关键词，或者清除筛选条件再试一次；也可以回首页看看最新发布的内容。"
          >
            <button type="button" onClick={resetFilters} className="sig-btn sig-btn-ghost">
              清除筛选
            </button>
            <Link to="/" className="sig-btn sig-btn-primary">
              回到首页
            </Link>
          </EmptyState>
        )}
      </div>

      {totalPages > 1 ? (
        <div className="mt-8 flex items-center justify-between gap-4 border-t border-border pt-5">
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(current - 1, 1))}
            disabled={page <= 1}
            className="sig-btn sig-btn-ghost disabled:opacity-40"
          >
            上一页
          </button>
          <div className="flex items-center gap-1">
            {Array.from({ length: totalPages }, (_, index) => index + 1)
              .filter((item) => Math.abs(item - page) <= 2 || item === 1 || item === totalPages)
              .map((item, index, list) => (
                <span key={item} className="flex items-center gap-1">
                  {index > 0 && item - list[index - 1] > 1 ? <span className="sig-index px-1">…</span> : null}
                  <button
                    type="button"
                    onClick={() => setPage(item)}
                    aria-current={item === page ? 'page' : undefined}
                    className={`h-9 min-w-9 rounded-sm border px-2 text-xs tabular-nums transition-colors ${
                      item === page
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {item}
                  </button>
                </span>
              ))}
          </div>
          <button
            type="button"
            onClick={() => setPage((current) => Math.min(current + 1, totalPages))}
            disabled={page >= totalPages}
            className="sig-btn sig-btn-ghost disabled:opacity-40"
          >
            下一页
          </button>
        </div>
      ) : null}
    </div>
  );
}

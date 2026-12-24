import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArticleRow } from '@/components/article/ArticleRow';
import PageMeta from '@/components/common/PageMeta';
import { EmptyState } from '@/components/common/EmptyState';
import { formatDate, formatNumber } from '@/lib/format';
import { getPublicProfile, listArticles } from '@/services/api';
import type { ArticleListItem, PublicProfile } from '@/types/types';

const PAGE_LIMIT = 10;

export default function AuthorPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [items, setItems] = useState<ArticleListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    Promise.all([
      getPublicProfile(id),
      listArticles({ page, pageSize: PAGE_LIMIT, authorId: id, status: 'published', sort: 'latest' }),
    ])
      .then(([nextProfile, result]) => {
        if (!active) return;
        setProfile(nextProfile);
        setItems(result.items);
        setTotal(result.total);
      })
      .catch((err) => {
        console.error('加载作者主页失败:', err);
        if (active) setError('作者信息加载失败，请稍后重试');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, page]);

  const totalPages = Math.max(Math.ceil(total / PAGE_LIMIT), 1);

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta title={`${profile?.username ?? '作者'} · KnowledgeHub`} description="作者公开资料与已发布文章" />
      <div className="flex flex-col gap-6 border-b border-border pb-6 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="sig-index">AUTHOR</p>
          <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">
            {profile?.username ?? (loading ? '加载中…' : '作者不存在')}
          </h1>
          <p className="mt-3 max-w-[36em] text-sm leading-7 text-muted-foreground text-pretty">
            {profile?.bio || '这位作者还没有写简介。'}
          </p>
        </div>
        <div className="flex shrink-0 gap-6 text-xs text-muted-foreground">
          <span className="sig-index">{formatNumber(total)} 篇已发布</span>
          <span className="sig-index">加入于 {formatDate(profile?.created_at)}</span>
        </div>
      </div>

      {error ? (
        <p role="alert" className="border-b border-border py-6 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <section className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="sig-serif text-xl">公开文章</h2>
          <Link to="/articles" className="text-xs text-primary underline-offset-4 hover:underline">
            浏览全部文章
          </Link>
        </div>

        <div className="mt-2">
          {loading ? (
            <div className="space-y-4 py-6">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-20 animate-pulse bg-muted" />
              ))}
            </div>
          ) : items.length ? (
            items.map((article, index) => (
              <ArticleRow key={article.id} article={article} serial={total - ((page - 1) * PAGE_LIMIT + index)} />
            ))
          ) : (
            <EmptyState
              index="NO ARTICLE"
              title="还没有公开文章"
              description={profile ? '这位作者暂时没有发布内容，可以先去看看其他作者。' : '作者不存在或账号已停用。'}
            >
              <Link to="/articles" className="sig-btn sig-btn-primary">
                去文章列表
              </Link>
            </EmptyState>
          )}
        </div>

        {totalPages > 1 ? (
          <div className="mt-6 flex items-center justify-between border-t border-border pt-5">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(current - 1, 1))}
              disabled={page <= 1}
              className="sig-btn sig-btn-ghost disabled:opacity-40"
            >
              上一页
            </button>
            <span className="sig-index">
              {page} / {totalPages}
            </span>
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
      </section>
    </div>
  );
}

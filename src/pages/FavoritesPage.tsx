import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArticleRow } from '@/components/article/ArticleRow';
import { useAuth } from '@/contexts/AuthContext';
import { PAGE_SIZE, listFavorites, setFavorite } from '@/services/api';
import type { ArticleListItem } from '@/types/types';

export default function FavoritesPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<ArticleListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    if (!user) return;
    setLoading(true);
    listFavorites(user.id, page)
      .then((result) => {
        setItems(result.items);
        setTotal(result.total);
      })
      .catch((error) => {
        console.error('加载收藏失败:', error);
        toast.error('收藏加载失败');
      })
      .finally(() => setLoading(false));
  }, [user, page]);

  useEffect(() => {
    load();
  }, [load]);

  const remove = async (articleId: string) => {
    try {
      await setFavorite(articleId, false);
      toast.success('已取消收藏');
      load();
    } catch (error) {
      console.error(error);
      toast.error('操作失败');
    }
  };

  const totalPages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div className="min-w-0">
          <p className="sig-index">BOOKMARKS</p>
          <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">我的收藏</h1>
        </div>
        <p className="text-xs text-muted-foreground">共 {total} 篇</p>
      </div>

      <div className="mt-4">
        {loading ? (
          <div className="space-y-4 py-6">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-24 animate-pulse bg-muted" />
            ))}
          </div>
        ) : items.length ? (
          items.map((article, index) => (
            <div key={article.id}>
              <ArticleRow article={article} serial={total - index} />
              <div className="-mt-1 pb-4 pl-[3.25rem]">
                <button
                  type="button"
                  onClick={() => remove(article.id)}
                  className="text-xs text-muted-foreground underline-offset-4 hover:text-destructive hover:underline"
                >
                  取消收藏
                </button>
              </div>
            </div>
          ))
        ) : (
          <div className="py-16 text-center">
            <p className="sig-serif text-lg">收藏夹是空的</p>
            <p className="mt-2 text-sm text-muted-foreground">在文章详情页点一下「收藏」，就会出现在这里。</p>
            <Link to="/articles" className="sig-btn sig-btn-primary mt-6">
              去逛逛文章
            </Link>
          </div>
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
    </div>
  );
}

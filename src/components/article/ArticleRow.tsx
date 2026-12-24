import { Link } from 'react-router-dom';
import { HighlightText } from '@/components/common/HighlightText';
import { formatDate, formatNumber, padSerial } from '@/lib/format';
import type { ArticleListItem } from '@/types/types';

interface ArticleRowProps {
  article: ArticleListItem;
  serial?: number;
  showStatus?: boolean;
  keyword?: string;
  /** 我的文章场景：点击标题直接进入编辑。 */
  manage?: boolean;
}

export function ArticleRow({ article, serial, showStatus = false, keyword = '', manage = false }: ArticleRowProps) {
  const href = manage ? `/editor/${article.id}` : `/articles/${article.id}`;

  return (
    <article className="sig-row group border-b border-border py-6 [clip-path:inset(0_100%_0_0)] intersect:animate-ink-sweep">
      <Link
        to={href}
        className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-4 md:grid-cols-[3.25rem_minmax(0,1fr)_auto] md:gap-6"
      >
        <p className="sig-index pt-1.5">
          N°<br />
          {serial ? padSerial(serial) : '—'}
        </p>
        <div className="min-w-0">
          <div className="flex flex-wrap items-start gap-2">
            <h3 className="sig-serif text-lg leading-snug text-balance group-hover:text-primary md:text-xl">
              <HighlightText text={article.title} keyword={keyword} />
            </h3>
            {showStatus && article.status === 'draft' ? <span className="sig-chip shrink-0">草稿</span> : null}
            {article.is_removed ? <span className="sig-chip shrink-0">已下架</span> : null}
          </div>
          <div className="sig-reveal">
            <span>
              <p className="pt-2 text-sm text-muted-foreground">
                <HighlightText text={article.summary || '这篇文章还没有写摘要。'} keyword={keyword} />
              </p>
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
            <span>{article.author_name || '佚名'}</span>
            <span className="sig-leader hidden w-10 md:block" />
            <span>{article.category_name ?? '未分类'}</span>
            <span>{formatDate(article.published_at ?? article.created_at)}</span>
          </div>
        </div>
        <div className="col-span-2 flex items-center gap-5 text-xs text-muted-foreground md:col-span-1 md:pt-1.5">
          <span className="sig-index">{formatNumber(article.view_count)} 阅读</span>
          <span className="sig-index">{formatNumber(article.like_count)} 赞</span>
        </div>
      </Link>
    </article>
  );
}

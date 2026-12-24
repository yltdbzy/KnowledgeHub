import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import PageMeta from '@/components/common/PageMeta';
import { formatDate } from '@/lib/format';
import { findArticleByTitle, listBacklinks } from '@/services/api';
import type { BacklinkItem } from '@/types/types';

type State = 'loading' | 'missing' | 'error';

/** 双向链接解析页：[[标题]] 点击后先找同名笔记，找到就跳转，找不到就给出创建入口 */
export default function WikiPage() {
  const { title = '' } = useParams<{ title: string }>();
  const navigate = useNavigate();
  const [state, setState] = useState<State>('loading');
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);

  useEffect(() => {
    let active = true;
    setState('loading');

    Promise.all([findArticleByTitle(title), listBacklinks(title).catch(() => [] as BacklinkItem[])])
      .then(([article, links]) => {
        if (!active) return;
        setBacklinks(links);
        if (article) {
          navigate(`/articles/${article.id}`, { replace: true });
          return;
        }
        setState('missing');
      })
      .catch((error) => {
        console.error('解析双向链接失败:', error);
        if (active) setState('error');
      });

    return () => {
      active = false;
    };
  }, [title, navigate]);

  return (
    <div className="px-6 py-12 md:px-14 md:py-16">
      <PageMeta title={`${title || '双向链接'} · KnowledgeHub`} description="双向链接解析与反向链接" />

      <p className="sig-index">WIKI LINK</p>
      <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.8vw,2.2rem)] leading-tight">[[{title}]]</h1>

      {state === 'loading' ? (
        <p className="mt-6 text-sm text-muted-foreground">正在查找同名笔记…</p>
      ) : null}

      {state === 'error' ? (
        <p role="alert" className="mt-6 border border-border bg-card px-4 py-3 text-sm text-destructive">
          解析失败，可能是网络问题或数据库迁移未执行。稍后重试即可。
        </p>
      ) : null}

      {state === 'missing' ? (
        <div className="mt-6 max-w-2xl border border-border bg-card p-6">
          <p className="text-sm leading-7 text-muted-foreground text-pretty">
            知识库里还没有标题为「{title}」的笔记。双向链接允许先写下链接、之后再补内容——
            现在创建一篇，标题会预先填好。
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to={`/editor/new?title=${encodeURIComponent(title)}`} className="sig-btn sig-btn-primary">
              创建这篇笔记
            </Link>
            <Link to={`/search?keyword=${encodeURIComponent(title)}`} className="sig-btn sig-btn-ghost">
              搜索相关文章
            </Link>
            <Link to="/topics" className="sig-btn sig-btn-ghost">
              浏览分类
            </Link>
          </div>
        </div>
      ) : null}

      {backlinks.length ? (
        <section className="mt-10 max-w-2xl">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="sig-serif text-xl">引用了该标题的文章</h2>
            <p className="text-xs text-muted-foreground">{backlinks.length} 篇</p>
          </div>
          <ul className="mt-4 divide-y divide-border border-y border-border">
            {backlinks.map((item) => (
              <li key={item.id}>
                <Link to={`/articles/${item.id}`} className="group flex items-baseline justify-between gap-4 py-3">
                  <span className="sig-serif min-w-0 flex-1 truncate text-base group-hover:text-primary">
                    {item.title}
                  </span>
                  <span className="sig-index shrink-0">{formatDate(item.published_at ?? item.created_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

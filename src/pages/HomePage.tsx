import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArticleRow } from '@/components/article/ArticleRow';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate, formatNumber } from '@/lib/format';
import { getCategoryStats, getPlatformOverview, getPlatformStats, getTagStats, listArticles } from '@/services/api';
import type { PlatformStats } from '@/services/api';
import type { ArticleListItem, CategoryStat, PlatformOverview, TagStat } from '@/types/types';

const EMPTY_STATS: PlatformStats = { published: 0, tags: 0, drafts: 0 };

export default function HomePage() {
  const { user, profile } = useAuth();
  const [stats, setStats] = useState<PlatformStats>(EMPTY_STATS);
  const [latest, setLatest] = useState<ArticleListItem[]>([]);
  const [latestTotal, setLatestTotal] = useState(0);
  const [popular, setPopular] = useState<ArticleListItem[]>([]);
  const [categories, setCategories] = useState<CategoryStat[]>([]);
  const [tags, setTags] = useState<TagStat[]>([]);
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.all([
      getPlatformStats(user?.id),
      listArticles({ pageSize: 6, sort: 'latest' }),
      listArticles({ pageSize: 5, sort: 'hot' }),
      getCategoryStats(),
      getTagStats(12),
      getPlatformOverview(),
    ])
      .then(([nextStats, latestResult, popularResult, categoryStats, tagStats, platformOverview]) => {
        if (!active) return;
        setStats(nextStats);
        setLatest(latestResult.items);
        setLatestTotal(latestResult.total);
        setPopular(popularResult.items);
        setCategories(categoryStats);
        setTags(tagStats);
        setOverview(platformOverview);
      })
      .catch((error) => {
        console.error('加载首页数据失败:', error);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user?.id]);

  const serialBase = useMemo(() => Math.max(latestTotal, 0), [latestTotal]);
  const hotKeywords = useMemo(() => tags.filter((tag) => tag.article_count > 0).slice(0, 4), [tags]);
  const writePath = user ? '/editor/new' : '/login';

  return (
    <>
      <section id="hero" className="overflow-hidden border-b border-border px-6 pb-14 pt-12 md:px-14 md:pb-24 md:pt-20">
        <div className="grid items-center gap-10 md:grid-cols-[1.05fr_0.95fr] md:gap-16">
          <div className="min-w-0">
            <p className="flex items-center gap-3 text-xs tracking-[0.18em] text-muted-foreground opacity-0 animate-rise-in [animation-delay:40ms]">
              <span className="inline-block h-px w-8 bg-accent" />
              ARCHIVE · 已归档 {formatNumber(stats.published)} 篇
            </p>
            <h1 className="sig-serif mt-6 text-balance text-[clamp(2.1rem,4.2vw,4.1rem)] font-normal leading-[1.2] opacity-0 animate-rise-in [animation-delay:120ms]">
              把读过的一切
              <br />
              整理成<span className="font-semibold text-primary">可检索的知识</span>
            </h1>
            <p className="mt-6 max-w-[36em] text-[17px] leading-8 text-muted-foreground text-pretty opacity-0 animate-rise-in [animation-delay:200ms]">
              用 Markdown 写正文，按分类与标签归档，草稿留在书桌上，发布后成为可被搜索的条目——读过的、想过的、写下的，都在同一处索引里。
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3 opacity-0 animate-rise-in [animation-delay:280ms]">
              <Link to={writePath} className="sig-btn sig-btn-primary">
                写第一篇笔记
                <svg
                  viewBox="0 0 20 20"
                  className="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  aria-hidden="true"
                >
                  <path d="M5 10h10M11 6l4 4-4 4" />
                </svg>
              </Link>
              <Link to="/articles" className="sig-btn sig-btn-ghost">
                浏览全部文章
              </Link>
              <Link to="/ai" className="sig-btn sig-btn-ghost">
                向知识库提问
              </Link>
            </div>
            <dl className="mt-12 grid max-w-lg grid-cols-2 gap-6 border-t border-border pt-6 opacity-0 animate-rise-in [animation-delay:360ms] sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">已发布</dt>
                <dd className="sig-serif mt-1 text-2xl tabular-nums leading-none">{formatNumber(stats.published)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">标签</dt>
                <dd className="sig-serif mt-1 text-2xl tabular-nums leading-none">{formatNumber(stats.tags)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">草稿</dt>
                <dd className="sig-serif mt-1 text-2xl tabular-nums leading-none">{formatNumber(stats.drafts)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">累计阅读</dt>
                <dd className="sig-serif mt-1 text-2xl tabular-nums leading-none">
                  {formatNumber(overview?.views ?? 0)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="relative min-w-0">
            <span className="sig-vertical absolute -left-7 top-2 hidden text-xs tracking-[0.35em] text-muted-foreground md:block">
              阅读 · 写作 · 沉淀
            </span>
            <figure className="sig-plate relative aspect-[4/3] opacity-0 animate-rise-in [animation-delay:160ms] md:aspect-[16/11]">
              <img
                src="/images/design/hero-study-desk.jpg"
                alt="夜间书房：木桌上摊开的手写笔记、钢笔与黄铜台灯下的暖光"
              />
            </figure>
            <figcaption className="mt-3 flex items-center justify-between gap-4 text-xs text-muted-foreground">
              <span className="truncate">书桌 · 夜读第三辑</span>
              <span className="sig-index">FIG. 01</span>
            </figcaption>
          </div>
        </div>
      </section>

      <section id="latest" className="px-6 py-14 md:px-14 md:py-24">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
          <div className="min-w-0">
            <p className="sig-index">LATEST NOTES</p>
            <h2 className="sig-serif mt-2 text-[clamp(1.5rem,2.4vw,2rem)] leading-tight">最新笔记</h2>
          </div>
          <div className="flex shrink-0 items-center gap-4">
            <p className="text-xs text-muted-foreground">按发布时间倒序</p>
            <Link to="/articles" className="text-sm text-primary underline-offset-4 hover:underline">
              全部 {formatNumber(latestTotal)} 篇
            </Link>
          </div>
        </div>

        <div className="mt-2">
          {loading ? (
            <div className="space-y-4 py-6">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-20 animate-pulse bg-muted" />
              ))}
            </div>
          ) : latest.length ? (
            latest.map((article, index) => (
              <ArticleRow key={article.id} article={article} serial={serialBase - index} />
            ))
          ) : (
            <div className="border-b border-border py-14 text-center">
              <p className="sig-serif text-lg">书架还是空的</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {user ? '写下第一篇笔记，它会出现在这里。' : '登录后即可开始记录你的第一篇笔记。'}
              </p>
              <Link to={writePath} className="sig-btn sig-btn-ghost mt-6">
                {user ? '开始写作' : '去登录'}
              </Link>
            </div>
          )}
        </div>
      </section>

      <section id="popular" className="border-y border-border bg-card px-6 py-16 md:px-14 md:py-24">
        <div className="grid gap-10 md:grid-cols-[0.8fr_1.2fr] md:gap-16">
          <div className="min-w-0">
            <p className="sig-index">MOST READ</p>
            <h2 className="sig-serif mt-2 text-[clamp(1.5rem,2.4vw,2rem)] leading-tight">热门阅读</h2>
            <p className="mt-4 max-w-[24em] text-sm leading-7 text-muted-foreground">
              按浏览量排序，热度只统计已发布文章的完整阅读，草稿不计入。
            </p>
            <div className="mt-8">
              <p className="text-xs tracking-[0.18em] text-muted-foreground">高频标签</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {hotKeywords.length ? (
                  hotKeywords.map((tag) => (
                    <Link key={tag.id} to={`/tags/${tag.id}`} className="sig-chip">
                      {tag.name}
                      <span className="tabular-nums">{tag.article_count}</span>
                    </Link>
                  ))
                ) : (
                  <p className="text-xs text-muted-foreground">还没有被打上标签的文章。</p>
                )}
              </div>
            </div>
          </div>

          <ol className="min-w-0 divide-y divide-border border-t border-border">
            {popular.length ? (
              popular.map((article, index) => (
                <li key={article.id} className="opacity-0 intersect:animate-rise-in">
                  <Link to={`/articles/${article.id}`} className="group flex items-baseline gap-5 py-5">
                    <span className="sig-serif w-8 shrink-0 text-lg tabular-nums text-accent">
                      {`${index + 1}`.padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="sig-serif text-base leading-snug text-balance group-hover:text-primary md:text-lg">
                        {article.title}
                      </h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {article.author_name || '佚名'} · {article.category_name ?? '未分类'} ·{' '}
                        {formatDate(article.published_at ?? article.created_at)}
                      </p>
                    </div>
                    <span className="sig-index shrink-0">{formatNumber(article.view_count)}</span>
                  </Link>
                </li>
              ))
            ) : (
              <li className="py-8 text-sm text-muted-foreground">还没有阅读数据，发布文章后这里会排出榜单。</li>
            )}
          </ol>
        </div>
      </section>

      <section id="catalog" className="px-6 py-14 md:px-14 md:py-20">
        <div className="grid gap-10 md:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)] md:gap-14">
          <div>
            <p className="sig-index">CATALOG</p>
            <h2 className="sig-serif mt-2 text-xl leading-snug">分类目录</h2>
            <p className="mt-3 text-xs leading-6 text-muted-foreground">一篇文章只归一个分类，标签可以多个。</p>
          </div>

          <ul className="divide-y divide-border border-t border-border">
            {categories.map((category) => (
              <li key={category.id}>
                <Link
                  to={`/categories/${category.id}`}
                  className="flex items-baseline justify-between gap-4 py-3.5 text-sm hover:text-primary"
                >
                  <span>{category.name}</span>
                  <span className="sig-index">{category.article_count} 篇</span>
                </Link>
              </li>
            ))}
          </ul>

          <div className="border-t border-border pt-5 md:border-l md:border-t-0 md:pl-10 md:pt-0">
            <p className="text-xs tracking-[0.18em] text-muted-foreground">快捷入口</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Link to="/search" className="sig-btn sig-btn-ghost">
                搜索文章
              </Link>
              <Link to="/topics" className="sig-btn sig-btn-ghost">
                分类与标签
              </Link>
              <Link to="/ai" className="sig-btn sig-btn-ghost">
                智能问答
              </Link>
              <Link to={user ? '/favorites' : '/login'} className="sig-btn sig-btn-ghost">
                我的收藏
              </Link>
              <Link to={user ? '/profile' : '/login'} className="sig-btn sig-btn-ghost">
                个人主页
              </Link>
              <Link
                to={profile?.role === 'admin' ? '/admin' : user ? '/profile' : '/login'}
                className="sig-btn sig-btn-ghost"
              >
                {profile?.role === 'admin' ? '管理员后台' : '我的文章'}
              </Link>
            </div>
            <p className="mt-5 flex items-start gap-2 text-xs leading-6 text-muted-foreground">
              <span className="mt-1.5 inline-block h-1 w-1 shrink-0 rounded-full bg-accent" />
              草稿仅自己可见；管理员可将违规文章下架。
            </p>
          </div>
        </div>
      </section>

      <section id="tags" className="border-t border-border px-6 py-12 md:px-14 md:py-16">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 className="sig-serif text-xl leading-snug">标签索引</h2>
          <p className="text-xs text-muted-foreground">共 {formatNumber(stats.tags)} 个标签，按引用次数排序</p>
        </div>
        <div className="mt-6 flex flex-wrap gap-2 opacity-0 intersect:animate-rise-in">
          {tags.map((tag) => (
            <Link key={tag.id} to={`/tags/${tag.id}`} className="sig-chip">
              {tag.name}
              <span className="tabular-nums">{tag.article_count}</span>
            </Link>
          ))}
        </div>
      </section>

      <footer className="border-t border-border bg-card px-6 py-8 md:px-14">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="sig-mark h-4 w-4" aria-hidden="true" />
            <p className="text-xs text-muted-foreground">KnowledgeHub · 个人知识管理平台</p>
          </div>
          <div className="flex gap-5 text-xs text-muted-foreground">
            <Link to="/articles" className="hover:text-foreground">
              文章列表
            </Link>
            <Link to="/login" className="hover:text-foreground">
              登录入口
            </Link>
            <Link to={profile?.role === 'admin' ? '/admin' : '/profile'} className="hover:text-foreground">
              管理员入口
            </Link>
          </div>
        </div>
      </footer>
    </>
  );
}

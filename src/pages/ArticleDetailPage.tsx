import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ArticleToc } from '@/components/article/ArticleToc';
import { useAuth } from '@/contexts/AuthContext';
import { useReadingProgress } from '@/hooks/useReadingProgress';
import { articleToMarkdown, downloadText, safeFileName } from '@/lib/export';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { renderMarkdown } from '@/lib/markdown';
import { extractHeadings } from '@/lib/toc';
import {
  addComment,
  deleteAiComment,
  deleteArticle,
  getArticle,
  hasFavorited,
  hasLiked,
  listBacklinks,
  listCommentPage,
  listRelatedArticles,
  listRevisions,
  restoreRevision,
  setFavorite,
  setLike,
  submitReport,
  trackArticleView,
} from '@/services/api';
import type { ArticleRevision, ArticleListItem, BacklinkItem, CommentNode, ReportTarget } from '@/types/types';

const REPORT_REASONS = ['垃圾广告或引流', '内容不实或谣言', '侵权 / 抄袭', '违法违规内容', '其他'];

interface ReportTargetState {
  type: ReportTarget;
  id: string;
  label: string;
}

export default function ArticleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [article, setArticle] = useState<ArticleListItem | null>(null);
  const [related, setRelated] = useState<ArticleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [liked, setLiked] = useState(false);
  const [favorited, setFavorited] = useState(false);
  const [comments, setComments] = useState<CommentNode[]>([]);
  const [commentOffset, setCommentOffset] = useState(0);
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [aiPending, setAiPending] = useState(false);
  const [removingAi, setRemovingAi] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTargetState | null>(null);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetail, setReportDetail] = useState('');
  const [reporting, setReporting] = useState(false);
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);
  const [revisions, setRevisions] = useState<ArticleRevision[]>([]);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [pendingRevision, setPendingRevision] = useState<ArticleRevision | null>(null);
  const [restoring, setRestoring] = useState(false);
  const articleRef = useRef<HTMLElement | null>(null);
  const progress = useReadingProgress(articleRef);
  const headings = useMemo(() => (article ? extractHeadings(article.content) : []), [article]);

  const isAuthor = Boolean(user && article && article.author_id === user.id);
  const canRead = Boolean(article && (!article.is_removed || isAuthor || profile?.role === 'admin'));
  const totalComments = comments.reduce((sum, item) => sum + 1 + item.children.length, 0);
  const hasAiComment = comments.some((item) => item.is_ai);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);

    Promise.all([getArticle(id), listCommentPage(id, 0)])
      .then(async ([nextArticle, nextCommentPage]) => {
        if (!active) return;
        setArticle(nextArticle);
        setComments(nextCommentPage.items);
        setCommentOffset(nextCommentPage.rootCount);
        setHasMoreComments(nextCommentPage.hasMore);

        if (nextArticle && nextArticle.status === 'published' && !nextArticle.is_removed) {
          try {
            await trackArticleView(nextArticle.id);
            if (active) {
              setArticle((current) => (current ? { ...current, view_count: current.view_count + 1 } : current));
            }
          } catch {
            /* 计数失败不影响阅读 */
          }
          listRelatedArticles(nextArticle)
            .then((items) => {
              if (active) setRelated(items);
            })
            .catch((error) => console.error('加载相关文章失败:', error));
        }

        if (nextArticle && user) {
          const [likedState, favoritedState] = await Promise.all([
            hasLiked(nextArticle.id, user.id),
            hasFavorited(nextArticle.id, user.id),
          ]);
          if (active) {
            setLiked(likedState);
            setFavorited(favoritedState);
          }
        }
      })
      .catch((error) => {
        console.error('加载文章失败:', error);
        toast.error('文章加载失败');
        if (active) setLoadError(error instanceof Error ? error.message : '未知错误');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, user?.id]);

  useEffect(() => {
    if (!article?.title) return;
    let active = true;
    listBacklinks(article.title, article.id)
      .then((items) => {
        if (active) setBacklinks(items);
      })
      .catch((error) => {
        console.error('加载反向链接失败:', error);
        if (active) setBacklinks([]);
      });
    return () => {
      active = false;
    };
  }, [article?.title, article?.id]);

  // 作者刚发布后，AI 点评是异步写入的：短时间内轮询几次，让它自己出现，不用手动刷新
  useEffect(() => {
    if (!article || !user || article.author_id !== user.id) return;
    if (article.status !== 'published' || article.is_removed) return;
    if (hasAiComment) return;

    setAiPending(true);
    let active = true;
    let tries = 0;
    const timer = window.setInterval(async () => {
      tries += 1;
      try {
        const page = await listCommentPage(article.id, 0);
        if (!active) return;
        setComments(page.items);
        setCommentOffset(page.rootCount);
        setHasMoreComments(page.hasMore);
        if (page.items.some((item) => item.is_ai)) {
          setAiPending(false);
          window.clearInterval(timer);
        }
      } catch {
        /* 轮询失败不打扰用户，次数到了自动停 */
      }
      if (tries >= 6) {
        setAiPending(false);
        window.clearInterval(timer);
      }
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [article?.id, article?.status, article?.is_removed, article?.author_id, user?.id, hasAiComment]);

  const openRevisions = async () => {
    if (!article) return;
    setRevisionsOpen(true);
    setRevisionsLoading(true);
    try {
      setRevisions(await listRevisions(article.id));
    } catch (error) {
      console.error(error);
      toast.error('历史版本加载失败，请先执行最新数据库迁移');
      setRevisions([]);
    } finally {
      setRevisionsLoading(false);
    }
  };

  const commitRestore = async () => {
    if (!pendingRevision || !article) return;
    setRestoring(true);
    try {
      await restoreRevision(pendingRevision.id);
      const refreshed = await getArticle(article.id);
      if (refreshed) setArticle(refreshed);
      toast.success('已回滚到该版本，当前内容会自动留档');
      setPendingRevision(null);
      setRevisionsOpen(false);
    } catch (error) {
      console.error(error);
      toast.error('回滚失败，请稍后重试');
    } finally {
      setRestoring(false);
    }
  };

  const exportArticle = () => {
    if (!article) return;
    const markdown = articleToMarkdown({
      title: article.title,
      summary: article.summary,
      content: article.content,
      status: article.status,
      created_at: article.created_at,
      published_at: article.published_at,
      cover_url: article.cover_url,
      category_name: article.category_name,
      tag_names: article.tag_names,
      author_name: article.author_name,
    });
    const ok = downloadText(`${safeFileName(article.title)}.md`, markdown);
    if (ok) toast.success('已导出 Markdown');
    else toast.error('当前环境不支持下载');
  };

  const requireLogin = (): boolean => {
    if (user) return true;
    navigate('/login', { state: { from: location.pathname } });
    return false;
  };

  const refreshComments = async () => {
    if (!article) return;
    const page = await listCommentPage(article.id, 0);
    setComments(page.items);
    setCommentOffset(page.rootCount);
    setHasMoreComments(page.hasMore);
  };

  const loadMoreComments = async () => {
    if (!article || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await listCommentPage(article.id, commentOffset);
      setComments((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setCommentOffset((offset) => offset + page.rootCount);
      setHasMoreComments(page.hasMore);
    } catch (error) {
      console.error(error);
      toast.error('加载更多评论失败');
    } finally {
      setLoadingMore(false);
    }
  };

  const removeAiReview = async () => {
    if (!article || removingAi) return;
    setRemovingAi(true);
    try {
      const removed = await deleteAiComment(article.id);
      await refreshComments();
      if (removed > 0) {
        setArticle((current) =>
          current ? { ...current, comment_count: Math.max(current.comment_count - removed, 0) } : current,
        );
        toast.success('已移除 AI 点评，下次修改并重新发布会重新生成');
      } else {
        toast.message('这篇文章没有 AI 点评');
      }
    } catch (error) {
      console.error(error);
      toast.error('移除失败：' + (error instanceof Error ? error.message : '请先执行最新数据库迁移'));
    } finally {
      setRemovingAi(false);
    }
  };

  const toggleLike = async () => {
    if (!article || !requireLogin()) return;
    try {
      await setLike(article.id, !liked);
      setLiked(!liked);
      setArticle({ ...article, like_count: Math.max(article.like_count + (liked ? -1 : 1), 0) });
    } catch (error) {
      console.error(error);
      toast.error('操作失败，请重试');
    }
  };

  const toggleFavorite = async () => {
    if (!article || !requireLogin()) return;
    try {
      await setFavorite(article.id, !favorited);
      setFavorited(!favorited);
      setArticle({
        ...article,
        favorite_count: Math.max(article.favorite_count + (favorited ? -1 : 1), 0),
      });
      toast.success(favorited ? '已取消收藏' : '已加入收藏');
    } catch (error) {
      console.error(error);
      toast.error('操作失败，请重试');
    }
  };

  const submitComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!article || !requireLogin()) return;
    const content = draft.trim();
    if (!content) {
      toast.error('评论内容不能为空');
      return;
    }
    setPosting(true);
    try {
      await addComment(article.id, content);
      await refreshComments();
      setDraft('');
      setArticle({ ...article, comment_count: article.comment_count + 1 });
      toast.success('评论已发布');
    } catch (error) {
      console.error(error);
      toast.error('评论发布失败');
    } finally {
      setPosting(false);
    }
  };

  const submitReply = async (event: React.FormEvent, parent: CommentNode) => {
    event.preventDefault();
    if (!article || !requireLogin()) return;
    const content = replyDraft.trim();
    if (!content) {
      toast.error('回复内容不能为空');
      return;
    }
    setPosting(true);
    try {
      await addComment(article.id, content, parent.id);
      await refreshComments();
      setReplyDraft('');
      setReplyTo(null);
      setArticle({ ...article, comment_count: article.comment_count + 1 });
      toast.success('回复已发布');
    } catch (error) {
      console.error(error);
      toast.error('回复失败，请重试');
    } finally {
      setPosting(false);
    }
  };

  const handleDelete = async () => {
    if (!article) return;
    try {
      await deleteArticle(article.id);
      toast.success('文章已删除');
      navigate('/profile', { replace: true });
    } catch (error) {
      console.error(error);
      toast.error('删除失败');
    }
  };

  const openReport = (type: ReportTarget, targetId: string, label: string) => {
    if (!requireLogin()) return;
    setReportTarget({ type, id: targetId, label });
    setReportReason(REPORT_REASONS[0]);
    setReportDetail('');
  };

  const commitReport = async () => {
    if (!reportTarget) return;
    setReporting(true);
    try {
      await submitReport({
        targetType: reportTarget.type,
        targetId: reportTarget.id,
        reason: reportReason,
        detail: reportDetail.trim(),
      });
      toast.success('举报已提交，管理员会尽快处理');
      setReportTarget(null);
    } catch (error) {
      console.error(error);
      toast.error('举报提交失败，请稍后重试');
    } finally {
      setReporting(false);
    }
  };

  if (loading) {
    return (
      <div className="px-6 py-16 md:px-14">
        <div className="h-10 w-2/3 animate-pulse bg-muted" />
        <div className="mt-6 h-64 animate-pulse bg-muted" />
      </div>
    );
  }

  // 加载失败与「文章不存在」分开呈现：前者可以重试，后者只能返回列表
  if (!article && loadError) {
    return (
      <div className="px-6 py-20 text-center md:px-14">
        <p className="sig-index">LOAD FAILED</p>
        <h1 className="sig-serif mt-3 text-2xl">文章加载失败</h1>
        <p className="mt-3 text-sm text-muted-foreground">可能是网络波动或数据库暂时不可用，不代表文章被删除。</p>
        <p className="mt-1 break-all text-xs text-muted-foreground">{loadError}</p>
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" onClick={() => window.location.reload()} className="sig-btn sig-btn-primary">
            重新加载
          </button>
          <Link to="/articles" className="sig-btn sig-btn-ghost">
            返回列表
          </Link>
        </div>
      </div>
    );
  }

  if (!article || !canRead) {
    return (
      <div className="px-6 py-20 text-center md:px-14">
        <p className="sig-index">404 · UNAVAILABLE</p>
        <h1 className="sig-serif mt-3 text-2xl">这篇文章不可用</h1>
        <p className="mt-3 text-sm text-muted-foreground">可能已被作者删除，或被管理员下架。</p>
        <Link to="/articles" className="sig-btn sig-btn-ghost mt-6">
          返回文章列表
        </Link>
      </div>
    );
  }

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <Link to="/articles" className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        ← 文章列表
      </Link>

      <div
        aria-hidden
        className="fixed inset-x-0 top-0 z-40 h-0.5 bg-accent transition-[width] duration-150"
        style={{ width: `${progress}%` }}
      />

      {headings.length >= 2 ? (
        <aside className="fixed right-6 top-32 hidden w-52 2xl:block">
          <ArticleToc items={headings} />
        </aside>
      ) : null}

      <article ref={articleRef} className="mt-6 max-w-3xl">
        <div className="flex flex-wrap items-center gap-2">
          <p className="sig-index">{article.status === 'draft' ? 'DRAFT' : 'ARCHIVE'}</p>
          {article.status === 'draft' ? <span className="sig-chip">草稿（仅自己可见）</span> : null}
          {article.is_removed ? <span className="sig-chip">已下架</span> : null}
        </div>

        <h1 className="sig-serif mt-3 text-balance text-[clamp(1.7rem,3vw,2.6rem)] font-normal leading-tight">
          {article.title}
        </h1>

        <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border pb-5 text-xs text-muted-foreground">
          <Link to={`/authors/${article.author_id}`} className="hover:text-primary">
            {article.author_name || '佚名'}
          </Link>
          <span className="sig-leader w-10" />
          <span>{article.category_name ?? '未分类'}</span>
          <span>{formatDate(article.published_at ?? article.created_at)}</span>
          <span className="sig-index">{formatNumber(article.view_count)} 阅读</span>
          <span className="sig-index">{formatNumber(article.like_count)} 赞</span>
        </div>

        {article.tag_names.length ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {article.tag_names.map((name) => (
              <Link key={name} to={`/search?keyword=${encodeURIComponent(name)}`} className="sig-chip">
                {name}
              </Link>
            ))}
          </div>
        ) : null}

        {headings.length >= 2 ? (
          <details className="mt-6 border-y border-border py-3 2xl:hidden">
            <summary className="cursor-pointer text-sm text-muted-foreground">
              目录（{headings.length} 节）
            </summary>
            <div className="mt-3">
              <ArticleToc items={headings} compact />
            </div>
          </details>
        ) : null}

        {article.cover_url ? (
          <figure className="sig-plate mt-6 aspect-[16/9]">
            <img src={article.cover_url} alt={`${article.title} 封面`} loading="lazy" />
          </figure>
        ) : null}

        {article.summary ? (
          <p className="mt-6 border-l-2 border-accent pl-4 text-[15px] leading-8 text-muted-foreground text-pretty">
            {article.summary}
          </p>
        ) : null}

        <div className="sig-prose mt-10" dangerouslySetInnerHTML={{ __html: renderMarkdown(article.content) }} />

        <div className="mt-12 flex flex-wrap items-center gap-3 border-t border-border pt-6">
          <button type="button" onClick={toggleLike} className={`sig-btn ${liked ? 'sig-btn-primary' : 'sig-btn-ghost'}`}>
            {liked ? '已赞' : '点赞'}
            <span className="tabular-nums">{formatNumber(article.like_count)}</span>
          </button>
          <button
            type="button"
            onClick={toggleFavorite}
            className={`sig-btn ${favorited ? 'sig-btn-primary' : 'sig-btn-ghost'}`}
          >
            {favorited ? '已收藏' : '收藏'}
            <span className="tabular-nums">{formatNumber(article.favorite_count)}</span>
          </button>
          {isAuthor ? (
            <>
              <Link to={`/editor/${article.id}`} className="sig-btn sig-btn-ghost">
                编辑
              </Link>
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="sig-btn sig-btn-ghost text-destructive hover:border-destructive hover:text-destructive"
              >
                删除
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => openReport('article', article.id, `文章《${article.title}》`)}
              className="ml-auto text-xs text-muted-foreground underline-offset-4 hover:text-destructive hover:underline"
            >
              举报这篇文章
            </button>
          )}
          {isAuthor || profile?.role === 'admin' ? (
            <button
              type="button"
              onClick={openRevisions}
              className="sig-btn sig-btn-ghost"
            >
              历史版本
            </button>
          ) : null}
          <button type="button" onClick={exportArticle} className="sig-btn sig-btn-ghost">
            导出 Markdown
          </button>
          <Link
            to={`/ai?q=${encodeURIComponent(`${article.title} 讲了什么`)}`}
            className="text-xs text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
          >
            让 AI 结合知识库回答
          </Link>
        </div>
      </article>

      {backlinks.length ? (
        <section className="mt-14 max-w-3xl border-t border-border pt-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="sig-serif text-xl">被这些文章引用</h2>
            <p className="text-xs text-muted-foreground">反向链接</p>
          </div>
          <ul className="mt-4 divide-y divide-border">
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

      {related.length ? (
        <section className="mt-14 max-w-3xl border-t border-border pt-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="sig-serif text-xl">相关阅读</h2>
            <p className="text-xs text-muted-foreground">同分类下阅读量较高的文章</p>
          </div>
          <ul className="mt-4 divide-y divide-border">
            {related.map((item) => (
              <li key={item.id}>
                <Link to={`/articles/${item.id}`} className="group flex items-baseline justify-between gap-4 py-3">
                  <span className="sig-serif min-w-0 flex-1 truncate text-base group-hover:text-primary">
                    {item.title}
                  </span>
                  <span className="sig-index shrink-0">{formatNumber(item.view_count)} 阅读</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-14 max-w-3xl border-t border-border pt-8">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="sig-serif text-xl">评论</h2>
          <p className="text-xs text-muted-foreground">
            共 {totalComments} 条{aiPending ? ' · AI 正在读这篇文章…' : ''}
          </p>
        </div>

        {user ? (
          <form onSubmit={submitComment} className="mt-4">
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={3}
              maxLength={1000}
              placeholder="写下你的看法…"
              className="w-full rounded-sm border border-input bg-card px-3 py-3 text-base outline-none focus:border-primary focus:ring-1 focus:ring-ring"
            />
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{draft.length}/1000</p>
              <button type="submit" disabled={posting} className="sig-btn sig-btn-primary disabled:opacity-60">
                {posting ? '发布中…' : '发表评论'}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-border bg-muted px-4 py-4">
            <p className="text-sm leading-7 text-muted-foreground text-pretty">
              游客可以照常阅读；登录后还能点赞、收藏、评论与回复。
            </p>
            <Link to="/login" className="sig-btn sig-btn-primary shrink-0">
              登录 / 注册
            </Link>
          </div>
        )}

        <ul className="mt-8 divide-y divide-border border-t border-border">
          {comments.length ? (
            comments.map((comment) => (
              <li key={comment.id} className="py-5">
                <div className="flex flex-wrap items-baseline gap-3 text-xs text-muted-foreground">
                  <span className="text-sm text-foreground">{comment.author_name || '读者'}</span>
                  {comment.is_ai ? <span className="sig-chip">AI 点评</span> : null}
                  <span className="sig-index">{formatDateTime(comment.created_at)}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7">{comment.content}</p>

                <div className="mt-2 flex items-center gap-4 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      if (!requireLogin()) return;
                      setReplyTo({ id: comment.id, name: comment.author_name || '读者' });
                      setReplyDraft('');
                    }}
                    className="text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
                  >
                    回复
                  </button>
                  {comment.is_ai ? (
                    isAuthor ? (
                      <button
                        type="button"
                        onClick={removeAiReview}
                        disabled={removingAi}
                        className="text-muted-foreground underline-offset-4 hover:text-destructive hover:underline disabled:opacity-50"
                      >
                        {removingAi ? '移除中…' : '移除点评'}
                      </button>
                    ) : null
                  ) : user && user.id !== comment.user_id ? (
                    <button
                      type="button"
                      onClick={() => openReport('comment', comment.id, `${comment.author_name || '读者'} 的评论`)}
                      className="text-muted-foreground underline-offset-4 hover:text-destructive hover:underline"
                    >
                      举报
                    </button>
                  ) : null}
                </div>

                {comment.children.length ? (
                  <ul className="mt-3 space-y-3 border-l border-border pl-4">
                    {comment.children.map((child) => (
                      <li key={child.id}>
                        <div className="flex flex-wrap items-baseline gap-3 text-xs text-muted-foreground">
                          <span className="text-sm text-foreground">{child.author_name || '读者'}</span>
                          {child.is_ai ? <span className="sig-chip">AI 点评</span> : null}
                          <span className="sig-index">{formatDateTime(child.created_at)}</span>
                          <span>回复 {comment.author_name || '读者'}</span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
                          {child.content}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {replyTo?.id === comment.id ? (
                  <form onSubmit={(event) => submitReply(event, comment)} className="mt-3">
                    <textarea
                      value={replyDraft}
                      onChange={(event) => setReplyDraft(event.target.value)}
                      rows={2}
                      maxLength={1000}
                      placeholder={`回复 ${comment.author_name || '读者'}…`}
                      className="w-full rounded-sm border border-input bg-background px-3 py-2 text-sm leading-7 outline-none focus:border-primary"
                    />
                    <div className="mt-2 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReplyTo(null)}
                        className="sig-btn sig-btn-ghost"
                      >
                        取消
                      </button>
                      <button type="submit" disabled={posting} className="sig-btn sig-btn-primary disabled:opacity-60">
                        {posting ? '发布中…' : '发布回复'}
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            ))
          ) : (
            <li className="py-8 text-sm text-muted-foreground">还没有评论，来说第一句。</li>
          )}
        </ul>

        {hasMoreComments ? (
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={loadMoreComments}
              disabled={loadingMore}
              className="sig-btn sig-btn-ghost disabled:opacity-60"
            >
              {loadingMore ? '加载中…' : '加载更多评论'}
            </button>
          </div>
        ) : null}
      </section>

      <Dialog open={revisionsOpen} onOpenChange={setRevisionsOpen}>
        <DialogContent className="max-h-[80vh] max-w-[calc(100%-2rem)] overflow-y-auto md:max-w-lg">
          <DialogHeader>
            <DialogTitle className="sig-serif">历史版本</DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-6 text-muted-foreground">
            每次保存标题、摘要、正文或状态都会自动留档，最多保留最近 20 个版本；回滚前的当前内容也会先留档。
          </p>
          {revisionsLoading ? (
            <p className="py-4 text-sm text-muted-foreground">加载中…</p>
          ) : revisions.length ? (
            <ul className="mt-2 divide-y divide-border border-y border-border">
              {revisions.map((rev) => (
                <li key={rev.id} className="py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-sm text-foreground">{rev.title}</span>
                    <span className="sig-index shrink-0">{formatDateTime(rev.created_at)}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {rev.editor_name || '未知'} · {rev.status === 'published' ? '已发布' : '草稿'} ·{' '}
                    {formatNumber(rev.content.length)} 字
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => setPendingRevision(rev)}
                      className="text-xs text-primary underline-offset-4 hover:underline"
                    >
                      回滚到此版本
                    </button>
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer">查看内容</summary>
                      <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap border border-border bg-muted p-2 font-mono text-[11px] leading-5">
                        {rev.content.slice(0, 800)}
                      </pre>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-4 text-sm text-muted-foreground">还没有历史版本，保存一次编辑后开始记录。</p>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={pendingRevision !== null} onOpenChange={(open) => !open && setPendingRevision(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="sig-serif">回滚到这一版？</AlertDialogTitle>
            <AlertDialogDescription>
              当前标题、摘要、正文与状态会被替换为所选版本；当前内容会先自动留档，可以再回滚回来。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={commitRestore} disabled={restoring}>
              {restoring ? '回滚中…' : '确认回滚'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={reportTarget !== null} onOpenChange={(open) => !open && setReportTarget(null)}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <DialogHeader>
            <DialogTitle className="sig-serif">举报内容</DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-6 text-muted-foreground">举报对象：{reportTarget?.label}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {REPORT_REASONS.map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => setReportReason(reason)}
                aria-pressed={reportReason === reason}
                className={`sig-chip ${reportReason === reason ? 'border-primary bg-secondary text-primary' : ''}`}
              >
                {reason}
              </button>
            ))}
          </div>
          <textarea
            value={reportDetail}
            onChange={(event) => setReportDetail(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="补充说明（可选），例如具体段落或影响。"
            className="mt-3 w-full rounded-sm border border-input bg-background px-3 py-2 text-sm leading-7 outline-none focus:border-primary"
          />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setReportTarget(null)} className="sig-btn sig-btn-ghost">
              取消
            </button>
            <button
              type="button"
              onClick={commitReport}
              disabled={reporting}
              className="sig-btn sig-btn-primary disabled:opacity-60"
            >
              {reporting ? '提交中…' : '提交举报'}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="sig-serif">永久删除这篇文章？</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">正文、评论、点赞、收藏、标签关联与历史版本会一并删除，立即生效。</span>
              <span className="block font-medium text-foreground">没有回收站，删除后无法恢复。</span>
              <span className="block">想留底的话，先取消，用详情页底部的「导出 Markdown」存一份。</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground">
              永久删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

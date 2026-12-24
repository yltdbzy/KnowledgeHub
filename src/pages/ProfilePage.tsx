import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArticleRow } from '@/components/article/ArticleRow';
import { EmptyState } from '@/components/common/EmptyState';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/db/supabase';
import { formatDate, formatDateTime, formatNumber, validatePassword } from '@/lib/format';
import { PAGE_SIZE, getPlatformStats, listArticles, listMyComments, updateProfile } from '@/services/api';
import type { CommentWithArticle, PlatformStats } from '@/services/api';
import type { ArticleListItem } from '@/types/types';

type TabKey = 'public' | 'articles' | 'comments' | 'settings';
type DraftFilter = 'all' | 'draft' | 'published';

const tabs: { key: TabKey; label: string }[] = [
  { key: 'public', label: '公开主页' },
  { key: 'articles', label: '我的文章' },
  { key: 'comments', label: '我的评论' },
  { key: 'settings', label: '账号设置' },
];

const draftFilters: { value: DraftFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '草稿箱' },
];

export default function ProfilePage() {
  const { user, profile, refreshProfile } = useAuth();
  const userId = user?.id ?? '';

  const [tab, setTab] = useState<TabKey>('public');

  const [stats, setStats] = useState<PlatformStats>({ published: 0, tags: 0, drafts: 0 });

  const [publicItems, setPublicItems] = useState<ArticleListItem[]>([]);
  const [publicTotal, setPublicTotal] = useState(0);
  const [publicPage, setPublicPage] = useState(1);
  const [publicLoading, setPublicLoading] = useState(true);

  const [mineFilter, setMineFilter] = useState<DraftFilter>('all');
  const [mineItems, setMineItems] = useState<ArticleListItem[]>([]);
  const [mineTotal, setMineTotal] = useState(0);
  const [minePage, setMinePage] = useState(1);
  const [mineLoading, setMineLoading] = useState(true);

  const [comments, setComments] = useState<CommentWithArticle[]>([]);
  const [commentTotal, setCommentTotal] = useState(0);
  const [commentPage, setCommentPage] = useState(1);
  const [commentLoading, setCommentLoading] = useState(true);

  const [bio, setBio] = useState('');
  const [savingBio, setSavingBio] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    setBio(profile?.bio ?? '');
  }, [profile?.bio]);

  useEffect(() => {
    if (!userId) return;
    getPlatformStats(userId)
      .then(setStats)
      .catch((error) => console.error('加载统计失败:', error));
  }, [userId]);

  const loadPublic = useCallback(() => {
    if (!userId) return;
    setPublicLoading(true);
    listArticles({ page: publicPage, pageSize: PAGE_SIZE, authorId: userId, status: 'published', sort: 'latest' })
      .then((result) => {
        setPublicItems(result.items);
        setPublicTotal(result.total);
      })
      .catch((error) => {
        console.error('加载公开文章失败:', error);
        toast.error('文章加载失败，请稍后重试');
      })
      .finally(() => setPublicLoading(false));
  }, [userId, publicPage]);

  const loadMine = useCallback(() => {
    if (!userId) return;
    setMineLoading(true);
    listArticles({
      page: minePage,
      pageSize: PAGE_SIZE,
      authorId: userId,
      status: mineFilter === 'all' ? undefined : mineFilter,
      sort: 'latest',
    })
      .then((result) => {
        setMineItems(result.items);
        setMineTotal(result.total);
      })
      .catch((error) => {
        console.error('加载我的文章失败:', error);
        toast.error('文章加载失败，请稍后重试');
      })
      .finally(() => setMineLoading(false));
  }, [userId, minePage, mineFilter]);

  const loadComments = useCallback(() => {
    if (!userId) return;
    setCommentLoading(true);
    listMyComments(userId, commentPage)
      .then((result) => {
        setComments(result.items);
        setCommentTotal(result.total);
      })
      .catch((error) => {
        console.error('加载我的评论失败:', error);
        toast.error('评论加载失败，请稍后重试');
      })
      .finally(() => setCommentLoading(false));
  }, [userId, commentPage]);

  useEffect(() => {
    if (tab === 'public') loadPublic();
  }, [tab, loadPublic]);

  useEffect(() => {
    if (tab === 'articles') loadMine();
  }, [tab, loadMine]);

  useEffect(() => {
    if (tab === 'comments') loadComments();
  }, [tab, loadComments]);

  const saveBio = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!userId) return;
    setSavingBio(true);
    try {
      await updateProfile(userId, bio.trim());
      await refreshProfile();
      toast.success('简介已更新');
    } catch (error) {
      console.error(error);
      toast.error('保存失败，请稍后重试');
    } finally {
      setSavingBio(false);
    }
  };

  const savePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    const passwordError = validatePassword(newPassword);
    if (passwordError) {
      toast.error(passwordError);
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('两次输入的新密码不一致');
      return;
    }
    setSavingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      toast.success('密码已更新，下次请使用新密码登录');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error) {
      console.error(error);
      toast.error('密码更新失败，请重新登录后再试');
    } finally {
      setSavingPassword(false);
    }
  };

  if (!userId) {
    return (
      <div className="px-6 py-20 text-center md:px-14">
        <p className="sig-index">SIGN IN</p>
        <h1 className="sig-serif mt-3 text-2xl text-balance">登录后查看个人主页</h1>
        <Link to="/login" className="sig-btn sig-btn-primary mt-6">
          去登录
        </Link>
      </div>
    );
  }

  const publicPages = Math.max(Math.ceil(publicTotal / PAGE_SIZE), 1);
  const minePages = Math.max(Math.ceil(mineTotal / PAGE_SIZE), 1);
  const commentPages = Math.max(Math.ceil(commentTotal / PAGE_SIZE), 1);

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <div className="flex flex-col gap-6 border-b border-border pb-6 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="sig-index">READER PROFILE</p>
          <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">
            {profile?.username ?? '我的书房'}
          </h1>
          <p className="mt-3 max-w-[36em] text-sm leading-7 text-muted-foreground text-pretty">
            {profile?.bio || '还没有写简介，可以在「账号设置」里补上一句。'}
          </p>
        </div>
        <div className="flex shrink-0 gap-6 text-xs text-muted-foreground">
          <span className="sig-index">{formatNumber(stats.published)} 已发布</span>
          <span className="sig-index">{formatNumber(stats.drafts)} 草稿</span>
          <span className="sig-index">加入于 {formatDate(profile?.created_at)}</span>
        </div>
      </div>

      <div className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-border">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`-mb-px border-b-2 pb-3 text-sm transition-colors ${
              tab === item.key
                ? 'border-accent text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'public' ? (
        <section className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="sig-serif text-xl">公开发布的文章</h2>
            <Link to="/articles" className="text-xs text-primary underline-offset-4 hover:underline">
              去文章列表看看
            </Link>
          </div>

          <div className="mt-2">
            {publicLoading ? (
              <div className="space-y-4 py-6">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="h-20 animate-pulse bg-muted" />
                ))}
              </div>
            ) : publicItems.length ? (
              publicItems.map((article, index) => (
                <ArticleRow key={article.id} article={article} serial={publicTotal - ((publicPage - 1) * PAGE_SIZE + index)} />
              ))
            ) : (
              <EmptyState
                index="NO ARTICLE"
                title="还没有公开发布的文章"
                description="把草稿写完并发布，它们就会出现在这里，也会进入首页与搜索结果。"
              >
                <Link to="/editor/new" className="sig-btn sig-btn-primary">
                  写第一篇
                </Link>
              </EmptyState>
            )}
          </div>

          {publicPages > 1 ? (
            <div className="mt-6 flex items-center justify-between border-t border-border pt-5">
              <button
                type="button"
                onClick={() => setPublicPage((current) => Math.max(current - 1, 1))}
                disabled={publicPage <= 1}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                上一页
              </button>
              <span className="sig-index">
                {publicPage} / {publicPages}
              </span>
              <button
                type="button"
                onClick={() => setPublicPage((current) => Math.min(current + 1, publicPages))}
                disabled={publicPage >= publicPages}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'articles' ? (
        <section className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-4 text-sm">
              {draftFilters.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => {
                    setMineFilter(item.value);
                    setMinePage(1);
                  }}
                  className={
                    mineFilter === item.value
                      ? 'text-foreground underline decoration-accent decoration-2 underline-offset-4'
                      : 'text-muted-foreground hover:text-foreground'
                  }
                >
                  {item.label}
                </button>
              ))}
            </div>
            <Link to="/editor/new" className="sig-btn sig-btn-primary">
              新建文章
            </Link>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            共 {formatNumber(mineTotal)} 篇 · 点击标题可直接进入编辑
          </p>

          <div className="mt-2">
            {mineLoading ? (
              <div className="space-y-4 py-6">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="h-20 animate-pulse bg-muted" />
                ))}
              </div>
            ) : mineItems.length ? (
              mineItems.map((article, index) => (
                <ArticleRow
                  key={article.id}
                  article={article}
                  serial={mineTotal - ((minePage - 1) * PAGE_SIZE + index)}
                  showStatus
                  manage
                />
              ))
            ) : (
              <EmptyState
                index="EMPTY SHELF"
                title={mineFilter === 'draft' ? '草稿箱是空的' : '还没有文章'}
                description="草稿只有你自己看得到，发布之后才会进入公共索引。"
              >
                <Link to="/editor/new" className="sig-btn sig-btn-primary">
                  去写一篇
                </Link>
              </EmptyState>
            )}
          </div>

          {minePages > 1 ? (
            <div className="mt-6 flex items-center justify-between border-t border-border pt-5">
              <button
                type="button"
                onClick={() => setMinePage((current) => Math.max(current - 1, 1))}
                disabled={minePage <= 1}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                上一页
              </button>
              <span className="sig-index">
                {minePage} / {minePages}
              </span>
              <button
                type="button"
                onClick={() => setMinePage((current) => Math.min(current + 1, minePages))}
                disabled={minePage >= minePages}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'comments' ? (
        <section className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="sig-serif text-xl">我的评论</h2>
            <p className="text-xs text-muted-foreground">共 {formatNumber(commentTotal)} 条</p>
          </div>

          <div className="mt-4 border-t border-border">
            {commentLoading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">加载中…</p>
            ) : comments.length ? (
              comments.map((comment) => (
                <div key={comment.id} className="border-b border-border py-5">
                  <p className="text-sm leading-7">{comment.content}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
                    <span>评论于《</span>
                    <Link to={`/articles/${comment.article_id}`} className="max-w-[18rem] truncate text-primary hover:underline">
                      {comment.article_title}
                    </Link>
                    <span>》</span>
                    <span className="sig-leader hidden w-8 md:block" />
                    <span className="sig-index">{formatDateTime(comment.created_at)}</span>
                  </div>
                </div>
              ))
            ) : (
              <EmptyState
                index="NO COMMENT"
                title="还没有发表过评论"
                description="读到有共鸣的文章时，留下一段自己的笔记。"
              >
                <Link to="/articles" className="sig-btn sig-btn-primary">
                  去读文章
                </Link>
              </EmptyState>
            )}
          </div>

          {commentPages > 1 ? (
            <div className="mt-6 flex items-center justify-between border-t border-border pt-5">
              <button
                type="button"
                onClick={() => setCommentPage((current) => Math.max(current - 1, 1))}
                disabled={commentPage <= 1}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                上一页
              </button>
              <span className="sig-index">
                {commentPage} / {commentPages}
              </span>
              <button
                type="button"
                onClick={() => setCommentPage((current) => Math.min(current + 1, commentPages))}
                disabled={commentPage >= commentPages}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'settings' ? (
        <section className="mt-6 grid gap-10 md:grid-cols-2 md:gap-14">
          <form onSubmit={saveBio} className="min-w-0">
            <h2 className="sig-serif text-xl">个人资料</h2>
            <p className="mt-2 text-xs text-muted-foreground">用户名注册后不可修改；简介会展示在你的公开主页上。</p>

            <label className="mt-5 block">
              <span className="text-xs text-muted-foreground">用户名</span>
              <input
                value={profile?.username ?? ''}
                readOnly
                className="mt-1 h-11 w-full rounded-sm border border-input bg-muted px-3 text-base text-muted-foreground outline-none"
              />
            </label>

            <label className="mt-4 block">
              <span className="text-xs text-muted-foreground">个人简介</span>
              <textarea
                value={bio}
                onChange={(event) => setBio(event.target.value)}
                rows={4}
                maxLength={200}
                placeholder="一句话说明你在研究什么"
                className="mt-1 w-full rounded-sm border border-input bg-background px-3 py-2 text-base leading-7 outline-none focus:border-primary"
              />
            </label>
            <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
              <span>{bio.length} / 200</span>
            </div>

            <button type="submit" disabled={savingBio} className="sig-btn sig-btn-primary mt-5 disabled:opacity-60">
              {savingBio ? '保存中…' : '保存资料'}
            </button>
          </form>

          <form onSubmit={savePassword} className="min-w-0">
            <h2 className="sig-serif text-xl">修改密码</h2>
            <p className="mt-2 text-xs text-muted-foreground">密码至少 6 位，建议混合字母与数字。</p>

            <label className="mt-5 block">
              <span className="text-xs text-muted-foreground">新密码</span>
              <input
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder="输入新密码"
                className="mt-1 h-11 w-full rounded-sm border border-input bg-background px-3 text-base outline-none focus:border-primary"
              />
            </label>

            <label className="mt-4 block">
              <span className="text-xs text-muted-foreground">确认新密码</span>
              <input
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="再输入一次新密码"
                className="mt-1 h-11 w-full rounded-sm border border-input bg-background px-3 text-base outline-none focus:border-primary"
              />
            </label>

            <button type="submit" disabled={savingPassword} className="sig-btn sig-btn-ghost mt-5 disabled:opacity-60">
              {savingPassword ? '更新中…' : '更新密码'}
            </button>
          </form>
        </section>
      ) : null}
    </div>
  );
}

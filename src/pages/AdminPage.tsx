import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import {
  PAGE_SIZE,
  adminHandleReport,
  adminListArticles,
  adminListComments,
  adminListLogs,
  adminListReports,
  createCategory,
  deleteCategory,
  deleteComment,
  getCategoryStats,
  getPlatformOverview,
  listUsers,
  renameCategory,
  setArticleRemoved,
  setCommentHidden,
  setUserDisabled,
  setUserRole,
} from '@/services/api';
import type { AdminArticleFilter, CommentWithArticle, ReportAction, ReportFilter } from '@/services/api';
import type {
  ArticleListItem,
  CategoryStat,
  OperationLog,
  PlatformOverview,
  Profile,
  ReportWithTarget,
} from '@/types/types';

type TabKey = 'users' | 'articles' | 'comments' | 'categories' | 'reports' | 'logs';

const tabs: { key: TabKey; label: string }[] = [
  { key: 'users', label: '用户' },
  { key: 'articles', label: '文章' },
  { key: 'comments', label: '评论' },
  { key: 'categories', label: '分类' },
  { key: 'reports', label: '举报' },
  { key: 'logs', label: '操作日志' },
];

const reportFilters: { value: ReportFilter; label: string }[] = [
  { value: 'pending', label: '待处理' },
  { value: 'resolved', label: '已处理' },
  { value: 'dismissed', label: '已忽略' },
  { value: 'all', label: '全部' },
];

const filterOptions: { value: AdminArticleFilter; label: string }[] = [
  { value: 'all', label: '全部文章' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '草稿' },
  { value: 'removed', label: '已下架' },
];

const tableShell = 'mt-4 w-full max-w-full overflow-x-auto border border-border bg-card';
const headCell = 'whitespace-nowrap px-4 py-3 font-normal';
const cell = 'whitespace-nowrap px-4 py-3';

export default function AdminPage() {
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';

  const [tab, setTab] = useState<TabKey>('users');

  const [users, setUsers] = useState<Profile[]>([]);
  const [userKeyword, setUserKeyword] = useState('');
  const [userKeywordDraft, setUserKeywordDraft] = useState('');
  const [userLoading, setUserLoading] = useState(true);
  const [userBusyId, setUserBusyId] = useState<string | null>(null);

  const [categories, setCategories] = useState<CategoryStat[]>([]);
  const [categoryLoading, setCategoryLoading] = useState(true);
  const [newCategory, setNewCategory] = useState('');
  const [newSort, setNewSort] = useState('0');
  const [renameDraft, setRenameDraft] = useState<{ id: string; name: string } | null>(null);
  const [categoryBusyId, setCategoryBusyId] = useState<string | null>(null);

  const [articleFilter, setArticleFilter] = useState<AdminArticleFilter>('all');
  const [articleCategory, setArticleCategory] = useState('');
  const [articleKeywordDraft, setArticleKeywordDraft] = useState('');
  const [articleKeyword, setArticleKeyword] = useState('');
  const [articlePage, setArticlePage] = useState(1);
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [articleTotal, setArticleTotal] = useState(0);
  const [articleLoading, setArticleLoading] = useState(true);
  const [articleBusyId, setArticleBusyId] = useState<string | null>(null);

  const [comments, setComments] = useState<CommentWithArticle[]>([]);
  const [commentTotal, setCommentTotal] = useState(0);
  const [commentPage, setCommentPage] = useState(1);
  const [commentKeywordDraft, setCommentKeywordDraft] = useState('');
  const [commentKeyword, setCommentKeyword] = useState('');
  const [commentLoading, setCommentLoading] = useState(true);
  const [commentBusyId, setCommentBusyId] = useState<string | null>(null);
  const [pendingComment, setPendingComment] = useState<CommentWithArticle | null>(null);

  const [overview, setOverview] = useState<PlatformOverview | null>(null);

  const [reports, setReports] = useState<ReportWithTarget[]>([]);
  const [reportTotal, setReportTotal] = useState(0);
  const [reportFilter, setReportFilter] = useState<ReportFilter>('pending');
  const [reportPage, setReportPage] = useState(1);
  const [reportLoading, setReportLoading] = useState(true);
  const [reportBusyId, setReportBusyId] = useState<string | null>(null);

  const [logs, setLogs] = useState<OperationLog[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [logPage, setLogPage] = useState(1);
  const [logLoading, setLogLoading] = useState(true);

  const loadUsers = useCallback(() => {
    setUserLoading(true);
    listUsers(userKeyword)
      .then(setUsers)
      .catch((error) => {
        console.error('加载用户失败:', error);
        toast.error('用户列表加载失败，请稍后重试');
      })
      .finally(() => setUserLoading(false));
  }, [userKeyword]);

  const loadCategories = useCallback(() => {
    setCategoryLoading(true);
    getCategoryStats()
      .then(setCategories)
      .catch((error) => {
        console.error('加载分类失败:', error);
        toast.error('分类加载失败，请稍后重试');
      })
      .finally(() => setCategoryLoading(false));
  }, []);

  const loadArticles = useCallback(() => {
    setArticleLoading(true);
    adminListArticles({
      page: articlePage,
      filter: articleFilter,
      categoryId: articleCategory || undefined,
      keyword: articleKeyword,
    })
      .then((result) => {
        setArticles(result.items);
        setArticleTotal(result.total);
      })
      .catch((error) => {
        console.error('加载文章失败:', error);
        toast.error('文章列表加载失败，请稍后重试');
      })
      .finally(() => setArticleLoading(false));
  }, [articlePage, articleFilter, articleCategory, articleKeyword]);

  const loadComments = useCallback(() => {
    setCommentLoading(true);
    adminListComments({ page: commentPage, keyword: commentKeyword })
      .then((result) => {
        setComments(result.items);
        setCommentTotal(result.total);
      })
      .catch((error) => {
        console.error('加载评论失败:', error);
        toast.error('评论列表加载失败，请稍后重试');
      })
      .finally(() => setCommentLoading(false));
  }, [commentPage, commentKeyword]);

  const loadReports = useCallback(() => {
    setReportLoading(true);
    adminListReports(reportFilter, reportPage)
      .then((result) => {
        setReports(result.items);
        setReportTotal(result.total);
      })
      .catch((error) => {
        console.error('加载举报失败:', error);
        toast.error('举报列表加载失败，请先执行最新数据库迁移');
      })
      .finally(() => setReportLoading(false));
  }, [reportFilter, reportPage]);

  const loadLogs = useCallback(() => {
    setLogLoading(true);
    adminListLogs(logPage)
      .then((result) => {
        setLogs(result.items);
        setLogTotal(result.total);
      })
      .catch((error) => {
        console.error('加载操作日志失败:', error);
        toast.error('操作日志加载失败，请先执行最新数据库迁移');
      })
      .finally(() => setLogLoading(false));
  }, [logPage]);

  useEffect(() => {
    if (!isAdmin) return;
    loadCategories();
    loadUsers();
    getPlatformOverview()
      .then(setOverview)
      .catch((error) => console.error('加载平台统计失败:', error));
  }, [isAdmin, loadCategories, loadUsers]);

  useEffect(() => {
    if (!isAdmin || tab !== 'reports') return;
    loadReports();
  }, [isAdmin, tab, loadReports]);

  useEffect(() => {
    if (!isAdmin || tab !== 'logs') return;
    loadLogs();
  }, [isAdmin, tab, loadLogs]);

  useEffect(() => {
    if (!isAdmin || tab !== 'articles') return;
    loadArticles();
  }, [isAdmin, tab, loadArticles]);

  useEffect(() => {
    if (!isAdmin || tab !== 'comments') return;
    loadComments();
  }, [isAdmin, tab, loadComments]);

  const toggleUserDisabled = async (user: Profile) => {
    setUserBusyId(user.id);
    try {
      await setUserDisabled(user.id, !user.disabled);
      toast.success(user.disabled ? '账号已启用' : '账号已禁用');
      loadUsers();
    } catch (error) {
      console.error(error);
      toast.error('操作失败，请稍后重试');
    } finally {
      setUserBusyId(null);
    }
  };

  const changeRole = async (user: Profile, role: 'user' | 'admin') => {
    setUserBusyId(user.id);
    try {
      await setUserRole(user.id, role);
      toast.success(role === 'admin' ? '已设为管理员' : '已设为普通用户');
      loadUsers();
    } catch (error) {
      console.error(error);
      toast.error('角色调整失败，请稍后重试');
    } finally {
      setUserBusyId(null);
    }
  };

  const toggleRemoved = async (article: ArticleListItem) => {
    setArticleBusyId(article.id);
    try {
      await setArticleRemoved(article.id, !article.is_removed);
      toast.success(article.is_removed ? '文章已恢复展示' : '文章已下架');
      loadArticles();
    } catch (error) {
      console.error(error);
      toast.error('操作失败，请稍后重试');
    } finally {
      setArticleBusyId(null);
    }
  };

  const removeComment = async () => {
    if (!pendingComment) return;
    setCommentBusyId(pendingComment.id);
    try {
      await deleteComment(pendingComment.id);
      toast.success('评论已删除');
      setPendingComment(null);
      loadComments();
    } catch (error) {
      console.error(error);
      toast.error('删除失败，请稍后重试');
    } finally {
      setCommentBusyId(null);
    }
  };

  const handleReport = async (report: ReportWithTarget, action: ReportAction) => {
    setReportBusyId(report.id);
    try {
      await adminHandleReport(report.id, action);
      toast.success(action === 'dismiss' ? '举报已忽略' : '举报已处理，内容已处置');
      loadReports();
      getPlatformOverview().then(setOverview).catch(() => undefined);
    } catch (error) {
      console.error(error);
      toast.error('处理失败，请稍后重试');
    } finally {
      setReportBusyId(null);
    }
  };

  const toggleCommentHidden = async (comment: CommentWithArticle) => {
    setCommentBusyId(comment.id);
    try {
      await setCommentHidden(comment.id, !comment.is_hidden);
      toast.success(comment.is_hidden ? '评论已恢复展示' : '评论已隐藏');
      loadComments();
    } catch (error) {
      console.error(error);
      toast.error('操作失败，请稍后重试');
    } finally {
      setCommentBusyId(null);
    }
  };

  const submitCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newCategory.trim();
    if (name.length < 2) {
      toast.error('分类名称至少 2 个字');
      return;
    }
    try {
      await createCategory(name, Number(newSort) || 0);
      toast.success('分类已新增');
      setNewCategory('');
      loadCategories();
    } catch (error) {
      console.error(error);
      toast.error('新增失败，分类名可能已存在');
    }
  };

  const saveRename = async () => {
    if (!renameDraft) return;
    const name = renameDraft.name.trim();
    if (name.length < 2) {
      toast.error('分类名称至少 2 个字');
      return;
    }
    setCategoryBusyId(renameDraft.id);
    try {
      await renameCategory(renameDraft.id, name);
      toast.success('分类已改名');
      setRenameDraft(null);
      loadCategories();
    } catch (error) {
      console.error(error);
      toast.error('改名失败，分类名可能已存在');
    } finally {
      setCategoryBusyId(null);
    }
  };

  const removeCategory = async (category: CategoryStat) => {
    setCategoryBusyId(category.id);
    try {
      await deleteCategory(category.id);
      toast.success('分类已删除，原有文章变为未分类');
      loadCategories();
    } catch (error) {
      console.error(error);
      toast.error('删除失败，请稍后重试');
    } finally {
      setCategoryBusyId(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="px-6 py-20 text-center md:px-14">
        <p className="sig-index">403 · RESTRICTED</p>
        <h1 className="sig-serif mt-3 text-2xl text-balance">这里只对管理员开放</h1>
        <p className="mt-3 text-sm text-muted-foreground">当前账号没有后台权限，你可以继续阅读和写作。</p>
        <Link to="/" className="sig-btn sig-btn-ghost mt-6">
          回到首页
        </Link>
      </div>
    );
  }

  const articlePages = Math.max(Math.ceil(articleTotal / PAGE_SIZE), 1);
  const commentPages = Math.max(Math.ceil(commentTotal / PAGE_SIZE), 1);

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <div className="border-b border-border pb-5">
        <p className="sig-index">ADMIN CONSOLE</p>
        <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">管理员后台</h1>
        <p className="mt-3 max-w-[42em] text-sm leading-7 text-muted-foreground text-pretty">
          管理用户与内容：禁用违规账号、调整角色、下架文章、删除评论、维护分类目录。下架的文章不再出现在首页、列表与搜索结果中。
        </p>
        {overview ? (
          <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-5 text-xs text-muted-foreground sm:grid-cols-4">
            <div>
              <dt>用户</dt>
              <dd className="sig-serif mt-1 text-xl tabular-nums text-foreground">{formatNumber(overview.users)}</dd>
            </div>
            <div>
              <dt>已发布 / 草稿</dt>
              <dd className="sig-serif mt-1 text-xl tabular-nums text-foreground">
                {formatNumber(overview.published)} / {formatNumber(overview.drafts)}
              </dd>
            </div>
            <div>
              <dt>评论 / 点赞</dt>
              <dd className="sig-serif mt-1 text-xl tabular-nums text-foreground">
                {formatNumber(overview.comments)} / {formatNumber(overview.likes)}
              </dd>
            </div>
            <div>
              <dt>待处理举报</dt>
              <dd className="sig-serif mt-1 text-xl tabular-nums text-foreground">
                {formatNumber(overview.pending_reports)}
              </dd>
            </div>
          </dl>
        ) : null}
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

      {tab === 'users' ? (
        <section className="mt-8">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <h2 className="sig-serif text-xl">用户列表</h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const next = userKeywordDraft.trim();
                if (next === userKeyword) {
                  loadUsers();
                } else {
                  setUserKeyword(next);
                }
              }}
              className="flex items-center gap-2"
            >
              <input
                value={userKeywordDraft}
                onChange={(event) => setUserKeywordDraft(event.target.value)}
                placeholder="按用户名搜索"
                aria-label="按用户名搜索"
                className="h-10 w-full min-w-0 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary md:w-56"
              />
              <button type="submit" className="sig-btn sig-btn-ghost shrink-0">
                搜索
              </button>
            </form>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">共 {users.length} 位用户</p>

          <div className={tableShell}>
            <table className="w-full min-w-max text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className={headCell}>用户名</th>
                  <th className={headCell}>角色</th>
                  <th className={headCell}>状态</th>
                  <th className={headCell}>简介</th>
                  <th className={headCell}>注册时间</th>
                  <th className={headCell}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {userLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      加载中…
                    </td>
                  </tr>
                ) : users.length ? (
                  users.map((user) => {
                    const isSelf = user.id === profile?.id;
                    return (
                      <tr key={user.id}>
                        <td className={cell}>
                          {user.username}
                          {isSelf ? <span className="sig-chip ml-2">我自己</span> : null}
                        </td>
                        <td className={cell}>
                          <select
                            value={user.role}
                            onChange={(event) => changeRole(user, event.target.value as 'user' | 'admin')}
                            disabled={isSelf || userBusyId === user.id}
                            aria-label={`调整 ${user.username} 的角色`}
                            className="h-9 rounded-sm border border-input bg-background px-2 text-xs outline-none focus:border-primary disabled:opacity-50"
                          >
                            <option value="user">普通用户</option>
                            <option value="admin">管理员</option>
                          </select>
                        </td>
                        <td className={cell}>
                          {user.disabled ? (
                            <span className="sig-chip">已禁用</span>
                          ) : (
                            <span className="text-xs text-muted-foreground">正常</span>
                          )}
                        </td>
                        <td className="max-w-[18rem] truncate px-4 py-3 text-muted-foreground">{user.bio || '—'}</td>
                        <td className="sig-index whitespace-nowrap px-4 py-3">{formatDate(user.created_at)}</td>
                        <td className={cell}>
                          <button
                            type="button"
                            onClick={() => toggleUserDisabled(user)}
                            disabled={isSelf || userBusyId === user.id}
                            className="text-xs text-primary underline-offset-4 hover:underline disabled:opacity-40"
                          >
                            {user.disabled ? '启用账号' : '禁用账号'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      没有匹配的用户
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {tab === 'articles' ? (
        <section className="mt-8">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <h2 className="sig-serif text-xl">文章管理</h2>
            <p className="text-xs text-muted-foreground">共 {formatNumber(articleTotal)} 篇</p>
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              setArticleKeyword(articleKeywordDraft);
              setArticlePage(1);
            }}
            className="mt-4 flex flex-wrap items-center gap-3"
          >
            <input
              value={articleKeywordDraft}
              onChange={(event) => setArticleKeywordDraft(event.target.value)}
              placeholder="搜索标题或摘要"
              aria-label="搜索文章"
              className="h-10 w-full min-w-0 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary md:w-56"
            />
            <select
              value={articleFilter}
              onChange={(event) => {
                setArticleFilter(event.target.value as AdminArticleFilter);
                setArticlePage(1);
              }}
              aria-label="按状态筛选"
              className="h-10 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
            >
              {filterOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              value={articleCategory}
              onChange={(event) => {
                setArticleCategory(event.target.value);
                setArticlePage(1);
              }}
              aria-label="按分类筛选"
              className="h-10 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
            >
              <option value="">全部分类</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
            <button type="submit" className="sig-btn sig-btn-ghost">
              筛选
            </button>
          </form>

          <div className={tableShell}>
            <table className="w-full min-w-max text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className={headCell}>标题</th>
                  <th className={headCell}>作者</th>
                  <th className={headCell}>分类</th>
                  <th className={headCell}>状态</th>
                  <th className={headCell}>创建时间</th>
                  <th className={headCell}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {articleLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      加载中…
                    </td>
                  </tr>
                ) : articles.length ? (
                  articles.map((article) => (
                    <tr key={article.id}>
                      <td className="max-w-[20rem] truncate px-4 py-3">
                        <Link to={`/articles/${article.id}`} className="hover:text-primary">
                          {article.title}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {article.author_name || '佚名'}
                      </td>
                      <td className={cell + ' text-muted-foreground'}>{article.category_name ?? '未分类'}</td>
                      <td className={cell}>
                        {article.is_removed ? (
                          <span className="sig-chip">已下架</span>
                        ) : article.status === 'draft' ? (
                          <span className="sig-chip">草稿</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">已发布</span>
                        )}
                      </td>
                      <td className="sig-index whitespace-nowrap px-4 py-3">
                        {formatDate(article.created_at)}
                      </td>
                      <td className={cell}>
                        <button
                          type="button"
                          onClick={() => toggleRemoved(article)}
                          disabled={articleBusyId === article.id}
                          className="text-xs text-primary underline-offset-4 hover:underline disabled:opacity-40"
                        >
                          {article.is_removed ? '恢复展示' : '下架'}
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      当前筛选下没有文章
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {articlePages > 1 ? (
            <div className="mt-5 flex items-center justify-between border-t border-border pt-5">
              <button
                type="button"
                onClick={() => setArticlePage((current) => Math.max(current - 1, 1))}
                disabled={articlePage <= 1}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                上一页
              </button>
              <span className="sig-index">
                {articlePage} / {articlePages}
              </span>
              <button
                type="button"
                onClick={() => setArticlePage((current) => Math.min(current + 1, articlePages))}
                disabled={articlePage >= articlePages}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'comments' ? (
        <section className="mt-8">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <h2 className="sig-serif text-xl">评论管理</h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setCommentKeyword(commentKeywordDraft);
                setCommentPage(1);
              }}
              className="flex items-center gap-2"
            >
              <input
                value={commentKeywordDraft}
                onChange={(event) => setCommentKeywordDraft(event.target.value)}
                placeholder="按评论内容搜索"
                aria-label="搜索评论"
                className="h-10 w-full min-w-0 rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary md:w-56"
              />
              <button type="submit" className="sig-btn sig-btn-ghost shrink-0">
                搜索
              </button>
            </form>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">共 {formatNumber(commentTotal)} 条评论</p>

          <div className={tableShell}>
            <table className="w-full min-w-max text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className={headCell}>评论内容</th>
                  <th className={headCell}>作者</th>
                  <th className={headCell}>所属文章</th>
                  <th className={headCell}>时间</th>
                  <th className={headCell}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {commentLoading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      加载中…
                    </td>
                  </tr>
                ) : comments.length ? (
                  comments.map((comment) => (
                    <tr key={comment.id}>
                      <td className="max-w-[24rem] px-4 py-3">
                        <span className="flex items-center gap-2">
                          <span className="truncate">{comment.content}</span>
                          {comment.is_hidden ? <span className="sig-chip shrink-0">已隐藏</span> : null}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{comment.author_name}</td>
                      <td className="max-w-[16rem] truncate px-4 py-3 text-muted-foreground">
                        <Link to={`/articles/${comment.article_id}`} className="hover:text-primary">
                          {comment.article_title}
                        </Link>
                      </td>
                      <td className="sig-index whitespace-nowrap px-4 py-3">{formatDateTime(comment.created_at)}</td>
                      <td className={cell}>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => toggleCommentHidden(comment)}
                            disabled={commentBusyId === comment.id}
                            className="text-xs text-primary underline-offset-4 hover:underline disabled:opacity-40"
                          >
                            {comment.is_hidden ? '恢复展示' : '隐藏'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingComment(comment)}
                            disabled={commentBusyId === comment.id}
                            className="text-xs text-destructive underline-offset-4 hover:underline disabled:opacity-40"
                          >
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      没有评论
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {commentPages > 1 ? (
            <div className="mt-5 flex items-center justify-between border-t border-border pt-5">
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

          <Dialog open={pendingComment !== null} onOpenChange={(open) => !open && setPendingComment(null)}>
            <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
              <DialogHeader>
                <DialogTitle className="sig-serif">删除这条评论？</DialogTitle>
              </DialogHeader>
              <p className="border border-border bg-muted px-3 py-2 text-sm leading-7 text-muted-foreground">
                {pendingComment?.content}
              </p>
              <p className="text-xs leading-6 text-muted-foreground">删除后无法恢复，文章的评论数会同步减少。</p>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setPendingComment(null)} className="sig-btn sig-btn-ghost">
                  取消
                </button>
                <button
                  type="button"
                  onClick={removeComment}
                  disabled={commentBusyId !== null}
                  className="sig-btn sig-btn-primary disabled:opacity-60"
                >
                  {commentBusyId ? '删除中…' : '确认删除'}
                </button>
              </div>
            </DialogContent>
          </Dialog>
        </section>
      ) : null}

      {tab === 'reports' ? (
        <section className="mt-8">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <h2 className="sig-serif text-xl">举报处理</h2>
            <p className="text-xs text-muted-foreground">共 {formatNumber(reportTotal)} 条</p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            {reportFilters.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => {
                  setReportFilter(item.value);
                  setReportPage(1);
                }}
                className={`text-sm ${
                  reportFilter === item.value
                    ? 'text-foreground underline decoration-accent decoration-2 underline-offset-4'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className={tableShell}>
            <table className="w-full min-w-max text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className={headCell}>被举报对象</th>
                  <th className={headCell}>原因</th>
                  <th className={headCell}>举报人</th>
                  <th className={headCell}>时间</th>
                  <th className={headCell}>状态</th>
                  <th className={headCell}>操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {reportLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      加载中…
                    </td>
                  </tr>
                ) : reports.length ? (
                  reports.map((report) => (
                    <tr key={report.id}>
                      <td className="max-w-[20rem] truncate px-4 py-3">
                        {report.target_url ? (
                          <Link to={report.target_url} className="hover:text-primary">
                            {report.target_title}
                          </Link>
                        ) : (
                          report.target_title
                        )}
                      </td>
                      <td className="max-w-[16rem] px-4 py-3 text-muted-foreground">
                        <span className="text-foreground">{report.reason}</span>
                        {report.detail ? <span className="block truncate text-xs">{report.detail}</span> : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{report.reporter_name || '—'}</td>
                      <td className="sig-index whitespace-nowrap px-4 py-3">{formatDateTime(report.created_at)}</td>
                      <td className={cell}>
                        {report.status === 'pending' ? (
                          <span className="sig-chip">待处理</span>
                        ) : report.status === 'resolved' ? (
                          <span className="text-xs text-muted-foreground">已处理</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">已忽略</span>
                        )}
                      </td>
                      <td className={cell}>
                        {report.status === 'pending' ? (
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() =>
                                handleReport(
                                  report,
                                  report.target_type === 'comment' ? 'hide_comment' : 'remove_article',
                                )
                              }
                              disabled={reportBusyId === report.id}
                              className="text-xs text-primary underline-offset-4 hover:underline disabled:opacity-40"
                            >
                              {report.target_type === 'comment' ? '隐藏评论' : '下架文章'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReport(report, 'dismiss')}
                              disabled={reportBusyId === report.id}
                              className="text-xs text-muted-foreground underline-offset-4 hover:underline disabled:opacity-40"
                            >
                              忽略
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {report.handled_at ? formatDate(report.handled_at) : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      当前筛选下没有举报
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {Math.max(Math.ceil(reportTotal / PAGE_SIZE), 1) > 1 ? (
            <div className="mt-5 flex items-center justify-between border-t border-border pt-5">
              <button
                type="button"
                onClick={() => setReportPage((current) => Math.max(current - 1, 1))}
                disabled={reportPage <= 1}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                上一页
              </button>
              <span className="sig-index">
                {reportPage} / {Math.max(Math.ceil(reportTotal / PAGE_SIZE), 1)}
              </span>
              <button
                type="button"
                onClick={() => setReportPage((current) => current + 1)}
                disabled={reportPage >= Math.ceil(reportTotal / PAGE_SIZE)}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'logs' ? (
        <section className="mt-8">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <h2 className="sig-serif text-xl">操作日志</h2>
            <p className="text-xs text-muted-foreground">共 {formatNumber(logTotal)} 条</p>
          </div>
          <p className="mt-3 text-xs leading-6 text-muted-foreground">
            记录管理员对用户、文章与评论的处置动作，包含操作者与时间，用于事后追溯。
          </p>

          <div className={tableShell}>
            <table className="w-full min-w-max text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className={headCell}>动作</th>
                  <th className={headCell}>对象</th>
                  <th className={headCell}>说明</th>
                  <th className={headCell}>操作者</th>
                  <th className={headCell}>时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logLoading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      加载中…
                    </td>
                  </tr>
                ) : logs.length ? (
                  logs.map((log) => (
                    <tr key={log.id}>
                      <td className="whitespace-nowrap px-4 py-3">{log.action}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {log.target_type || '—'}
                      </td>
                      <td className="max-w-[24rem] truncate px-4 py-3 text-muted-foreground">{log.detail || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{log.actor_name || '—'}</td>
                      <td className="sig-index whitespace-nowrap px-4 py-3">{formatDateTime(log.created_at)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      还没有日志记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {Math.max(Math.ceil(logTotal / PAGE_SIZE), 1) > 1 ? (
            <div className="mt-5 flex items-center justify-between border-t border-border pt-5">
              <button
                type="button"
                onClick={() => setLogPage((current) => Math.max(current - 1, 1))}
                disabled={logPage <= 1}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                上一页
              </button>
              <span className="sig-index">
                {logPage} / {Math.max(Math.ceil(logTotal / PAGE_SIZE), 1)}
              </span>
              <button
                type="button"
                onClick={() => setLogPage((current) => current + 1)}
                disabled={logPage >= Math.ceil(logTotal / PAGE_SIZE)}
                className="sig-btn sig-btn-ghost disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === 'categories' ? (
        <section className="mt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="sig-serif text-xl">分类管理</h2>
            <p className="text-xs text-muted-foreground">共 {categories.length} 个分类</p>
          </div>

          <form onSubmit={submitCategory} className="mt-4 flex flex-wrap items-end gap-3 border border-border bg-card p-4">
            <label className="min-w-0 flex-1">
              <span className="text-xs text-muted-foreground">分类名称</span>
              <input
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value)}
                placeholder="例如：读书笔记"
                className="mt-1 h-10 w-full rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </label>
            <label className="w-28">
              <span className="text-xs text-muted-foreground">排序</span>
              <input
                value={newSort}
                onChange={(event) => setNewSort(event.target.value)}
                inputMode="numeric"
                className="mt-1 h-10 w-full rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              />
            </label>
            <button type="submit" className="sig-btn sig-btn-primary">
              新增分类
            </button>
          </form>

          <div className="mt-5 border-t border-border">
            {categoryLoading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">加载中…</p>
            ) : categories.length ? (
              categories.map((category) => (
                <div
                  key={category.id}
                  className="flex flex-col gap-3 border-b border-border py-4 md:flex-row md:items-center md:justify-between"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {renameDraft?.id === category.id ? (
                      <input
                        value={renameDraft.name}
                        onChange={(event) => setRenameDraft({ id: category.id, name: event.target.value })}
                        className="h-10 w-full max-w-xs rounded-sm border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                      />
                    ) : (
                      <p className="sig-serif truncate text-base">{category.name}</p>
                    )}
                    <span className="sig-index shrink-0">{formatNumber(category.article_count)} 篇</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-4">
                    {renameDraft?.id === category.id ? (
                      <>
                        <button
                          type="button"
                          onClick={saveRename}
                          disabled={categoryBusyId === category.id}
                          className="text-xs text-primary underline-offset-4 hover:underline disabled:opacity-40"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenameDraft(null)}
                          className="text-xs text-muted-foreground underline-offset-4 hover:underline"
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRenameDraft({ id: category.id, name: category.name })}
                        className="text-xs text-primary underline-offset-4 hover:underline"
                      >
                        改名
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeCategory(category)}
                      disabled={categoryBusyId === category.id}
                      className="text-xs text-destructive underline-offset-4 hover:underline disabled:opacity-40"
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">还没有分类，先在上方新增一个。</p>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}

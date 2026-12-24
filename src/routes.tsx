import { lazy, Suspense, type ReactNode } from 'react';
import NotFound from './pages/NotFound';

// 页面按路由懒加载：首屏只加载当前页面，其余页面按需拉取
const HomePage = lazy(() => import('./pages/HomePage'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const ArticleListPage = lazy(() => import('./pages/ArticleListPage'));
const ArticleDetailPage = lazy(() => import('./pages/ArticleDetailPage'));
const ArticleEditorPage = lazy(() => import('./pages/ArticleEditorPage'));
const SearchPage = lazy(() => import('./pages/SearchPage'));
const TopicsPage = lazy(() => import('./pages/TopicsPage'));
const CategoryPage = lazy(() => import('./pages/CategoryPage'));
const TagPage = lazy(() => import('./pages/TagPage'));
const AuthorPage = lazy(() => import('./pages/AuthorPage'));
const AiAssistantPage = lazy(() => import('./pages/AiAssistantPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const FavoritesPage = lazy(() => import('./pages/FavoritesPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const ImportPage = lazy(() => import('./pages/ImportPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const WikiPage = lazy(() => import('./pages/WikiPage'));

function PageFallback() {
  return (
    <div className="px-6 py-16 md:px-14" role="status" aria-label="页面加载中">
      <div className="h-6 w-1/4 animate-pulse bg-muted" />
      <div className="mt-5 h-9 w-2/3 animate-pulse bg-muted" />
      <div className="mt-8 h-64 animate-pulse bg-muted" />
    </div>
  );
}

const page = (node: ReactNode) => <Suspense fallback={<PageFallback />}>{node}</Suspense>;

export interface RouteConfig {
  name: string;
  path: string;
  element: ReactNode;
  children?: RouteConfig[];
  visible?: boolean;
  /** Allows anonymous access to this page. Child pages declare their own access. */
  public?: boolean;
}

export const routes: RouteConfig[] = [
  {
    name: '首页',
    path: '/',
    element: page(<HomePage />),
    public: true,
  },
  {
    name: '登录 / 注册',
    path: '/login',
    element: page(<AuthPage />),
    public: true,
  },
  {
    name: '文章列表',
    path: '/articles',
    element: page(<ArticleListPage />),
    public: true,
  },
  {
    name: '文章详情',
    path: '/articles/:id',
    element: page(<ArticleDetailPage />),
    public: true,
  },
  {
    name: '搜索',
    path: '/search',
    element: page(<SearchPage />),
    public: true,
  },
  {
    name: '分类与标签',
    path: '/topics',
    element: page(<TopicsPage />),
    public: true,
  },
  {
    name: '分类',
    path: '/categories/:id',
    element: page(<CategoryPage />),
    public: true,
  },
  {
    name: '标签',
    path: '/tags/:id',
    element: page(<TagPage />),
    public: true,
  },
  {
    name: '作者主页',
    path: '/authors/:id',
    element: page(<AuthorPage />),
    public: true,
  },
  {
    name: '双向链接',
    path: '/wiki/:title',
    element: page(<WikiPage />),
    public: true,
  },
  {
    name: '智能问答',
    path: '/ai',
    element: page(<AiAssistantPage />),
    public: true,
  },
  {
    name: 'AI 配置',
    path: '/settings',
    element: page(<SettingsPage />),
    public: true,
    visible: false,
  },
  {
    name: '导入导出',
    path: '/import',
    element: page(<ImportPage />),
  },
  {
    name: '通知中心',
    path: '/notifications',
    element: page(<NotificationsPage />),
  },
  {
    name: '写文章',
    path: '/editor/new',
    element: page(<ArticleEditorPage />),
  },
  {
    name: '编辑文章',
    path: '/editor/:id',
    element: page(<ArticleEditorPage />),
  },
  {
    name: '我的收藏',
    path: '/favorites',
    element: page(<FavoritesPage />),
  },
  {
    name: '个人主页',
    path: '/profile',
    element: page(<ProfilePage />),
  },
  {
    name: '管理员后台',
    path: '/admin',
    element: page(<AdminPage />),
  },
  {
    name: '页面未找到',
    path: '*',
    element: <NotFound />,
    public: true,
    visible: false,
  },
];

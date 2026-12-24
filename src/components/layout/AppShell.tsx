import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, Search } from 'lucide-react';
import { CommandPalette } from '@/components/common/CommandPalette';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useAuth } from '@/contexts/AuthContext';

interface NavItem {
  to: string;
  label: string;
}

const browseItems: NavItem[] = [
  { to: '/', label: '首页' },
  { to: '/articles', label: '文章列表' },
  { to: '/topics', label: '分类与标签' },
  { to: '/search', label: '搜索文章' },
  { to: '/ai', label: '智能问答' },
];

const mineItems: NavItem[] = [
  { to: '/notifications', label: '通知中心' },
  { to: '/favorites', label: '我的收藏' },
  { to: '/import', label: '导入与导出' },
  { to: '/profile', label: '个人主页' },
];

// 桌面客户端的窗口没有地址栏，配置页必须给一个可见入口
const desktopItems: NavItem[] =
  typeof window !== 'undefined' && window.khDesktop ? [{ to: '/settings', label: 'AI 配置' }] : [];

function navClass(current: boolean): string {
  return current ? 'sig-nav is-current' : 'sig-nav';
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, profile, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isAdmin = profile?.role === 'admin';
  const isLoggedIn = Boolean(user);
  const isActive = (path: string) =>
    location.pathname === path || (path !== '/' && location.pathname.startsWith(`${path}/`));
  const mine = [
    ...(isAdmin ? [...mineItems, { to: '/admin', label: '管理员后台' }] : mineItems),
    ...desktopItems,
  ];

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const writePath = isLoggedIn ? '/editor/new' : '/login';

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-72 flex-col border-r border-border bg-card md:flex">
        <div className="flex h-full flex-col px-7 py-8">
          <Link to="/" className="flex items-center gap-3">
            <span className="sig-mark" aria-hidden="true" />
            <span className="sig-serif text-xl leading-none">KnowledgeHub</span>
          </Link>
          <p className="mt-3 text-xs tracking-[0.18em] text-muted-foreground">个人知识管理平台</p>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}
            className="mt-5 flex items-center gap-2 border border-border bg-background px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">搜索文章或跳转</span>
            <kbd className="shrink-0 border border-border px-1.5 py-0.5 text-[10px]">⌘K</kbd>
          </button>

          <nav className="mt-6 flex-1 overflow-y-auto" aria-label="主导航">
            <p className="text-xs text-muted-foreground">浏览</p>
            <ul className="mt-2 space-y-0.5">
              {browseItems.map((item) => (
                <li key={item.to}>
                  <Link to={item.to} className={navClass(isActive(item.to))}>
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>

            <p className="mt-7 text-xs text-muted-foreground">我的</p>
            <ul className="mt-2 space-y-0.5">
              {mine.map((item) => (
                <li key={item.to}>
                  <Link
                    to={isLoggedIn ? item.to : '/login'}
                    className={navClass(isLoggedIn && location.pathname === item.to)}
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="mt-6 border-t border-border pt-5">
            <Link to={writePath} className="sig-btn sig-btn-primary w-full">
              开始写作
            </Link>
            {isLoggedIn ? (
              <div className="mt-5 flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm text-secondary-foreground">
                  {(profile?.username ?? '记').slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm leading-tight">{profile?.username ?? '已登录'}</p>
                  <p className="text-xs text-muted-foreground">{isAdmin ? '管理员' : '普通用户'}</p>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  退出
                </button>
              </div>
            ) : (
              <div className="mt-5 flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">未登录，仅可阅读</p>
                <Link to="/login" className="text-xs text-primary underline-offset-4 hover:underline">
                  登录 / 注册
                </Link>
              </div>
            )}
          </div>
        </div>
      </aside>

      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-card px-4 py-3 md:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="打开导航菜单"
          className="flex h-10 w-10 shrink-0 items-center justify-center border border-border text-foreground"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>
        <Link to="/" className="flex min-w-0 flex-1 items-center gap-2">
          <span className="sig-mark h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="sig-serif truncate text-base leading-none">KnowledgeHub</span>
        </Link>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}
          aria-label="搜索"
          className="flex h-10 w-10 shrink-0 items-center justify-center border border-border text-foreground"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
        </button>
        <Link to={writePath} className="shrink-0 text-xs text-primary underline-offset-4">
          写文章
        </Link>
      </div>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="left" className="w-72 max-w-[82vw] bg-card p-0">
          <div className="flex h-full flex-col px-6 py-7">
            <SheetHeader className="p-0 text-left">
              <SheetTitle className="sig-serif flex items-center gap-3 text-lg">
                <span className="sig-mark" aria-hidden="true" />
                KnowledgeHub
              </SheetTitle>
            </SheetHeader>
            <p className="mt-2 text-xs tracking-[0.18em] text-muted-foreground">个人知识管理平台</p>

            <nav className="mt-7 flex-1 overflow-y-auto" aria-label="移动端导航">
              <p className="text-xs text-muted-foreground">浏览</p>
              <ul className="mt-2 space-y-0.5">
                {browseItems.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      onClick={() => setDrawerOpen(false)}
                      className={navClass(isActive(item.to))}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>

              <p className="mt-7 text-xs text-muted-foreground">我的</p>
              <ul className="mt-2 space-y-0.5">
                {mine.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={isLoggedIn ? item.to : '/login'}
                      onClick={() => setDrawerOpen(false)}
                      className={navClass(isLoggedIn && location.pathname === item.to)}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="mt-6 border-t border-border pt-5">
              <Link
                to={writePath}
                onClick={() => setDrawerOpen(false)}
                className="sig-btn sig-btn-primary w-full"
              >
                开始写作
              </Link>
              {isLoggedIn ? (
                <div className="mt-4 flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm text-secondary-foreground">
                    {(profile?.username ?? '记').slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm leading-tight">{profile?.username ?? '已登录'}</p>
                    <p className="text-xs text-muted-foreground">{isAdmin ? '管理员' : '普通用户'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setDrawerOpen(false);
                      await handleLogout();
                    }}
                    className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    退出
                  </button>
                </div>
              ) : (
                <div className="mt-4 flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">未登录，仅可阅读</p>
                  <Link
                    to="/login"
                    onClick={() => setDrawerOpen(false)}
                    className="text-xs text-primary underline-offset-4 hover:underline"
                  >
                    登录 / 注册
                  </Link>
                </div>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <CommandPalette />

      <main className="md:pl-72">{children}</main>
    </div>
  );
}

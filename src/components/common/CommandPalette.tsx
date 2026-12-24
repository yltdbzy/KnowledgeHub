import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { listArticles } from '@/services/api';
import type { ArticleListItem } from '@/types/types';

interface PaletteCommand {
  id: string;
  label: string;
  hint: string;
  to: string;
  keywords?: string;
}

type Entry =
  | { kind: 'command'; id: string; label: string; hint: string; to: string }
  | { kind: 'article'; id: string; label: string; hint: string; to: string };

/**
 * 命令面板：⌘K / Ctrl+K 打开，可直接搜文章或跳转页面。
 * 不依赖任何后端接口之外的能力，搜索复用 listArticles。
 */
export function CommandPalette() {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const commands = useMemo<PaletteCommand[]>(() => {
    const base: PaletteCommand[] = [
      { id: 'home', label: '首页', hint: '总览与最新文章', to: '/', keywords: 'home index' },
      { id: 'articles', label: '文章列表', hint: '浏览全部已发布文章', to: '/articles', keywords: 'list' },
      { id: 'topics', label: '分类与标签', hint: '按目录浏览', to: '/topics', keywords: 'category tag' },
      { id: 'search', label: '搜索文章', hint: '关键词与组合筛选', to: '/search', keywords: 'search' },
      { id: 'ai', label: '智能问答', hint: '基于知识库回答问题', to: '/ai', keywords: 'ai rag' },
      { id: 'import', label: '导入与导出', hint: '批量导入 Markdown、导出备份', to: '/import', keywords: 'markdown import export' },
    ];

    if (user) {
      base.push(
        { id: 'editor', label: '写新文章', hint: '打开编辑器', to: '/editor/new', keywords: 'write new' },
        { id: 'favorites', label: '我的收藏', hint: '收藏的文章', to: '/favorites', keywords: 'favorite' },
        { id: 'notifications', label: '通知中心', hint: '评论与回复提醒', to: '/notifications', keywords: 'notification' },
        { id: 'profile', label: '个人主页', hint: '我的文章与设置', to: '/profile', keywords: 'profile me' },
      );
    } else {
      base.push({ id: 'login', label: '登录 / 注册', hint: '进入账号', to: '/login', keywords: 'login signup' });
    }

    if (profile?.role === 'admin') {
      base.push({ id: 'admin', label: '管理员后台', hint: '用户、文章、举报与日志', to: '/admin', keywords: 'admin' });
    }

    return base;
  }, [profile?.role, user]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((current) => !current);
      }
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setArticles([]);
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const term = query.trim();
    if (!term) {
      setArticles([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      listArticles({ keyword: term, pageSize: 6 })
        .then((result) => {
          if (!cancelled) setArticles(result.items);
        })
        .catch(() => {
          if (!cancelled) setArticles([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  const filteredCommands = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return commands;
    return commands.filter(
      (item) => item.label.toLowerCase().includes(term) || (item.keywords ?? '').toLowerCase().includes(term),
    );
  }, [commands, query]);

  const entries = useMemo<Entry[]>(
    () => [
      ...filteredCommands.map((item) => ({ kind: 'command' as const, id: item.id, label: item.label, hint: item.hint, to: item.to })),
      ...articles.map((item) => ({
        kind: 'article' as const,
        id: item.id,
        label: item.title,
        hint: item.author_name || '佚名',
        to: `/articles/${item.id}`,
      })),
    ],
    [articles, filteredCommands],
  );

  useEffect(() => {
    setActive(0);
  }, [query]);

  const go = (to: string) => {
    setOpen(false);
    navigate(to);
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => Math.min(current + 1, Math.max(entries.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const entry = entries[active];
      if (entry) go(entry.to);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-foreground/30 px-4 pt-[10vh] backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="命令面板"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-xl border border-border bg-card shadow-2xl">
        <div className="flex items-center gap-3 border-b border-border px-4">
          <span className="sig-index shrink-0">⌘K</span>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="搜索文章标题、摘要、正文，或跳转页面…"
            className="h-12 w-full min-w-0 border-0 bg-transparent text-base outline-none"
            aria-label="命令面板输入框"
          />
          {loading ? <span className="shrink-0 text-xs text-muted-foreground">检索中…</span> : null}
        </div>

        <div className="max-h-[52vh] overflow-y-auto py-2">
          {filteredCommands.length ? (
            <div>
              <p className="px-4 py-2 text-xs tracking-[0.14em] text-muted-foreground">跳转</p>
              {filteredCommands.map((item) => {
                const entryIndex = entries.findIndex((entry) => entry.kind === 'command' && entry.id === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setActive(entryIndex)}
                    onClick={() => go(item.to)}
                    className={`flex w-full items-baseline justify-between gap-4 px-4 py-2.5 text-left text-sm ${
                      entryIndex === active ? 'bg-secondary text-foreground' : 'text-foreground/80'
                    }`}
                  >
                    <span className="min-w-0 truncate">{item.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{item.hint}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {articles.length ? (
            <div>
              <p className="px-4 py-2 text-xs tracking-[0.14em] text-muted-foreground">文章</p>
              {articles.map((article) => {
                const entryIndex = entries.findIndex((entry) => entry.kind === 'article' && entry.id === article.id);
                return (
                  <button
                    key={article.id}
                    type="button"
                    onMouseEnter={() => setActive(entryIndex)}
                    onClick={() => go(`/articles/${article.id}`)}
                    className={`flex w-full items-baseline justify-between gap-4 px-4 py-2.5 text-left text-sm ${
                      entryIndex === active ? 'bg-secondary text-foreground' : 'text-foreground/80'
                    }`}
                  >
                    <span className="min-w-0 truncate">{article.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{article.author_name || '佚名'}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {!entries.length ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {loading ? '检索中…' : '没有匹配结果，换个关键词试试。'}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-border px-4 py-2.5 text-[11px] text-muted-foreground">
          <span>↑↓ 选择 · Enter 打开 · Esc 关闭</span>
          <button type="button" onClick={() => setOpen(false)} className="underline-offset-4 hover:underline">
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

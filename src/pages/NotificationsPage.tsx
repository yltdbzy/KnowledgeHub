import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import PageMeta from '@/components/common/PageMeta';
import { EmptyState } from '@/components/common/EmptyState';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime } from '@/lib/format';
import { getMyNotifications } from '@/services/api';
import type { NotificationItem } from '@/types/types';

const SEEN_KEY_PREFIX = 'knowledgehub:notifications:seen-at';

/** 已读时间按账号隔离：同一浏览器切换账号互不影响 */
function seenKey(userId?: string | null): string {
  return `${SEEN_KEY_PREFIX}:${userId ?? 'guest'}`;
}

export default function NotificationsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [seenAt, setSeenAt] = useState<string>('');

  useEffect(() => {
    if (!user) {
      setSeenAt('');
      return;
    }
    try {
      setSeenAt(window.localStorage.getItem(seenKey(user.id)) ?? '');
    } catch {
      setSeenAt('');
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    setError(null);

    getMyNotifications(user.id)
      .then((list) => {
        if (active) setItems(list);
      })
      .catch((err) => {
        console.error('加载通知失败:', err);
        if (active) setError('通知加载失败，请确认已执行最新数据库迁移。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user]);

  const unread = useMemo(
    () => items.filter((item) => !seenAt || item.created_at > seenAt).length,
    [items, seenAt],
  );

  const markSeen = () => {
    const now = new Date().toISOString();
    window.localStorage.setItem(seenKey(user?.id), now);
    setSeenAt(now);
  };

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta title="通知中心 · KnowledgeHub" description="我的文章收到的新评论与回复" />
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div className="min-w-0">
          <p className="sig-index">NOTIFICATIONS</p>
          <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">通知中心</h1>
          <p className="mt-3 max-w-[42em] text-sm leading-7 text-muted-foreground text-pretty">
            汇总「我的文章收到的新评论」和「别人对我评论的回复」。通知只记录最近 30 条，已读状态保存在本机浏览器。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          <span className="sig-index">{unread ? `${unread} 条未读` : '全部已读'}</span>
          <button type="button" onClick={markSeen} className="sig-btn sig-btn-ghost" disabled={!unread}>
            标记全部已读
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-6 border border-border bg-card px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="mt-8 space-y-3">
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-20 animate-pulse bg-muted" />
          ))}
        </div>
      ) : items.length ? (
        <ul className="mt-8 divide-y divide-border border-y border-border">
          {items.map((item) => {
            const isUnread = !seenAt || item.created_at > seenAt;
            return (
              <li key={`${item.kind}-${item.id}`} className="py-5">
                <div className="flex flex-wrap items-baseline gap-3 text-xs text-muted-foreground">
                  <span className={`sig-chip ${isUnread ? 'border-primary text-primary' : ''}`}>
                    {item.kind === 'comment' ? '新评论' : '新回复'}
                  </span>
                  <span className="text-sm text-foreground">{item.author_name}</span>
                  <span className="sig-index">{formatDateTime(item.created_at)}</span>
                </div>
                <p className="mt-2 line-clamp-2 text-sm leading-7 text-muted-foreground">{item.content}</p>
                <Link
                  to={`/articles/${item.article_id}`}
                  className="mt-2 inline-block text-xs text-primary underline-offset-4 hover:underline"
                >
                  来自《{item.article_title}》 →
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          index="NO NOTIFICATIONS"
          title="暂时没有新通知"
          description="当读者评论你的文章、或回复你的评论时，会出现在这里。"
        >
          <Link to="/articles" className="sig-btn sig-btn-ghost">
            去看看文章
          </Link>
        </EmptyState>
      )}
    </div>
  );
}

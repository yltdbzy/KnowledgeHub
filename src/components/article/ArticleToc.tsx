import { useEffect, useState } from 'react';
import type { TocItem } from '@/lib/toc';

/** 文章目录：滚动时高亮当前章节，点击平滑跳转 */
export function ArticleToc({ items, compact = false }: { items: TocItem[]; compact?: boolean }) {
  const [activeId, setActiveId] = useState(items[0]?.id ?? '');

  useEffect(() => {
    if (!items.length) return;
    const elements = items
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => Boolean(element));
    if (!elements.length) return;

    const observer = new IntersectionObserver(
      (records) => {
        const visible = records
          .filter((record) => record.isIntersecting)
          .sort((left, right) => left.boundingClientRect.top - right.boundingClientRect.top)[0];
        if (visible?.target.id) setActiveId(visible.target.id);
      },
      { rootMargin: '-88px 0px -65% 0px', threshold: [0, 1] },
    );

    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [items]);

  if (!items.length) return null;

  return (
    <nav aria-label="文章目录" className={compact ? '' : 'sticky top-24'}>
      <p className="text-xs tracking-[0.14em] text-muted-foreground">目录</p>
      <ul className="mt-3 space-y-1.5 border-l border-border">
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className={`block border-l-2 py-1 pr-2 text-sm leading-6 transition-colors ${
                item.id === activeId
                  ? 'border-accent pl-3 text-foreground'
                  : 'border-transparent pl-3 text-muted-foreground hover:text-foreground'
              }`}
              style={{ paddingLeft: item.level >= 3 ? '1.6rem' : undefined }}
            >
              {item.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

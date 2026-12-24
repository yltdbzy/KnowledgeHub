import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageMeta from '@/components/common/PageMeta';
import { formatNumber } from '@/lib/format';
import { getCategoryStats, getTagStats } from '@/services/api';
import type { CategoryStat, TagStat } from '@/types/types';

export default function TopicsPage() {
  const [categories, setCategories] = useState<CategoryStat[]>([]);
  const [tags, setTags] = useState<TagStat[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([getCategoryStats(), getTagStats(80)])
      .then(([categoryStats, tagStats]) => {
        setCategories(categoryStats);
        setTags(tagStats);
      })
      .catch((error) => console.error('加载目录失败:', error))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta title="分类与标签 · KnowledgeHub" description="按分类与标签浏览 KnowledgeHub 的知识条目" />
      <div className="border-b border-border pb-5">
        <p className="sig-index">CATALOG</p>
        <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">分类与标签</h1>
        <p className="mt-3 max-w-[42em] text-sm leading-7 text-muted-foreground text-pretty">
          分类回答“这段知识属于哪一章”，标签回答“它还和什么相关”。一篇文章只归一个分类，可以带多个标签。
        </p>
      </div>

      <div className="mt-10 grid gap-12 md:grid-cols-2 md:gap-16">
        <section className="min-w-0">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="sig-serif text-xl">分类目录</h2>
            <p className="text-xs text-muted-foreground">共 {categories.length} 个</p>
          </div>
          {loading ? (
            <div className="mt-4 space-y-3">
              {[0, 1, 2, 3].map((item) => (
                <div key={item} className="h-12 animate-pulse bg-muted" />
              ))}
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-border border-y border-border">
              {categories.map((category, index) => (
                <li key={category.id}>
                  <Link
                    to={`/categories/${category.id}`}
                    className="group flex items-baseline gap-4 py-4 hover:text-primary"
                  >
                    <span className="sig-index w-8 shrink-0">{String(index + 1).padStart(2, '0')}</span>
                    <span className="sig-serif min-w-0 flex-1 truncate text-base">{category.name}</span>
                    <span className="sig-index shrink-0">{formatNumber(category.article_count)} 篇</span>
                  </Link>
                </li>
              ))}
              {!categories.length ? <li className="py-8 text-sm text-muted-foreground">还没有分类。</li> : null}
            </ul>
          )}
        </section>

        <section className="min-w-0">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="sig-serif text-xl">标签索引</h2>
            <p className="text-xs text-muted-foreground">按引用次数排序</p>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {tags.length ? (
              tags.map((tag) => (
                <Link key={tag.id} to={`/tags/${tag.id}`} className="sig-chip">
                  {tag.name}
                  <span className="tabular-nums">{tag.article_count}</span>
                </Link>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">还没有标签。</p>
            )}
          </div>
          <div className="mt-8 border border-border bg-muted p-5 text-xs leading-6 text-muted-foreground">
            <p className="text-foreground">标签怎么用</p>
            <p className="mt-2">标签是跨分类的线索：同一主题分散在不同分类里时，用一个标签把它们串起来。</p>
            <p className="mt-2">写作时可在右侧栏直接新建标签，命名尽量短、可复用。</p>
          </div>
        </section>
      </div>
    </div>
  );
}

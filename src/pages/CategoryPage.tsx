import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArticleBrowser } from '@/components/article/ArticleBrowser';
import PageMeta from '@/components/common/PageMeta';
import { getCategoryStats } from '@/services/api';
import type { CategoryStat } from '@/types/types';

export default function CategoryPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [category, setCategory] = useState<CategoryStat | null>(null);

  useEffect(() => {
    getCategoryStats()
      .then((stats) => setCategory(stats.find((item) => item.id === id) ?? null))
      .catch((error) => console.error('加载分类失败:', error));
  }, [id]);

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta
        title={`${category?.name ?? '分类'} · KnowledgeHub`}
        description={`浏览分类「${category?.name ?? ''}」下的知识条目`}
      />
      <div className="border-b border-border pb-5">
        <Link to="/topics" className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          ← 全部分类
        </Link>
        <p className="sig-index mt-3">CATEGORY</p>
        <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">
          {category?.name ?? '分类'}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          该分类下共 {category?.article_count ?? 0} 篇已发布文章。
        </p>
      </div>

      <div className="mt-8">
        <ArticleBrowser key={id} initialCategoryId={id} showCategoryFilter={false} />
      </div>
    </div>
  );
}

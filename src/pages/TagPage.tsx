import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArticleBrowser } from '@/components/article/ArticleBrowser';
import PageMeta from '@/components/common/PageMeta';
import { getTagStats } from '@/services/api';
import type { TagStat } from '@/types/types';

export default function TagPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [tag, setTag] = useState<TagStat | null>(null);

  useEffect(() => {
    getTagStats(200)
      .then((stats) => setTag(stats.find((item) => item.id === id) ?? null))
      .catch((error) => console.error('加载标签失败:', error));
  }, [id]);

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <PageMeta
        title={`标签：${tag?.name ?? ''} · KnowledgeHub`}
        description={`浏览标签「${tag?.name ?? ''}」下的知识条目`}
      />
      <div className="border-b border-border pb-5">
        <Link to="/topics" className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          ← 全部标签
        </Link>
        <p className="sig-index mt-3">TAG</p>
        <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">
          #{tag?.name ?? '标签'}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">该标签下共 {tag?.article_count ?? 0} 篇已发布文章。</p>
      </div>

      <div className="mt-8">
        <ArticleBrowser key={id} initialTagId={id} showTagFilter={false} />
      </div>
    </div>
  );
}

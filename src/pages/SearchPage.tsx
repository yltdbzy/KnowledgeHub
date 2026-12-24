import { useSearchParams } from 'react-router-dom';
import { ArticleBrowser } from '@/components/article/ArticleBrowser';

export default function SearchPage() {
  const [params] = useSearchParams();
  const categoryId = params.get('category') ?? '';
  const tagId = params.get('tag') ?? '';
  const keyword = params.get('q') ?? '';

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <div className="border-b border-border pb-5">
        <p className="sig-index">SEARCH</p>
        <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">搜索文章</h1>
        <p className="mt-3 max-w-[40em] text-sm leading-7 text-muted-foreground text-pretty">
          按关键词检索标题、摘要与正文；也可以只用分类或标签筛选，再按发布时间排序、分页浏览。
        </p>
      </div>

      <div className="mt-8">
        <ArticleBrowser
          key={`${categoryId}-${tagId}-${keyword}`}
          initialCategoryId={categoryId}
          initialTagId={tagId}
          initialKeyword={keyword}
        />
      </div>
    </div>
  );
}

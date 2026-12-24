import { Link } from 'react-router-dom';
import { ArticleBrowser } from '@/components/article/ArticleBrowser';
import { useAuth } from '@/contexts/AuthContext';

export default function ArticleListPage() {
  const { user } = useAuth();

  return (
    <div className="px-6 py-10 md:px-14 md:py-16">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
        <div className="min-w-0">
          <p className="sig-index">ALL NOTES</p>
          <h1 className="sig-serif mt-2 text-balance text-[clamp(1.6rem,2.6vw,2.2rem)] leading-tight">文章列表</h1>
        </div>
        <Link to={user ? '/editor/new' : '/login'} className="sig-btn sig-btn-primary shrink-0">
          写新文章
        </Link>
      </div>

      <div className="mt-8">
        <ArticleBrowser />
      </div>
    </div>
  );
}

import { Link } from 'react-router-dom';
import PageMeta from '@/components/common/PageMeta';

export default function NotFound() {
  return (
    <>
      <PageMeta title="页面未找到 · KnowledgeHub" description="你访问的页面不存在或已被移动" />
      <div className="flex min-h-[70vh] flex-col items-center justify-center px-6 py-20 text-center md:px-14">
        <p className="sig-index">404 · NOT FOUND</p>
        <h1 className="sig-serif mt-4 text-balance text-2xl md:text-3xl">这一页被移出了书架</h1>
        <p className="mt-3 max-w-[32em] text-sm leading-7 text-muted-foreground text-pretty">
          链接可能已经失效，或者地址输入有误。可以从下面的入口重新开始。
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link to="/" className="sig-btn sig-btn-primary">
            回到首页
          </Link>
          <Link to="/articles" className="sig-btn sig-btn-ghost">
            浏览文章
          </Link>
          <Link to="/search" className="sig-btn sig-btn-ghost">
            去搜索
          </Link>
        </div>
      </div>
    </>
  );
}

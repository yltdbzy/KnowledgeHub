-- 修复：文章插入/更新守卫的列白名单缺少 cover_url
-- 问题：本文档新增的封面列会被 guard_insert_columns / guard_columns 重置为默认值（NULL），
--       导致「上传/填写封面 → 保存 → 详情页无封面」。
-- 触发于 2026-12-24 新项目联调冒烟测试。

drop trigger if exists _guard_insert on public.articles;
create trigger _guard_insert before insert on public.articles
  for each row execute function public.guard_insert_columns(
    'author_id', 'title', 'summary', 'content', 'status', 'category_id', 'cover_url'
  );

drop trigger if exists guard_columns on public.articles;
create trigger guard_columns before update on public.articles
  for each row execute function public.guard_columns(
    'title', 'summary', 'content', 'status', 'category_id', 'cover_url', 'updated_at'
  );

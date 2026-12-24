create index comments_user_idx on public.comments (user_id);

create or replace function public.increment_article_views(p_article_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'login required' using errcode = '42501';
  end if;

  update public.articles
  set view_count = view_count + 1
  where id = p_article_id and status = 'published' and not is_removed;

  if not found then
    raise exception 'article unavailable' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.increment_article_views(uuid) from public, anon;
grant execute on function public.increment_article_views(uuid) to authenticated;

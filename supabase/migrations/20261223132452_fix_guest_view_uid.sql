create or replace function public.track_article_view(p_article_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid;
  v_key text;
  v_new boolean;
begin
  if auth.role() = 'authenticated' then
    v_uid := auth.uid();
  end if;

  v_key := coalesce(v_uid::text, public.request_device_id());
  if v_key is null or length(v_key) < 8 then
    raise exception 'visitor identity required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.articles a
     where a.id = p_article_id and a.status = 'published' and not a.is_removed
  ) then
    raise exception 'article unavailable' using errcode = 'P0002';
  end if;

  if v_uid is null and not public.consume_device_quota(v_key, 'article-view', 120, 3600) then
    return;
  end if;

  insert into public.article_views (article_id, visitor_key, viewer_id)
  values (p_article_id, v_key, v_uid)
  on conflict (article_id, visitor_key) do update
    set viewed_at = now(), viewer_id = excluded.viewer_id
    where public.article_views.viewed_at < now() - interval '30 minutes'
  returning true into v_new;

  if v_new is true then
    update public.articles set view_count = view_count + 1 where id = p_article_id;
  end if;
end $$;
revoke all on function public.track_article_view(uuid) from public;
grant execute on function public.track_article_view(uuid) to anon, authenticated;

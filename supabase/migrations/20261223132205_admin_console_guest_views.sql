-- 账号状态
alter table public.profiles add column disabled boolean not null default false;

-- 设备标识与配额（游客浏览量去重与限流）
create function public.request_device_id() returns text language sql stable as $$
  select nullif(current_setting('request.headers', true)::json->>'x-device-id', '')
$$;

create table public.device_quota_log (
  id bigserial primary key,
  device_id text not null,
  kind text not null,
  created_at timestamptz not null default now()
);
create index device_quota_log_lookup on public.device_quota_log (device_id, kind, created_at desc);
alter table public.device_quota_log enable row level security;

create function public.consume_device_quota(
  p_device_id text, p_kind text, p_limit int, p_window_seconds int
) returns boolean language plpgsql security definer set search_path = public as $$
declare used int;
begin
  if p_device_id is null or length(p_device_id) < 8 or p_limit <= 0 or p_window_seconds <= 0 then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtext(p_device_id || ':' || p_kind));
  select count(*) into used from public.device_quota_log
   where device_id = p_device_id and kind = p_kind
     and created_at > now() - make_interval(secs => p_window_seconds);
  if used >= p_limit then
    return false;
  end if;
  insert into public.device_quota_log (device_id, kind) values (p_device_id, p_kind);
  delete from public.device_quota_log
   where device_id = p_device_id and kind = p_kind
     and created_at < now() - make_interval(secs => p_window_seconds * 2);
  return true;
end $$;
revoke all on function public.consume_device_quota(text, text, int, int) from public, anon, authenticated;

-- 浏览量：游客与登录用户共用，同一访客 30 分钟内去重
create table public.article_views (
  article_id uuid not null references public.articles(id) on delete cascade,
  visitor_key text not null,
  viewer_id uuid,
  viewed_at timestamptz not null default now(),
  primary key (article_id, visitor_key)
);
alter table public.article_views enable row level security;

create function public.track_article_view(p_article_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_key text;
  v_new boolean;
begin
  v_key := coalesce(auth.uid()::text, public.request_device_id());
  if v_key is null or length(v_key) < 8 then
    raise exception 'visitor identity required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.articles a
     where a.id = p_article_id and a.status = 'published' and not a.is_removed
  ) then
    raise exception 'article unavailable' using errcode = 'P0002';
  end if;

  if auth.uid() is null and not public.consume_device_quota(v_key, 'article-view', 120, 3600) then
    return;
  end if;

  insert into public.article_views (article_id, visitor_key, viewer_id)
  values (p_article_id, v_key, auth.uid())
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

-- 管理员：用户与文章
create function public.admin_set_user_role(p_user_id uuid, p_role public.user_role) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.get_user_role(auth.uid()) <> 'admin' then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'cannot change own role' using errcode = '42501';
  end if;
  update public.profiles set role = p_role, updated_at = now() where id = p_user_id;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
end $$;
revoke all on function public.admin_set_user_role(uuid, public.user_role) from public, anon;
grant execute on function public.admin_set_user_role(uuid, public.user_role) to authenticated;

create function public.admin_set_user_disabled(p_user_id uuid, p_disabled boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.get_user_role(auth.uid()) <> 'admin' then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'cannot disable own account' using errcode = '42501';
  end if;
  update public.profiles set disabled = p_disabled, updated_at = now() where id = p_user_id;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
end $$;
revoke all on function public.admin_set_user_disabled(uuid, boolean) from public, anon;
grant execute on function public.admin_set_user_disabled(uuid, boolean) to authenticated;

-- 管理员：分类管理
create policy "admins manage categories" on public.categories
  for all to authenticated
  using (public.get_user_role(auth.uid()) = 'admin')
  with check (public.get_user_role(auth.uid()) = 'admin');

-- 管理员：评论管理
create policy "admins read all comments" on public.comments
  for select to authenticated
  using (public.get_user_role(auth.uid()) = 'admin');

create policy "admins delete comments" on public.comments
  for delete to authenticated
  using (public.get_user_role(auth.uid()) = 'admin');

-- 用户可删除自己的评论
create policy "users delete own comments" on public.comments
  for delete to authenticated
  using (user_id = auth.uid());

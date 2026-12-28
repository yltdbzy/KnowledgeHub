-- UI-03：通知持久化。评论/回复写入时落一条通知，已读状态存库，跨设备一致
-- 幂等，可重复执行

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  article_id uuid references public.articles(id) on delete cascade,
  article_title text not null default '',
  comment_id uuid references public.comments(id) on delete cascade,
  actor_name text not null default '',
  kind text not null default 'comment' check (kind in ('comment', 'reply')),
  content_preview text not null default '',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;
create unique index if not exists notifications_comment_user_idx on public.notifications (comment_id, user_id);

alter table public.notifications enable row level security;
grant select, update on public.notifications to authenticated;
revoke insert, delete on public.notifications from authenticated, anon;

drop policy if exists "notifications readable by owner" on public.notifications;
create policy "notifications readable by owner" on public.notifications
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "notifications updatable by owner" on public.notifications;
create policy "notifications updatable by owner" on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 评论/回复写入时投递通知：作者给自己评论不通知，AI 点评（user_id 为空）也不通知
create or replace function public.notify_on_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
  v_title text;
  v_parent_author uuid;
  v_actor text := coalesce(nullif(new.author_name, ''), '读者');
  v_preview text := left(coalesce(new.content, ''), 140);
begin
  select author_id, coalesce(title, '') into v_author, v_title
  from public.articles where id = new.article_id;

  if v_author is not null and v_author <> coalesce(new.user_id, v_author) then
    insert into public.notifications (user_id, article_id, article_title, comment_id, actor_name, kind, content_preview)
    values (v_author, new.article_id, v_title, new.id, v_actor, 'comment', v_preview)
    on conflict (comment_id, user_id) do nothing;
  end if;

  if new.parent_id is not null then
    select user_id into v_parent_author from public.comments where id = new.parent_id;
    if v_parent_author is not null and v_parent_author <> coalesce(new.user_id, v_parent_author) then
      insert into public.notifications (user_id, article_id, article_title, comment_id, actor_name, kind, content_preview)
      values (v_parent_author, new.article_id, v_title, new.id, v_actor, 'reply', v_preview)
      on conflict (comment_id, user_id) do nothing;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists notify_on_comment on public.comments;
create trigger notify_on_comment after insert on public.comments
  for each row execute function public.notify_on_comment();

-- 标记已读：p_ids 为空表示全部
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer := 0;
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;

  update public.notifications
  set read_at = now()
  where user_id = v_uid
    and read_at is null
    and (p_ids is null or id = any(p_ids));

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.notification_unread_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from public.notifications
  where user_id = auth.uid() and read_at is null;
$$;

revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
revoke all on function public.notification_unread_count() from public, anon;
grant execute on function public.notification_unread_count() to authenticated;

-- 回填最近 30 天已有评论，避免上线后通知页空白（幂等）
insert into public.notifications (user_id, article_id, article_title, comment_id, actor_name, kind, content_preview, created_at)
select a.author_id, c.article_id, coalesce(a.title, ''), c.id,
       coalesce(nullif(c.author_name, ''), '读者'), 'comment', left(coalesce(c.content, ''), 140), c.created_at
from public.comments c
join public.articles a on a.id = c.article_id
where c.user_id is not null
  and a.author_id <> c.user_id
  and not c.is_hidden
  and c.created_at > now() - interval '30 days'
on conflict (comment_id, user_id) do nothing;

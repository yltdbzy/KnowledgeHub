-- KnowledgeHub 增量迁移（2026-12-24）：阶段 2~8 + 版本历史
-- 可在 Supabase / 秒哒 的 SQL Editor 整段执行；脚本可重复执行（幂等）。

begin;

-- ==== 来源：supabase/migrations/20261224100000_roadmap_phase2_to_8.sql ====
-- KnowledgeHub 阶段 2～8 补充迁移
-- 覆盖：文章封面、评论回复与隐藏、内容举报、管理员操作日志、平台统计、公开资料与作者列表
-- 执行方式：supabase db push，或把本文件内容贴到 Supabase SQL Editor 执行

-- ---------------------------------------------------------------------------
-- 1. 文章封面（阶段 3：封面图片）
-- ---------------------------------------------------------------------------
alter table public.articles add column if not exists cover_url text;

comment on column public.articles.cover_url is '封面图片地址，支持外链或 Supabase Storage 公共地址';

-- ---------------------------------------------------------------------------
-- 2. 评论回复（阶段 4：父子评论）与评论隐藏（阶段 4：内容审核）
-- ---------------------------------------------------------------------------
alter table public.comments add column if not exists parent_id uuid references public.comments(id) on delete cascade;
alter table public.comments add column if not exists is_hidden boolean not null default false;

create index if not exists comments_parent_idx on public.comments (parent_id, created_at asc);
create index if not exists comments_visible_idx on public.comments (article_id, created_at desc) where not is_hidden;

-- 允许写入 parent_id（原先只允许 article_id 与 content）
drop trigger if exists _guard_insert on public.comments;
create trigger _guard_insert before insert on public.comments
  for each row execute function public.guard_insert_columns('article_id', 'content', 'parent_id');

-- 回复必须指向同一篇文章下的评论，且最多两级
create or replace function public.validate_comment_parent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent public.comments%rowtype;
begin
  if new.parent_id is null then
    return new;
  end if;

  select * into v_parent from public.comments where id = new.parent_id;
  if not found then
    raise exception 'parent comment not found' using errcode = 'P0002';
  end if;
  if v_parent.article_id <> new.article_id then
    raise exception 'parent comment belongs to another article' using errcode = '22023';
  end if;
  if v_parent.parent_id is not null then
    raise exception 'only one level of reply is allowed' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_comment_parent on public.comments;
create trigger validate_comment_parent before insert on public.comments
  for each row execute function public.validate_comment_parent();

-- 被隐藏的评论对普通访客不可见，管理员仍可读取
drop policy if exists "comments on published articles readable by guests" on public.comments;
create policy "comments on published articles readable by guests" on public.comments
  for select to anon
  using (
    not comments.is_hidden
    and exists (
      select 1 from public.articles a
      where a.id = comments.article_id and a.status = 'published' and not a.is_removed
    )
  );

drop policy if exists "comments readable by users" on public.comments;
create policy "comments readable by users" on public.comments
  for select to authenticated
  using (
    public.get_user_role(auth.uid()) = 'admin'::public.user_role
    or (
      not comments.is_hidden
      and exists (
        select 1 from public.articles a
        where a.id = comments.article_id
          and ((a.status = 'published' and not a.is_removed) or a.author_id = auth.uid())
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 3. 内容举报（阶段 4：举报管理与内容审核）
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'report_target') then
    create type public.report_target as enum ('article', 'comment');
  end if;
  if not exists (select 1 from pg_type where typname = 'report_status') then
    create type public.report_status as enum ('pending', 'resolved', 'dismissed');
  end if;
end $$;

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reporter_name text not null default '',
  target_type public.report_target not null,
  target_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 40),
  detail text not null default '' check (char_length(detail) <= 500),
  status public.report_status not null default 'pending',
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);

create index if not exists reports_status_idx on public.reports (status, created_at desc);
create index if not exists reports_target_idx on public.reports (target_type, target_id);

alter table public.reports enable row level security;

drop policy if exists "reporters read own reports" on public.reports;
create policy "reporters read own reports" on public.reports
  for select to authenticated using (reporter_id = auth.uid());

drop policy if exists "admins read all reports" on public.reports;
create policy "admins read all reports" on public.reports
  for select to authenticated using (public.get_user_role(auth.uid()) = 'admin'::public.user_role);

create or replace function public.set_report_reporter()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.reporter_name := coalesce((select username from public.profiles where id = new.reporter_id), '');
  return new;
end;
$$;

drop trigger if exists set_report_reporter on public.reports;
create trigger set_report_reporter before insert on public.reports
  for each row execute function public.set_report_reporter();

-- 提交举报：登录用户对文章或评论举报一次，重复提交会刷新原因
create or replace function public.submit_report(
  p_target_type text,
  p_target_id uuid,
  p_reason text,
  p_detail text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type public.report_target;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_detail text := btrim(coalesce(p_detail, ''));
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  if p_target_type not in ('article', 'comment') then
    raise exception 'invalid target type' using errcode = '22023';
  end if;
  v_type := p_target_type::public.report_target;
  if v_reason = '' then
    raise exception 'reason required' using errcode = '22023';
  end if;

  if v_type = 'article' then
    if not exists (select 1 from public.articles where id = p_target_id and not is_removed) then
      raise exception 'article not found' using errcode = 'P0002';
    end if;
  else
    if not exists (select 1 from public.comments where id = p_target_id) then
      raise exception 'comment not found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.reports (reporter_id, target_type, target_id, reason, detail)
  values (auth.uid(), v_type, p_target_id, left(v_reason, 40), left(v_detail, 500))
  on conflict (reporter_id, target_type, target_id) do update
    set reason = excluded.reason,
        detail = excluded.detail,
        status = 'pending'::public.report_status,
        handled_by = null,
        handled_at = null,
        created_at = now()
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.submit_report(text, uuid, text, text) from public, anon;
grant execute on function public.submit_report(text, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. 管理员操作日志（阶段 4：操作日志）
-- ---------------------------------------------------------------------------
create table if not exists public.operation_logs (
  id bigserial primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text not null default '',
  action text not null,
  target_type text not null default '',
  target_id uuid,
  detail text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists operation_logs_created_idx on public.operation_logs (created_at desc);

alter table public.operation_logs enable row level security;

drop policy if exists "admins read operation logs" on public.operation_logs;
create policy "admins read operation logs" on public.operation_logs
  for select to authenticated using (public.get_user_role(auth.uid()) = 'admin'::public.user_role);

create or replace function public.write_operation_log(
  p_action text,
  p_target_type text,
  p_target_id uuid,
  p_detail text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.operation_logs (actor_id, actor_name, action, target_type, target_id, detail)
  values (
    auth.uid(),
    coalesce((select username from public.profiles where id = auth.uid()), 'system'),
    left(coalesce(p_action, ''), 60),
    left(coalesce(p_target_type, ''), 30),
    p_target_id,
    left(coalesce(p_detail, ''), 240)
  );
end;
$$;

revoke all on function public.write_operation_log(text, text, uuid, text) from public, anon, authenticated;

-- 带日志的管理员操作（替换原实现，行为保持一致）
create or replace function public.admin_set_user_role(p_user_id uuid, p_role public.user_role)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if public.get_user_role(auth.uid()) <> 'admin' then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'cannot change own role' using errcode = '42501';
  end if;
  update public.profiles set role = p_role, updated_at = now() where id = p_user_id
  returning username into v_name;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  perform public.write_operation_log('调整用户角色', 'user', p_user_id, coalesce(v_name, '') || ' → ' || p_role::text);
end;
$$;

create or replace function public.admin_set_user_disabled(p_user_id uuid, p_disabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if public.get_user_role(auth.uid()) <> 'admin' then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'cannot disable own account' using errcode = '42501';
  end if;
  update public.profiles set disabled = p_disabled, updated_at = now() where id = p_user_id
  returning username into v_name;
  if not found then
    raise exception 'user not found' using errcode = 'P0002';
  end if;
  perform public.write_operation_log(
    case when p_disabled then '禁用账号' else '启用账号' end,
    'user',
    p_user_id,
    coalesce(v_name, '')
  );
end;
$$;

create or replace function public.admin_set_article_removed(p_article_id uuid, p_removed boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text;
begin
  if public.get_user_role(auth.uid()) is distinct from 'admin'::public.user_role then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.articles set is_removed = p_removed where id = p_article_id
  returning title into v_title;
  if not found then
    raise exception 'article not found' using errcode = 'P0002';
  end if;
  perform public.write_operation_log(
    case when p_removed then '下架文章' else '恢复文章' end,
    'article',
    p_article_id,
    coalesce(v_title, '')
  );
end;
$$;

revoke all on function public.admin_set_article_removed(uuid, boolean) from public, anon;
grant execute on function public.admin_set_article_removed(uuid, boolean) to authenticated;

-- 可见性调整（评论隐藏）
create or replace function public.admin_set_comment_hidden(p_comment_id uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_content text;
begin
  if public.get_user_role(auth.uid()) is distinct from 'admin'::public.user_role then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.comments set is_hidden = p_hidden where id = p_comment_id
  returning content into v_content;
  if not found then
    raise exception 'comment not found' using errcode = 'P0002';
  end if;
  perform public.write_operation_log(
    case when p_hidden then '隐藏评论' else '恢复评论' end,
    'comment',
    p_comment_id,
    left(coalesce(v_content, ''), 60)
  );
end;
$$;

revoke all on function public.admin_set_comment_hidden(uuid, boolean) from public, anon;
grant execute on function public.admin_set_comment_hidden(uuid, boolean) to authenticated;

-- 处理举报：忽略 / 隐藏评论 / 下架文章
create or replace function public.admin_handle_report(p_report_id uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report public.reports%rowtype;
  v_label text;
begin
  if public.get_user_role(auth.uid()) is distinct from 'admin'::public.user_role then
    raise exception 'admin only' using errcode = '42501';
  end if;

  select * into v_report from public.reports where id = p_report_id;
  if not found then
    raise exception 'report not found' using errcode = 'P0002';
  end if;

  if p_action = 'dismiss' then
    update public.reports
      set status = 'dismissed', handled_by = auth.uid(), handled_at = now()
      where id = p_report_id;
    v_label := '忽略举报';
  elsif p_action = 'hide_comment' then
    if v_report.target_type <> 'comment' then
      raise exception 'report target is not a comment' using errcode = '22023';
    end if;
    update public.comments set is_hidden = true where id = v_report.target_id;
    update public.reports
      set status = 'resolved', handled_by = auth.uid(), handled_at = now()
      where id = p_report_id;
    v_label := '举报成立：隐藏评论';
  elsif p_action = 'remove_article' then
    if v_report.target_type <> 'article' then
      raise exception 'report target is not an article' using errcode = '22023';
    end if;
    update public.articles set is_removed = true where id = v_report.target_id;
    update public.reports
      set status = 'resolved', handled_by = auth.uid(), handled_at = now()
      where id = p_report_id;
    v_label := '举报成立：下架文章';
  else
    raise exception 'invalid action' using errcode = '22023';
  end if;

  perform public.write_operation_log(v_label, v_report.target_type::text, v_report.target_id, v_report.reason);
end;
$$;

revoke all on function public.admin_handle_report(uuid, text) from public, anon;
grant execute on function public.admin_handle_report(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. 平台统计与公开资料（阶段 5：数据统计 / 阶段 4：用户主页）
-- ---------------------------------------------------------------------------
create or replace function public.platform_overview()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'published', (select count(*) from public.articles where status = 'published' and not is_removed),
    'drafts', (select count(*) from public.articles where status = 'draft' and not is_removed),
    'comments', (select count(*) from public.comments where not is_hidden),
    'likes', (select count(*) from public.likes),
    'favorites', (select count(*) from public.favorites),
    'views', (select coalesce(sum(view_count), 0) from public.articles where status = 'published' and not is_removed),
    'pending_reports', (select count(*) from public.reports where status = 'pending')
  );
$$;

revoke all on function public.platform_overview() from public;
grant execute on function public.platform_overview() to anon, authenticated;

create or replace function public.public_profile(p_user_id uuid)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'id', p.id,
    'username', p.username,
    'bio', p.bio,
    'avatar_url', p.avatar_url,
    'role', p.role,
    'created_at', p.created_at
  )
  from public.profiles p
  where p.id = p_user_id and not p.disabled;
$$;

revoke all on function public.public_profile(uuid) from public;
grant execute on function public.public_profile(uuid) to anon, authenticated;

create or replace function public.list_public_authors(p_limit int default 100)
returns table (id uuid, username text, article_count integer)
language sql
security definer
set search_path = public
stable
as $$
  select p.id, p.username, count(a.id)::int as article_count
  from public.profiles p
  join public.articles a
    on a.author_id = p.id and a.status = 'published' and not a.is_removed
  where not p.disabled
  group by p.id, p.username
  having count(a.id) > 0
  order by count(a.id) desc, p.username
  limit greatest(coalesce(p_limit, 100), 1);
$$;

revoke all on function public.list_public_authors(int) from public;
grant execute on function public.list_public_authors(int) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. 封面存储桶（阶段 3：封面图片上传）
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

drop policy if exists "covers are publicly readable" on storage.objects;
create policy "covers are publicly readable" on storage.objects
  for select to anon, authenticated using (bucket_id = 'covers');

drop policy if exists "users upload their own covers" on storage.objects;
create policy "users upload their own covers" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users replace their own covers" on storage.objects;
create policy "users replace their own covers" on storage.objects
  for update to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users delete their own covers" on storage.objects;
create policy "users delete their own covers" on storage.objects
  for delete to authenticated
  using (bucket_id = 'covers' and (storage.foldername(name))[1] = auth.uid()::text);

-- ==== 来源：supabase/migrations/20261224120000_article_revisions.sql ====
-- 文章版本历史（阶段 3 增强）
-- 每次正文/标题/摘要/状态变更时自动留档；作者可查看并回滚，管理员可查看全部。

create table if not exists public.article_revisions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  editor_id uuid references public.profiles(id) on delete set null,
  editor_name text not null default '',
  title text not null,
  summary text not null default '',
  content text not null default '',
  status text not null default 'draft',
  created_at timestamptz not null default now()
);

create index if not exists article_revisions_article_idx
  on public.article_revisions (article_id, created_at desc);

alter table public.article_revisions enable row level security;

drop policy if exists "authors read own revisions" on public.article_revisions;
create policy "authors read own revisions" on public.article_revisions
  for select to authenticated
  using (
    public.get_user_role(auth.uid()) = 'admin'::public.user_role
    or exists (
      select 1 from public.articles a
      where a.id = article_revisions.article_id and a.author_id = auth.uid()
    )
  );

-- 写入只允许通过触发器（security definer），客户端不能伪造历史
create or replace function public.capture_article_revision()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if old.title is not distinct from new.title
     and old.summary is not distinct from new.summary
     and old.content is not distinct from new.content
     and old.status is not distinct from new.status then
    return new;
  end if;

  insert into public.article_revisions (article_id, editor_id, editor_name, title, summary, content, status)
  values (
    old.id,
    auth.uid(),
    coalesce((select username from public.profiles where id = auth.uid()), 'system'),
    old.title,
    old.summary,
    old.content,
    old.status
  );

  select count(*) into v_count from public.article_revisions where article_id = old.id;
  if v_count > 20 then
    delete from public.article_revisions
     where id in (
       select id from public.article_revisions
        where article_id = old.id
        order by created_at asc
        limit v_count - 20
     );
  end if;

  return new;
end;
$$;

drop trigger if exists capture_article_revision on public.articles;
create trigger capture_article_revision
  after update on public.articles
  for each row execute function public.capture_article_revision();

-- 回滚到某个历史版本（当前状态会先被自动留档，可再回滚）
create or replace function public.restore_article_revision(p_revision_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rev public.article_revisions%rowtype;
  v_author uuid;
begin
  select * into v_rev from public.article_revisions where id = p_revision_id;
  if not found then
    raise exception 'revision not found' using errcode = 'P0002';
  end if;

  select author_id into v_author from public.articles where id = v_rev.article_id;
  if v_author is null then
    raise exception 'article not found' using errcode = 'P0002';
  end if;
  if v_author <> auth.uid() and public.get_user_role(auth.uid()) is distinct from 'admin'::public.user_role then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  update public.articles
     set title = v_rev.title,
         summary = v_rev.summary,
         content = v_rev.content,
         status = v_rev.status,
         updated_at = now()
   where id = v_rev.article_id;
end;
$$;

revoke all on function public.restore_article_revision(uuid) from public, anon;
grant execute on function public.restore_article_revision(uuid) to authenticated;

-- 管理员可见的操作日志补充：回滚动作也记一条
create or replace function public.log_article_restore()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.get_user_role(auth.uid()) = 'admin'::public.user_role then
    perform public.write_operation_log('回滚文章版本', 'article', new.id, new.title);
  end if;
  return new;
end;
$$;

drop trigger if exists log_article_restore on public.article_revisions;
create trigger log_article_restore
  after insert on public.article_revisions
  for each row execute function public.log_article_restore();

commit;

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

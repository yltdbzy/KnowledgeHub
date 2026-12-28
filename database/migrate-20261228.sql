-- KnowledgeHub：2026-12-28 两条迁移合并（幂等，可整段粘贴执行）
-- 1) AI 点评：comments.is_ai / user_id 可空 / post_ai_comment

-- AI 自动点评：文章发布后由前端生成一段读者视角的点评，通过该函数以机器人身份写入评论
-- 机器人不需要 auth 账号：comments.user_id 放开可空，用 is_ai 标记来源

alter table public.comments alter column user_id drop not null;
alter table public.comments add column if not exists is_ai boolean not null default false;

create index if not exists comments_ai_idx on public.comments (article_id) where is_ai;

create or replace function public.post_ai_comment(p_article_id uuid, p_content text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_status text;
  v_removed boolean;
  v_text text := btrim(coalesce(p_content, ''));
  v_existing uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  if char_length(v_text) < 1 or char_length(v_text) > 1000 then
    raise exception 'invalid content length' using errcode = '22023';
  end if;

  select author_id, status::text, is_removed into v_author, v_status, v_removed
  from public.articles where id = p_article_id;

  if v_author is null then
    raise exception 'article not found' using errcode = 'P0002';
  end if;
  if v_author <> v_uid then
    raise exception 'only the author can request an ai review' using errcode = '42501';
  end if;
  if v_status <> 'published' or v_removed then
    raise exception 'article is not published' using errcode = '22023';
  end if;

  select id into v_existing from public.comments
  where article_id = p_article_id and is_ai
  limit 1;
  if v_existing is not null then
    return v_existing;
  end if;

  insert into public.comments (article_id, user_id, author_name, content, is_ai)
  values (p_article_id, null, 'AI 助手', v_text, true)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.post_ai_comment(uuid, text) from public, anon;
grant execute on function public.post_ai_comment(uuid, text) to authenticated;

-- 2) AI 点评运维：开关 / 删除函数 / 日配额 / 统计口径

-- 17 项改进配套：AI 点评开关、作者可删点评、AI 代理日配额、统计口径
-- 全部幂等，可重复执行

-- 1) 用户级开关：关掉后发布文章不再请求 AI 点评
alter table public.profiles add column if not exists ai_review_enabled boolean not null default true;

-- 2) 作者（或管理员）可以删掉自己文章下的 AI 点评
create or replace function public.delete_ai_comment(p_article_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_admin boolean;
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;

  select author_id into v_author from public.articles where id = p_article_id;
  if v_author is null then
    raise exception 'article not found' using errcode = 'P0002';
  end if;

  select role = 'admin' into v_admin from public.profiles where id = v_uid;
  if v_author <> v_uid and not coalesce(v_admin, false) then
    raise exception 'only the author can delete the ai review' using errcode = '42501';
  end if;

  delete from public.comments where article_id = p_article_id and is_ai;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.delete_ai_comment(uuid) from public, anon;
grant execute on function public.delete_ai_comment(uuid) to authenticated;

-- 3) AI 代理的每日配额（只有 Edge Function 通过 RPC 使用，不开放表访问）
create table if not exists public.ai_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null default ((now() at time zone 'utc')::date),
  calls integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from public, anon, authenticated;

create or replace function public.consume_ai_quota(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_calls integer;
  v_limit integer := greatest(coalesce(p_limit, 100), 1);
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;

  insert into public.ai_usage (user_id, day, calls)
  values (v_uid, (now() at time zone 'utc')::date, 1)
  on conflict (user_id, day) do update set calls = public.ai_usage.calls + 1, updated_at = now()
  returning calls into v_calls;

  if v_calls > v_limit then
    raise exception 'daily ai quota exceeded' using errcode = 'P0001' using hint = 'limit=' || v_limit;
  end if;

  return jsonb_build_object('calls', v_calls, 'limit', v_limit, 'remaining', greatest(v_limit - v_calls, 0));
end;
$$;

revoke all on function public.consume_ai_quota(integer) from public, anon;
grant execute on function public.consume_ai_quota(integer) to authenticated;

-- 4) 平台统计不再把 AI 点评算进「评论」，单列 ai_reviews，避免作者评论量虚高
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
    'comments', (select count(*) from public.comments where not is_hidden and not is_ai),
    'ai_reviews', (select count(*) from public.comments where not is_hidden and is_ai),
    'likes', (select count(*) from public.likes),
    'favorites', (select count(*) from public.favorites),
    'views', (select coalesce(sum(view_count), 0) from public.articles where status = 'published' and not is_removed),
    'pending_reports', (select count(*) from public.reports where status = 'pending')
  );
$$;

revoke all on function public.platform_overview() from public;
grant execute on function public.platform_overview() to anon, authenticated;

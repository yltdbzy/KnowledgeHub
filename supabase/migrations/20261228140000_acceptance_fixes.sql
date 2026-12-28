-- 验收报告（v9）P0/P1 修复：字段白名单、AI 点评唯一性、AI 作者名、禁用账号阻断、函数授权、标签事务
-- 全部幂等，可重复执行

-- 1) DB-01：profiles 可编辑白名单补上 ai_review_enabled，敏感字段仍然不可由本人修改
drop trigger if exists guard_columns on public.profiles;
create trigger guard_columns before update on public.profiles
  for each row execute function public.guard_columns('ai_review_enabled', 'bio', 'avatar_url', 'updated_at');

-- 2) DB-02：AI 点评每篇最多一条（先清理历史重复，再建唯一部分索引）
delete from public.comments c
using public.comments d
where c.is_ai and d.is_ai
  and c.article_id = d.article_id
  and (c.created_at, c.id) > (d.created_at, d.id);

drop index if exists public.comments_ai_idx;
create unique index if not exists comments_ai_unique_idx
  on public.comments (article_id) where is_ai;

-- 3) DB-02：并发插入撞唯一索引时返回已有记录，而不是报错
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
exception
  when unique_violation then
    select id into v_existing from public.comments
    where article_id = p_article_id and is_ai
    limit 1;
    return coalesce(v_existing, v_id);
end;
$$;

-- 4) DB-04 / AI-06：AI 评论固定署名，且客户端不能伪造 is_ai
create or replace function public.set_comment_author() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(new.is_ai, false) then
    if current_user in ('anon', 'authenticated') then
      raise exception 'ai comments are written by the system' using errcode = '42501';
    end if;
    new.author_name := 'AI 助手';
    return new;
  end if;

  new.author_name := coalesce((select username from public.profiles where id = new.user_id), '');
  return new;
end;
$$;

-- 5) SEC-01：禁用账号在数据库侧统一拒绝写入（服务端角色调用时 auth.uid() 为空，不受影响）
create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select not disabled from public.profiles where id = auth.uid()), false);
$$;

revoke all on function public.is_active_user() from public, anon;
grant execute on function public.is_active_user() to authenticated;

create or replace function public.block_disabled_writer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_active_user() then
    raise exception 'account disabled' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

do $$
declare
  target text;
begin
  foreach target in array array['articles', 'comments', 'likes', 'favorites', 'article_tags']
  loop
    execute format('drop trigger if exists block_disabled_writer on public.%I', target);
    execute format(
      'create trigger block_disabled_writer before insert or update or delete on public.%I
         for each row execute function public.block_disabled_writer()',
      target
    );
  end loop;
end $$;

-- 6) DB-06：get_user_role 不再对 anon / public 开放
revoke all on function public.get_user_role(uuid) from public, anon;
grant execute on function public.get_user_role(uuid) to authenticated;

-- 7) ART-01：标签替换放进一个事务，避免「先删后插失败导致标签清空」
create or replace function public.replace_article_tags(p_article_id uuid, p_tag_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_author uuid;
  v_admin boolean;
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
    raise exception 'only the author can manage tags' using errcode = '42501';
  end if;

  delete from public.article_tags where article_id = p_article_id;

  if p_tag_ids is not null and array_length(p_tag_ids, 1) is not null then
    insert into public.article_tags (article_id, tag_id)
    select p_article_id, candidate
    from unnest(p_tag_ids) as candidate
    where exists (select 1 from public.tags t where t.id = candidate)
    on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.replace_article_tags(uuid, uuid[]) from public, anon;
grant execute on function public.replace_article_tags(uuid, uuid[]) to authenticated;

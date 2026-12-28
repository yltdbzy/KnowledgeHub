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

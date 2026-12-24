-- KnowledgeHub 初始结构：用户资料、分类、标签、文章、互动
create type public.user_role as enum ('user', 'admin');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  phone text,
  username text not null unique,
  bio text not null default '',
  avatar_url text,
  role public.user_role not null default 'user',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create function public.get_user_role(uid uuid)
returns public.user_role
language sql
security definer
set search_path = public
as $$
  select role from public.profiles where id = uid;
$$;

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, phone, username, role)
  values (
    new.id,
    new.email,
    new.phone,
    coalesce(nullif(btrim(new.raw_user_meta_data->>'username'), ''), split_part(coalesce(new.email, ''), '@', 1)),
    'user'::public.user_role
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

create function public.username_taken(p_username text)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where username = btrim(p_username));
$$;

create function public.guard_columns() returns trigger
language plpgsql
set search_path = public
as $$
declare editable text[] := coalesce(tg_argv, '{}');
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;
  if current_user = 'authenticated' then
    if public.get_user_role(auth.uid()) = 'admin'::public.user_role then return new; end if;
  end if;
  if (to_jsonb(new) - editable) is distinct from (to_jsonb(old) - editable) then
    raise exception 'only % can be changed here', coalesce(nullif(array_to_string(editable, ', '), ''), 'nothing')
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create function public.guard_insert_columns() returns trigger
language plpgsql
set search_path = public
as $$
declare
  allowed text[] := coalesce(tg_argv, '{}');
  reset jsonb := '{}';
  c record;
  v jsonb;
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;
  if current_user = 'authenticated' then
    if public.get_user_role(auth.uid()) = 'admin'::public.user_role then return new; end if;
  end if;
  for c in
    select a.attname, pg_get_expr(d.adbin, d.adrelid) as def
    from pg_attribute a
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = tg_relid and a.attnum > 0 and not a.attisdropped
      and a.attidentity = '' and a.attgenerated = '' and a.attname <> all (allowed)
      and not exists (
        select 1 from pg_index i
        where i.indrelid = a.attrelid and i.indisprimary and a.attnum = any (i.indkey)
      )
  loop
    if c.def is null then v := 'null';
    else execute 'select to_jsonb(' || c.def || ')' into v;
    end if;
    reset := reset || jsonb_build_object(c.attname, v);
  end loop;
  new := jsonb_populate_record(new, reset);
  return new;
end;
$$;

alter table public.profiles enable row level security;

create policy "profiles readable by owner" on public.profiles
  for select to authenticated using (id = auth.uid());

create policy "admins manage profiles" on public.profiles
  for all to authenticated
  using (public.get_user_role(auth.uid()) = 'admin'::public.user_role)
  with check (public.get_user_role(auth.uid()) = 'admin'::public.user_role);

create policy "owners update their profile" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid() and role is not distinct from public.get_user_role(auth.uid()));

create trigger guard_columns before update on public.profiles
  for each row execute function public.guard_columns('bio', 'avatar_url', 'updated_at');

create function public.set_profile_values() returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger set_profile_values before update on public.profiles
  for each row execute function public.set_profile_values();

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.categories enable row level security;

create policy "categories readable by everyone" on public.categories
  for select to anon, authenticated using (true);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

alter table public.tags enable row level security;

create policy "tags readable by everyone" on public.tags
  for select to anon, authenticated using (true);

create function public.create_tag(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  if v_name = '' or char_length(v_name) > 24 then
    raise exception 'invalid tag name' using errcode = '22023';
  end if;
  insert into public.tags (name) values (v_name)
  on conflict (name) do nothing;
  select id into v_id from public.tags where name = v_name;
  return v_id;
end;
$$;

revoke execute on function public.create_tag(text) from public, anon;
grant execute on function public.create_tag(text) to authenticated;
revoke execute on function public.username_taken(text) from public;
grant execute on function public.username_taken(text) to anon, authenticated;

create table public.articles (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  author_name text not null default '',
  title text not null check (char_length(btrim(title)) between 1 and 120),
  summary text not null default '',
  content text not null default '',
  status text not null default 'draft' check (status in ('draft', 'published')),
  category_id uuid references public.categories(id) on delete set null,
  view_count integer not null default 0,
  like_count integer not null default 0,
  favorite_count integer not null default 0,
  comment_count integer not null default 0,
  is_removed boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index articles_published_idx on public.articles (status, is_removed, published_at desc);
create index articles_hot_idx on public.articles (view_count desc) where status = 'published' and not is_removed;
create index articles_author_idx on public.articles (author_id, updated_at desc);
create index articles_category_idx on public.articles (category_id);
create index articles_title_search_idx on public.articles using gin (to_tsvector('simple', title || ' ' || summary || ' ' || content));

alter table public.articles enable row level security;

create policy "published articles readable by guests" on public.articles
  for select to anon using (status = 'published' and not is_removed);

create policy "published articles readable by users" on public.articles
  for select to authenticated
  using ((status = 'published' and not is_removed) or author_id = auth.uid());

create policy "admins read all articles" on public.articles
  for select to authenticated using (public.get_user_role(auth.uid()) = 'admin'::public.user_role);

create policy "authors create their articles" on public.articles
  for insert to authenticated with check (author_id = auth.uid());

create policy "authors update their articles" on public.articles
  for update to authenticated
  using (author_id = auth.uid())
  with check (author_id = auth.uid());

create policy "authors delete their articles" on public.articles
  for delete to authenticated using (author_id = auth.uid());

create trigger _guard_insert before insert on public.articles
  for each row execute function public.guard_insert_columns('author_id', 'title', 'summary', 'content', 'status', 'category_id');

create trigger guard_columns before update on public.articles
  for each row execute function public.guard_columns('title', 'summary', 'content', 'status', 'category_id', 'updated_at');

create function public.set_article_values() returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  if tg_op = 'INSERT' then
    new.author_name := coalesce((select username from public.profiles where id = new.author_id), '');
  end if;
  return new;
end;
$$;

create trigger set_article_values before insert or update on public.articles
  for each row execute function public.set_article_values();

create table public.article_tags (
  article_id uuid not null references public.articles(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  primary key (article_id, tag_id)
);

create index article_tags_tag_idx on public.article_tags (tag_id);

alter table public.article_tags enable row level security;

create policy "article tags readable by guests" on public.article_tags
  for select to anon
  using (exists (
    select 1 from public.articles a
    where a.id = article_tags.article_id and a.status = 'published' and not a.is_removed
  ));

create policy "article tags readable by users" on public.article_tags
  for select to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_tags.article_id
      and ((a.status = 'published' and not a.is_removed) or a.author_id = auth.uid())
  ));

create policy "authors tag their articles" on public.article_tags
  for insert to authenticated
  with check (exists (
    select 1 from public.articles a
    where a.id = article_tags.article_id and a.author_id = auth.uid()
  ));

create policy "authors untag their articles" on public.article_tags
  for delete to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = article_tags.article_id and a.author_id = auth.uid()
  ));

create table public.likes (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (article_id, user_id)
);

create index likes_article_idx on public.likes (article_id);
create index likes_user_idx on public.likes (user_id);

alter table public.likes enable row level security;

create policy "own likes readable" on public.likes
  for select to authenticated using (user_id = auth.uid());

create policy "own likes created" on public.likes
  for insert to authenticated with check (user_id = auth.uid());

create policy "own likes deleted" on public.likes
  for delete to authenticated using (user_id = auth.uid());

create table public.favorites (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (article_id, user_id)
);

create index favorites_user_idx on public.favorites (user_id, created_at desc);

alter table public.favorites enable row level security;

create policy "own favorites readable" on public.favorites
  for select to authenticated using (user_id = auth.uid());

create policy "own favorites created" on public.favorites
  for insert to authenticated with check (user_id = auth.uid());

create policy "own favorites deleted" on public.favorites
  for delete to authenticated using (user_id = auth.uid());

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  author_name text not null default '',
  content text not null check (char_length(btrim(content)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index comments_article_idx on public.comments (article_id, created_at desc);

alter table public.comments enable row level security;

create policy "comments on published articles readable by guests" on public.comments
  for select to anon
  using (exists (
    select 1 from public.articles a
    where a.id = comments.article_id and a.status = 'published' and not a.is_removed
  ));

create policy "comments readable by users" on public.comments
  for select to authenticated
  using (exists (
    select 1 from public.articles a
    where a.id = comments.article_id
      and ((a.status = 'published' and not a.is_removed) or a.author_id = auth.uid())
  ));

create policy "users comment on published articles" on public.comments
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.articles a
      where a.id = comments.article_id and a.status = 'published' and not a.is_removed
    )
  );

create trigger _guard_insert before insert on public.comments
  for each row execute function public.guard_insert_columns('article_id', 'content');

create function public.set_comment_author() returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.author_name := coalesce((select username from public.profiles where id = new.user_id), '');
  return new;
end;
$$;

create trigger set_comment_author before insert on public.comments
  for each row execute function public.set_comment_author();

create function public.sync_article_counters() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_article uuid;
  v_delta integer;
begin
  if tg_op = 'INSERT' then
    v_article := new.article_id;
    v_delta := 1;
  else
    v_article := old.article_id;
    v_delta := -1;
  end if;

  if tg_table_name = 'likes' then
    update public.articles set like_count = greatest(like_count + v_delta, 0) where id = v_article;
  elsif tg_table_name = 'favorites' then
    update public.articles set favorite_count = greatest(favorite_count + v_delta, 0) where id = v_article;
  else
    update public.articles set comment_count = greatest(comment_count + v_delta, 0) where id = v_article;
  end if;
  return null;
end;
$$;

create trigger sync_like_counters after insert or delete on public.likes
  for each row execute function public.sync_article_counters();

create trigger sync_favorite_counters after insert or delete on public.favorites
  for each row execute function public.sync_article_counters();

create trigger sync_comment_counters after insert or delete on public.comments
  for each row execute function public.sync_article_counters();

create function public.increment_article_views(p_article_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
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

create function public.admin_set_article_removed(p_article_id uuid, p_removed boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.get_user_role(auth.uid()) is distinct from 'admin'::public.user_role then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.articles set is_removed = p_removed where id = p_article_id;
  if not found then
    raise exception 'article not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function public.admin_set_article_removed(uuid, boolean) from public, anon;
grant execute on function public.admin_set_article_removed(uuid, boolean) to authenticated;

create view public.category_stats with (security_invoker = true) as
select c.id, c.name, c.sort_order, count(a.id)::int as article_count
from public.categories c
left join public.articles a
  on a.category_id = c.id and a.status = 'published' and not a.is_removed
group by c.id, c.name, c.sort_order;

revoke all on public.category_stats from anon, authenticated;
grant select on public.category_stats to anon, authenticated;

create view public.tag_stats with (security_invoker = true) as
select t.id, t.name, count(a.id)::int as article_count
from public.tags t
left join public.article_tags atg on atg.tag_id = t.id
left join public.articles a
  on a.id = atg.article_id and a.status = 'published' and not a.is_removed
group by t.id, t.name;

revoke all on public.tag_stats from anon, authenticated;
grant select on public.tag_stats to anon, authenticated;

insert into public.categories (name, sort_order) values
  ('方法论', 1),
  ('写作工具', 2),
  ('阅读方法', 3),
  ('工作流', 4),
  ('工具选择', 5);

insert into public.tags (name) values
  ('笔记系统'),
  ('双向链接'),
  ('Markdown'),
  ('卡片盒'),
  ('渐进式总结'),
  ('每周回顾'),
  ('标签体系'),
  ('输出练习'),
  ('阅读笔记'),
  ('知识图谱'),
  ('草稿管理'),
  ('检索');

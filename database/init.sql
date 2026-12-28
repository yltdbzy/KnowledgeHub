-- KnowledgeHub 数据库初始化脚本
-- 由 scripts/build-init-sql.sh 从 supabase/migrations/*.sql 生成，请勿手工编辑
-- 生成时间：2026-12-28T12:56:53Z

-- =========================================================================
-- 来源：supabase/migrations/20261223130251_init_knowledgehub.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261223130313_setup_account_bd1ec8d3cb08.sql
-- =========================================================================
DO $setup_0fc3245bce54473bad04c278cc22c4ef$
DECLARE updated_count integer;
BEGIN
  UPDATE public.profiles SET role = E'user'
  WHERE id = E'fd76db4d-c330-400f-af58-018daad48357'::uuid
    AND EXISTS (SELECT 1 FROM auth.users WHERE id = E'fd76db4d-c330-400f-af58-018daad48357'::uuid AND email = E'chenmo@miaoda.com');
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 THEN
    RAISE EXCEPTION 'Expected one matching profile, got %', updated_count;
  END IF;
END;
$setup_0fc3245bce54473bad04c278cc22c4ef$;

-- =========================================================================
-- 来源：supabase/migrations/20261223130320_setup_account_67d713e2a472.sql
-- =========================================================================
DO $setup_2f123cd700444f4f81ab2dba79c560e6$
DECLARE updated_count integer;
BEGIN
  UPDATE public.profiles SET role = E'admin'
  WHERE id = E'3f6fd96a-2f27-4037-85ac-8d613fb4a844'::uuid
    AND EXISTS (SELECT 1 FROM auth.users WHERE id = E'3f6fd96a-2f27-4037-85ac-8d613fb4a844'::uuid AND email = E'admin@miaoda.com');
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 THEN
    RAISE EXCEPTION 'Expected one matching profile, got %', updated_count;
  END IF;
END;
$setup_2f123cd700444f4f81ab2dba79c560e6$;

-- =========================================================================
-- 来源：supabase/migrations/20261223130357_seed_demo_articles.sql
-- =========================================================================
insert into public.articles (author_id, title, summary, content, status, category_id, view_count, like_count, published_at, created_at)
values
(
  (select id from public.profiles where username = 'chenmo'),
  '卡片盒笔记法在中文语境下的改造',
  '卢曼的 Zettelkasten 搬进中文写作，真正的障碍不是工具，而是汉字的卡片标题很难一眼归类。这篇记录了我把标题改成「动词 + 对象」结构的两年实验。',
  $md$卢曼的卡片盒被翻译成中文之后，最常被忽略的一点是：德语卡片标题天然带词形变化，一眼能看出这是名词短语还是动词短语；汉字没有这层提示，卡片抽出来十分钟，仍然不知道它该归到哪个抽屉。

## 我把标题结构改成了「动词 + 对象」

两年里我试过三种标题写法：名词短语（「知识管理」）、完整句子（「知识管理需要每周回顾」）、动宾结构（「整理每周线索」）。前两种在检索时会互相淹没，第三种才真正可用——因为动词天然规定了这张卡片**能做什么**。

- 「整理每周线索」→ 属于工作流
- 「压缩长文结论」→ 属于阅读方法
- 「连接相似卡片」→ 属于笔记系统

## 卡片之间靠动词串联

当所有标题都是动宾结构，卡片之间的连线就有了方向：先「收集」再「压缩」最后「输出」。这条隐形的流程线，比任何双向链接插件都更能解释我的知识库为什么会长成现在这样。

> 卡片盒真正的产出不是卡片数量，而是你被迫想清楚"这一步到底在做什么"。

## 两年后的结论

改标题结构的成本极高，收益也极高：检索命中率明显提升，重读旧卡片时不再需要上下文。如果你的卡片盒正在变成"存进去就不再看"的仓库，先改标题结构，再考虑换工具。$md$,
  'published',
  (select id from public.categories where name = '方法论'),
  1842, 96, now() - interval '2 days', now() - interval '2 days'
),
(
  (select id from public.profiles where username = 'chenmo'),
  'Markdown 写作三年，留下的七个习惯',
  '从「先写标题再写正文」到「一段只说一件事」，这些习惯没有一个来自编辑器插件，全是被检索需求逼出来的。',
  $md$写了三年 Markdown，插件装了又删，最后真正留下来的只有七个习惯。它们都不酷，但每一个都救过我一次。

1. **先写标题再写正文**：标题是这次写作的承诺，写不出来说明还没想清楚。
2. **一段只说一件事**：一段承载两个论点，检索时必然两头不靠。
3. **小标题不超过四级**：层级越深，说明结构越没想清楚。
4. **列表代替长句**：并列关系用列表，因果关系统统写成句子。
5. **引用只放原文**：转述放在正文，引用块留给别人的话。
6. **每天留一条「未完成」**：草稿不是失败，是下一次的入口。
7. **发布前删掉第一段**：第一段通常是热身，读者不需要看。

## 关于工具

我最后用的是纯文本加一个预览窗口。语法高亮、目录生成、字数统计这些功能都很方便，但没有任何一个能替代"这段到底该不该存在"的判断。$md$,
  'published',
  (select id from public.categories where name = '写作工具'),
  1210, 74, now() - interval '3 days', now() - interval '3 days'
),
(
  (select id from public.profiles where username = 'admin'),
  '从收集到消化：知识管理的四个阶段',
  '收集、整理、连接、输出。大部分人的知识库死在第二阶段，因为整理从来没有终点。这篇给了一个可以停下来的判据。',
  $md$知识管理常被描述成一条流水线：收集、整理、连接、输出。听起来很完整，但真正卡住人的是第二阶段——整理没有终点，于是永远停在整理。

## 可以停下来的判据

我给整理定的结束条件只有一条：**能用自己的话把这条材料讲给一个不在场的人听**。做不到，就继续拆；做到了，立刻停止整理，进入连接。

## 四个阶段各自的失败信号

| 阶段 | 失败信号 |
| --- | --- |
| 收集 | 收藏夹比阅读量大十倍 |
| 整理 | 同一条材料被反复搬动三次以上 |
| 连接 | 卡片之间只有"相关"没有"因为" |
| 输出 | 三个月没有产出任何可被引用的东西 |

## 连接比整理重要

整理是向内收敛，连接是向外生长。一张卡片如果找不到可以连接的邻居，它的价值大约等于零——这也是我后来把 80% 的时间从整理挪到连接的原因。$md$,
  'published',
  (select id from public.categories where name = '方法论'),
  968, 51, now() - interval '5 days', now() - interval '5 days'
),
(
  (select id from public.profiles where username = 'chenmo'),
  '为什么我放弃了「全能型」笔记软件',
  '数据库、看板、白板、日历都在同一个窗口里，结果是每一条笔记都不确定该放哪里。换回纯文本目录后，检索速度反而快了一倍。',
  $md$我用过一款几乎什么都能做的笔记软件：数据库视图、看板、白板、日历、任务、双向链接，全都在同一个窗口里。半年之后，我的笔记数量翻了三倍，能找到的东西却变少了。

## 全能意味着每次都要选

每写一条笔记，第一个问题不是"写什么"，而是"这条该放进哪个视图"。选择成本被摊到每一次输入上，积累起来就是灾难。

## 换回纯文本之后

我把内容迁回一个按年/月分目录的纯文本库，只保留一个约定：文件名等于标题，标题等于一次承诺。检索用系统的全文搜索，慢一点，但结果永远可预期。

- 写作时不再考虑结构，只在发布前整理一次
- 迁移成本接近零，任何编辑器都能打开
- 备份就是复制目录

## 不是反对工具

我不认为全能型软件不好，只是它更适合"流程已经稳定"的人。当你的流程还在变，工具的灵活性会变成你的决策负担。$md$,
  'published',
  (select id from public.categories where name = '工具选择'),
  2405, 133, now() - interval '7 days', now() - interval '7 days'
),
(
  (select id from public.profiles where username = 'admin'),
  '每周回顾模板：十五分钟整理一周',
  '四栏模板：本周新增、待归档、可删除、下周要写。真正的价值在第三栏——删掉的东西比留下的更能说明我的注意力去了哪。',
  $md$每周回顾我做过很多版本，最后稳定下来的只有四栏。

## 四栏模板

- **本周新增**：这一周写下的所有卡片与草稿标题
- **待归档**：结构清楚但还没接上邻居的
- **可删除**：三个月内没被引用、也想不起来为什么写的
- **下周要写**：从上面三栏里挑三条

## 第三栏最诚实

删掉的东西比留下的更能说明我的注意力去了哪。翻回去年同一周的"可删除"清单，有一半是当时很激动的选题，现在完全想不起动机——说明那批内容是被阅读节奏带着写的，不是被问题带着写的。

## 十五分钟的时限

设一个硬时限，时间到就停。回顾的价值在于形成节奏，不在于这一周的整理是否完美。$md$,
  'published',
  (select id from public.categories where name = '工作流'),
  733, 38, now() - interval '9 days', now() - interval '9 days'
),
(
  (select id from public.profiles where username = 'chenmo'),
  '渐进式总结：把长文压缩成三层',
  '同一篇文章读三遍，每次只保留更少的东西：第一层标记，第二层加粗，第三层写一句话。三层之外不再回看原文。',
  $md$渐进式总结的核心不是"总结"，而是**逐层丢弃**。

## 三层结构

1. **第一层：标记**。读第一遍，只做标记，不改写。标记的是"这句话我可能会引用"。
2. **第二层：加粗**。读第二遍，在标记里加粗最关键的十个字。加粗是一种承诺：如果没有这十个字，这条材料就不成立。
3. **第三层：一句话**。读第三遍，用自己的一句话写下这条材料解决了什么问题。写不出来，就说明前两层标记的是别人的结论，不是我的问题。

## 三层之后不再回看

这是我给自己定的规矩：三层完成，原文归档，不再回看。回看的成本远高于重读一遍标题带来的错觉收益。

## 适合什么材料

长篇报告、论文、访谈记录都适合。短文章不要用这套流程——直接读完写一句就够了，三层反而增加负担。$md$,
  'published',
  (select id from public.categories where name = '阅读方法'),
  612, 29, now() - interval '11 days', now() - interval '11 days'
);

insert into public.article_tags (article_id, tag_id)
select a.id, t.id
from public.articles a
join public.tags t on t.name = any (
  case a.title
    when '卡片盒笔记法在中文语境下的改造' then array['卡片盒','笔记系统','检索']
    when 'Markdown 写作三年，留下的七个习惯' then array['Markdown','输出练习']
    when '从收集到消化：知识管理的四个阶段' then array['笔记系统','知识图谱']
    when '为什么我放弃了「全能型」笔记软件' then array['标签体系','检索']
    when '每周回顾模板：十五分钟整理一周' then array['每周回顾','草稿管理']
    when '渐进式总结：把长文压缩成三层' then array['渐进式总结','阅读笔记']
    else array[]::text[]
  end
)
where a.status = 'published';

-- =========================================================================
-- 来源：supabase/migrations/20261223130635_harden_view_rpc.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261223132205_admin_console_guest_views.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261223132452_fix_guest_view_uid.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261224100000_roadmap_phase2_to_8.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261224120000_article_revisions.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261224160000_allow_cover_url.sql
-- =========================================================================
-- 修复：文章插入/更新守卫的列白名单缺少 cover_url
-- 问题：本文档新增的封面列会被 guard_insert_columns / guard_columns 重置为默认值（NULL），
--       导致「上传/填写封面 → 保存 → 详情页无封面」。
-- 触发于 2026-12-24 新项目联调冒烟测试。

drop trigger if exists _guard_insert on public.articles;
create trigger _guard_insert before insert on public.articles
  for each row execute function public.guard_insert_columns(
    'author_id', 'title', 'summary', 'content', 'status', 'category_id', 'cover_url'
  );

drop trigger if exists guard_columns on public.articles;
create trigger guard_columns before update on public.articles
  for each row execute function public.guard_columns(
    'title', 'summary', 'content', 'status', 'category_id', 'cover_url', 'updated_at'
  );

-- =========================================================================
-- 来源：supabase/migrations/20261228100000_ai_review_comment.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261228120000_ai_review_ops.sql
-- =========================================================================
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
    raise exception 'daily ai quota exceeded' using errcode = 'P0001', hint = 'limit=' || v_limit;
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

-- =========================================================================
-- 来源：supabase/migrations/20261228140000_acceptance_fixes.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261228160000_search_indexes.sql
-- =========================================================================
-- DB-07：文章检索的 ILIKE 前缀扫描改为 trigram GIN 索引
-- 只覆盖标题与摘要（正文全文索引需要中文分词，另行规划）；幂等

create extension if not exists pg_trgm;

create index if not exists articles_title_trgm_idx
  on public.articles using gin (title gin_trgm_ops);

create index if not exists articles_summary_trgm_idx
  on public.articles using gin (summary gin_trgm_ops);

-- =========================================================================
-- 来源：supabase/migrations/20261228180000_notifications.sql
-- =========================================================================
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

-- =========================================================================
-- 来源：supabase/migrations/20261228200000_report_snapshots.sql
-- =========================================================================
-- DB-05：举报目标快照与删除标记。目标被物理删除后仍能看到当时的标题/摘要
-- 幂等，可重复执行

alter table public.reports add column if not exists target_snapshot text not null default '';
alter table public.reports add column if not exists target_deleted_at timestamptz;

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
  v_snapshot text := '';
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
    select left(coalesce(title, ''), 120) into v_snapshot
    from public.articles where id = p_target_id and not is_removed;
    if v_snapshot = '' then
      select left(coalesce(title, ''), 120) into v_snapshot from public.articles where id = p_target_id;
      if v_snapshot is null then
        raise exception 'article not found' using errcode = 'P0002';
      end if;
    end if;
  else
    select left(coalesce(content, ''), 120) into v_snapshot
    from public.comments where id = p_target_id;
    if v_snapshot is null then
      raise exception 'comment not found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.reports (reporter_id, target_type, target_id, reason, detail, target_snapshot)
  values (auth.uid(), v_type, p_target_id, left(v_reason, 40), left(v_detail, 500), coalesce(v_snapshot, ''))
  on conflict (reporter_id, target_type, target_id) do update
    set reason = excluded.reason,
        detail = excluded.detail,
        target_snapshot = excluded.target_snapshot,
        target_deleted_at = null,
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

-- 目标被删除时打标记并补上快照，历史举报不会变成无解释的孤立记录
create or replace function public.mark_report_target_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'articles' then
    update public.reports
    set target_deleted_at = now(),
        target_snapshot = coalesce(nullif(target_snapshot, ''), left(coalesce(old.title, ''), 120))
    where target_type = 'article' and target_id = old.id;
  else
    update public.reports
    set target_deleted_at = now(),
        target_snapshot = coalesce(nullif(target_snapshot, ''), left(coalesce(old.content, ''), 120))
    where target_type = 'comment' and target_id = old.id;
  end if;
  return old;
end;
$$;

drop trigger if exists mark_report_target_deleted on public.articles;
create trigger mark_report_target_deleted before delete on public.articles
  for each row execute function public.mark_report_target_deleted();

drop trigger if exists mark_report_target_deleted on public.comments;
create trigger mark_report_target_deleted before delete on public.comments
  for each row execute function public.mark_report_target_deleted();

-- 回填已有举报的快照
update public.reports r
set target_snapshot = left(coalesce(a.title, ''), 120)
from public.articles a
where r.target_type = 'article' and r.target_id = a.id and r.target_snapshot = '';

update public.reports r
set target_snapshot = left(coalesce(c.content, ''), 120)
from public.comments c
where r.target_type = 'comment' and r.target_id = c.id and r.target_snapshot = '';


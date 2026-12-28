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

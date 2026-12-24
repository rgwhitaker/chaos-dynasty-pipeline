/* Admin Engineering Board (/admin/board): Kanban tasks, atomic reorder, and kickoff claim RPCs */

create table if not exists public.dynasty_engineering_tasks (
  id uuid primary key default gen_random_uuid(),
  task_key text not null unique
    check (task_key ~ '^[A-Z][A-Z0-9]{1,11}(-[A-Z0-9]{1,16}){0,3}$'),
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'backlog' check (status in (
    'backlog', 'active_kickoff', 'in_progress', 'in_review', 'waiting_on_rob', 'done')),
  priority text not null default 'p2' check (priority in ('p0', 'p1', 'p2', 'p3')),
  owner text not null default 'manager' check (owner in ('architect', 'developer', 'manager', 'rob')),
  owner_label text check (owner_label is null or char_length(owner_label) <= 80),
  category text check (category is null or char_length(category) <= 40),
  notes text not null default '' check (char_length(notes) <= 4000),
  is_blocked boolean not null default false,
  blocked_reason text check (blocked_reason is null or char_length(blocked_reason) <= 400),
  sort_order integer not null default 0,
  version integer not null default 1,
  kicked_off_at timestamptz,
  kickoff_delivery_id uuid,
  kickoff_webhook_status text check (kickoff_webhook_status is null or kickoff_webhook_status in (
    'pending', 'delivered', 'failed', 'not_configured')),
  kickoff_webhook_error text check (kickoff_webhook_error is null or char_length(kickoff_webhook_error) <= 300),
  kickoff_attempts integer not null default 0,
  source text not null default 'board' check (source in ('seed', 'board', 'api', 'sync')),
  source_hash text,
  external_ref text,
  done_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dynasty_engineering_tasks_board_idx
  on public.dynasty_engineering_tasks (status, sort_order)
  where archived_at is null;

create or replace function public.dynasty_engineering_tasks_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.version := old.version + 1;
  if new.status = 'done' and old.status <> 'done' then
    new.done_at := now();
  elsif new.status <> 'done' then
    new.done_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists dynasty_engineering_tasks_touch on public.dynasty_engineering_tasks;
create trigger dynasty_engineering_tasks_touch
  before update on public.dynasty_engineering_tasks
  for each row execute function public.dynasty_engineering_tasks_touch();

alter table public.dynasty_engineering_tasks enable row level security;
revoke all on table public.dynasty_engineering_tasks from public, anon, authenticated;
grant select, insert, update, delete on table public.dynasty_engineering_tasks to service_role;

create or replace function public.reorder_engineering_tasks(
  p_status text,
  p_ordered_ids uuid[],
  p_moved_id uuid default null
) returns setof public.dynasty_engineering_tasks
language plpgsql as $$
declare
  v_id uuid;
  v_pos integer := 0;
begin
  if p_status not in ('backlog','active_kickoff','in_progress','in_review','waiting_on_rob','done') then
    raise exception 'invalid status';
  end if;
  foreach v_id in array p_ordered_ids loop
    v_pos := v_pos + 1000;
    update public.dynasty_engineering_tasks
      set sort_order = v_pos,
          status = case when id = p_moved_id then p_status else status end,
          source = 'board'
      where id = v_id and archived_at is null
        and (id = p_moved_id or status = p_status);
  end loop;
  return query
    select * from public.dynasty_engineering_tasks
    where status = p_status and archived_at is null
    order by sort_order, created_at;
end;
$$;

revoke all on function public.reorder_engineering_tasks(text, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.reorder_engineering_tasks(text, uuid[], uuid) to service_role;

create or replace function public.claim_engineering_kickoff(
  p_id uuid,
  p_delivery_id uuid,
  p_retrigger boolean default false
) returns setof public.dynasty_engineering_tasks
language sql as $$
  update public.dynasty_engineering_tasks
    set kicked_off_at = coalesce(kicked_off_at, now()),
        kickoff_delivery_id = p_delivery_id,
        kickoff_webhook_status = 'pending',
        kickoff_webhook_error = null,
        kickoff_attempts = kickoff_attempts + 1
    where id = p_id
      and status = 'active_kickoff'
      and archived_at is null
      and (kicked_off_at is null or p_retrigger)
  returning *;
$$;

revoke all on function public.claim_engineering_kickoff(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_engineering_kickoff(uuid, uuid, boolean) to service_role;

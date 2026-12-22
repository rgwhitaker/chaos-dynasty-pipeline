alter function public.sync_dynasty_api_period(text, text, integer, timestamptz, timestamptz)
  set plpgsql.variable_conflict = 'use_column';

create table if not exists public.dynasty_ready_declarations (
  league_id integer not null,
  period_key text not null,
  member_user_id integer not null,
  discord_user_id text not null,
  primary key (league_id, period_key, member_user_id)
);

create table if not exists public.dynasty_early_advances (
  league_id integer not null,
  period_key text not null,
  deadline timestamptz not null,
  primary key (league_id, period_key)
);

create table if not exists public.dynasty_advance_notifications (
  league_id integer not null,
  period_key text not null,
  notification_key text not null,
  lease_until timestamptz,
  sent_at timestamptz,
  primary key (league_id, period_key, notification_key)
);

alter table public.dynasty_ready_declarations enable row level security;
alter table public.dynasty_early_advances enable row level security;
alter table public.dynasty_advance_notifications enable row level security;

create or replace function public.claim_dynasty_advance_notification(
  p_league_id integer, p_period_key text, p_notification_key text
) returns boolean language plpgsql as $$
declare
  claimed boolean;
begin
  insert into public.dynasty_advance_notifications
    (league_id, period_key, notification_key, lease_until)
  values
    (p_league_id, p_period_key, p_notification_key, now() + interval '5 minutes')
  on conflict (league_id, period_key, notification_key) do update
    set lease_until = now() + interval '5 minutes'
    where dynasty_advance_notifications.sent_at is null
      and (dynasty_advance_notifications.lease_until is null
        or dynasty_advance_notifications.lease_until < now())
  returning true into claimed;
  return coalesce(claimed, false);
end;
$$;

revoke all on function public.claim_dynasty_advance_notification(integer, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_dynasty_advance_notification(integer, text, text)
  to service_role;

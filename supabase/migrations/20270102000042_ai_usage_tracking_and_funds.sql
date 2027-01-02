/* AI usage tracking and Project Fund ledger. */

alter table public.ai_usage_ledger
  add column if not exists kind text not null default 'legacy',
  add column if not exists provider text not null default 'xai',
  add column if not exists cached_tokens integer,
  add column if not exists reasoning_tokens integer,
  add column if not exists extra_reasoning_tokens integer not null default 0,
  add column if not exists voice text,
  add column if not exists characters integer,
  add column if not exists audio_seconds numeric(10, 3),
  add column if not exists image_count integer,
  add column if not exists period_key text,
  add column if not exists advance_id text,
  add column if not exists provider_cost_usd numeric(12, 6),
  add column if not exists cost_status text not null default 'legacy',
  add column if not exists status text not null default 'ok',
  add column if not exists pricing_version text,
  add column if not exists counts_toward_cap boolean not null default false;

alter table public.ai_usage_ledger
  drop constraint if exists ai_usage_ledger_kind_check,
  drop constraint if exists ai_usage_ledger_cost_status_check,
  drop constraint if exists ai_usage_ledger_status_check,
  drop constraint if exists ai_usage_ledger_cached_tokens_check,
  drop constraint if exists ai_usage_ledger_reasoning_tokens_check,
  drop constraint if exists ai_usage_ledger_extra_reasoning_tokens_check,
  drop constraint if exists ai_usage_ledger_characters_check,
  drop constraint if exists ai_usage_ledger_audio_seconds_check,
  drop constraint if exists ai_usage_ledger_image_count_check,
  drop constraint if exists ai_usage_ledger_provider_cost_usd_check;

alter table public.ai_usage_ledger
  add constraint ai_usage_ledger_kind_check check (kind in ('legacy', 'text', 'image', 'image_edit', 'tts', 'quota')),
  add constraint ai_usage_ledger_cost_status_check check (cost_status in ('legacy', 'estimated', 'unknown', 'failed')),
  add constraint ai_usage_ledger_status_check check (status in ('ok', 'error', 'timeout')),
  add constraint ai_usage_ledger_cached_tokens_check check (cached_tokens is null or cached_tokens >= 0),
  add constraint ai_usage_ledger_reasoning_tokens_check check (reasoning_tokens is null or reasoning_tokens >= 0),
  add constraint ai_usage_ledger_extra_reasoning_tokens_check check (extra_reasoning_tokens >= 0),
  add constraint ai_usage_ledger_characters_check check (characters is null or characters >= 0),
  add constraint ai_usage_ledger_audio_seconds_check check (audio_seconds is null or audio_seconds >= 0),
  add constraint ai_usage_ledger_image_count_check check (image_count is null or image_count >= 0),
  add constraint ai_usage_ledger_provider_cost_usd_check check (provider_cost_usd is null or provider_cost_usd >= 0);

create index if not exists ai_usage_ledger_dynasty_period_idx
  on public.ai_usage_ledger (dynasty_id, period_key);

alter table public.ai_usage_ledger enable row level security;
revoke all on table public.ai_usage_ledger from anon, authenticated;
grant select, insert, update, delete on table public.ai_usage_ledger to service_role;

/* Existing Portal Scout rows stay legacy and count toward the daily cap.
   January 2027 grok-4.3 rows with zero stored cost are priced at standard grok-4.3 rates. */
update public.ai_usage_ledger
set counts_toward_cap = true
where feature = 'portal_scout';

update public.ai_usage_ledger
set estimated_cost_usd = round(((prompt_tokens * 1.25) + (completion_tokens * 2.50)) / 1000000.0, 6),
    pricing_version = '2027-01-02'
where feature = 'portal_scout'
  and model = 'grok-4.3'
  and estimated_cost_usd = 0
  and created_at >= ('2027-01-01'::timestamp at time zone 'America/New_York')
  and created_at < ('2027-02-01'::timestamp at time zone 'America/New_York');

create table if not exists public.project_fund_ledger (
  id bigint generated always as identity primary key,
  entry_date date not null,
  entry_kind text not null default 'contribution' check (entry_kind in ('contribution', 'expense')),
  contributor_type text check (contributor_type in ('donor', 'owner')),
  contributor_name text,
  category text,
  amount_usd numeric(12, 2) not null check (amount_usd > 0),
  note text,
  source_key text unique,
  created_at timestamptz not null default now(),
  constraint project_fund_ledger_contribution_check check (
    entry_kind <> 'contribution' or contributor_type is not null
  ),
  constraint project_fund_ledger_expense_check check (
    entry_kind <> 'expense' or (category is not null and contributor_type is null)
  )
);

alter table public.project_fund_ledger enable row level security;
revoke all on table public.project_fund_ledger from anon, authenticated;
grant select, insert, update, delete on table public.project_fund_ledger to service_role;

create table if not exists public.project_fund_recurring (
  name text primary key,
  entry_kind text not null check (entry_kind in ('contribution', 'expense')),
  contributor_type text check (contributor_type in ('donor', 'owner')),
  category text,
  amount_usd numeric(12, 2) not null check (amount_usd > 0),
  day_of_month integer not null check (day_of_month between 1 and 31),
  start_date date not null,
  end_date date,
  active boolean not null default true,
  constraint project_fund_recurring_contribution_check check (
    entry_kind <> 'contribution' or contributor_type is not null
  ),
  constraint project_fund_recurring_expense_check check (
    entry_kind <> 'expense' or (category is not null and contributor_type is null)
  )
);

alter table public.project_fund_recurring enable row level security;
revoke all on table public.project_fund_recurring from anon, authenticated;
grant select, insert, update, delete on table public.project_fund_recurring to service_role;

insert into public.project_fund_recurring
  (name, entry_kind, contributor_type, category, amount_usd, day_of_month, start_date, end_date, active)
values
  ('dynasty_api', 'expense', null, 'Dynasty API', 12.00, 23, '2026-12-23', null, true),
  ('grok_premium', 'contribution', 'owner', null, 32.26, 9, '2026-12-09', null, true)
on conflict (name) do nothing;

create or replace view public.ai_usage_daily as
select
  (created_at at time zone 'America/New_York')::date as usage_date,
  feature,
  count(*) as calls,
  coalesce(sum(prompt_tokens + completion_tokens + extra_reasoning_tokens), 0) as tokens,
  coalesce(sum(characters), 0) as characters,
  coalesce(sum(estimated_cost_usd), 0) as cost_usd
from public.ai_usage_ledger
where kind <> 'quota'
group by 1, 2;

revoke all on table public.ai_usage_daily from anon, authenticated;
grant select on table public.ai_usage_daily to service_role;

create or replace function public.ai_usage_monthly(p_month text default null) returns jsonb
language plpgsql stable set search_path = public, pg_temp as $fn$
declare m date; a timestamptz; b timestamptz; result jsonb;
begin
  if p_month is null then
    m := (date_trunc('month', now() at time zone 'America/New_York') - interval '1 month')::date;
  else
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Month must be YYYY-MM'; end if;
    m := to_date(p_month || '-01', 'YYYY-MM-DD');
  end if;
  a := m::timestamp at time zone 'America/New_York';
  b := (m + interval '1 month')::timestamp at time zone 'America/New_York';
  with u as (select * from public.ai_usage_ledger where created_at >= a and created_at < b and kind <> 'quota'), f as (
    select feature, count(*) as calls, sum(prompt_tokens) as input_tokens, sum(completion_tokens) as output_tokens,
      sum(cached_tokens) as cached_tokens, sum(reasoning_tokens) as reasoning_tokens,
      sum(prompt_tokens + completion_tokens + extra_reasoning_tokens) as total_tokens, sum(estimated_cost_usd) as cost_usd
    from u group by feature
  ), v as (select provider, sum(characters) as characters, sum(audio_seconds) as audio_seconds, sum(estimated_cost_usd) as cost_usd from u where kind = 'tts' group by provider)
  select jsonb_build_object(
    'month', to_char(m, 'YYYY-MM'), 'timezone', 'America/New_York',
    'features', coalesce((select jsonb_agg(to_jsonb(f) order by f.cost_usd desc, f.feature) from f), '[]'::jsonb),
    'voice', jsonb_build_object(
      'cost_usd', coalesce((select sum(cost_usd) from v), 0),
      'providers', coalesce((select jsonb_agg(to_jsonb(v) order by v.provider) from v), '[]'::jsonb)),
    'total', (select jsonb_build_object('calls', count(*), 'input_tokens', coalesce(sum(prompt_tokens),0),
      'output_tokens', coalesce(sum(completion_tokens),0), 'cached_tokens', coalesce(sum(cached_tokens),0),
      'reasoning_tokens', coalesce(sum(reasoning_tokens),0),
      'total_tokens', coalesce(sum(prompt_tokens + completion_tokens + extra_reasoning_tokens),0),
      'cost_usd', coalesce(sum(estimated_cost_usd),0),
      'unknown_cost_calls', count(*) filter (where cost_status = 'unknown'),
      'provider_reported_cost_usd', sum(provider_cost_usd),
      'provider_reported_calls', count(provider_cost_usd)) from u)
  ) into result;
  return result; end $fn$;

create or replace function public.project_fund_monthly(p_month text default null) returns jsonb
language plpgsql volatile set search_path = public, pg_temp as $fn$
declare m date; month_cursor date; due date; rec record;
begin
  if p_month is null then
    m := (date_trunc('month', now() at time zone 'America/New_York') - interval '1 month')::date;
  else
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Month must be YYYY-MM'; end if;
    m := to_date(p_month || '-01', 'YYYY-MM-DD');
  end if;

  for rec in
    select * from public.project_fund_recurring where active
  loop
    month_cursor := date_trunc('month', rec.start_date)::date;
    while month_cursor <= m loop
      due := month_cursor + (least(rec.day_of_month, extract(day from (month_cursor + interval '1 month' - interval '1 day'))::integer) - 1);
      if due >= rec.start_date and (rec.end_date is null or due <= rec.end_date) and due <= (now() at time zone 'America/New_York')::date then
        insert into public.project_fund_ledger (
          entry_date, entry_kind, contributor_type, category, amount_usd, note, source_key
        ) values (
          due,
          rec.entry_kind,
          rec.contributor_type,
          rec.category,
          rec.amount_usd,
          'Recurring ' || rec.name,
          'recurring:' || rec.name || ':' || to_char(month_cursor, 'YYYY-MM')
        )
        on conflict (source_key) do nothing;
      end if;
      month_cursor := (month_cursor + interval '1 month')::date;
    end loop;
  end loop;

  return (
    with f as (select coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'donor'),0) as donor,
        coalesce(sum(amount_usd) filter (where entry_kind = 'contribution' and contributor_type = 'owner'),0) as owner,
        coalesce(sum(amount_usd) filter (where entry_kind = 'expense'),0) as expenses
      from public.project_fund_ledger), ai as (select coalesce(sum(estimated_cost_usd),0) as cost from public.ai_usage_ledger where kind <> 'quota')
    select jsonb_build_object(
      'donor_funds', jsonb_build_object('total_usd', f.donor, 'donor_names', coalesce((
        select jsonb_agg(d.name order by d.name)
        from (select distinct coalesce(contributor_name,'Unnamed donor') as name
          from public.project_fund_ledger where entry_kind = 'contribution' and contributor_type = 'donor') d), '[]'::jsonb)),
      'owner_out_of_pocket_usd', f.owner,
      'manual_expenses_usd', f.expenses,
      'donor_balance_before_tracked_ai_usd', f.donor - f.expenses,
      'tracked_ai_all_time_usd', ai.cost,
      'estimated_donor_balance_usd', f.donor - f.expenses - ai.cost,
      'ai_usage', public.ai_usage_monthly(p_month)
    ) from f cross join ai
  );
end $fn$;

revoke all on function public.ai_usage_monthly(text) from public, anon, authenticated;
revoke all on function public.project_fund_monthly(text) from public, anon, authenticated;
grant execute on function public.ai_usage_monthly(text) to service_role;
grant execute on function public.project_fund_monthly(text) to service_role;

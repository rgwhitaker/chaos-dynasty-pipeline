/*
 * Central AI usage ledger for tracking token spend and enforcing per coach daily caps
 * across Portal Scout AI and future AI features.
 */

create table if not exists public.ai_usage_ledger (
  id uuid primary key default gen_random_uuid(),
  dynasty_id text not null default 'default',
  feature text not null,
  discord_user_id text,
  model text not null,
  prompt_tokens integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens integer not null default 0 check (completion_tokens >= 0),
  estimated_cost_usd numeric(10, 6) not null default 0 check (estimated_cost_usd >= 0),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_ledger_feature_user_created_idx
  on public.ai_usage_ledger (feature, discord_user_id, created_at desc);

create index if not exists ai_usage_ledger_created_idx
  on public.ai_usage_ledger (created_at desc);

alter table public.ai_usage_ledger enable row level security;

revoke all on table public.ai_usage_ledger from anon, authenticated;

grant select, insert, update, delete on table public.ai_usage_ledger to service_role;

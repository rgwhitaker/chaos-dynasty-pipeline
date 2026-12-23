-- Discord feedback / bug intake: one row per @bot intake message, with delivery state
-- for the signed webhook to Discord Bot Manager.
create table if not exists public.dynasty_feedback_intake (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null,
  channel_id text not null,
  channel_name text,
  discord_message_id text not null unique,          -- idempotency guard for duplicate gateway events
  jump_url text not null,
  author_discord_id text not null,
  author_display_name text not null,
  kind text not null check (kind in ('suggestion', 'bug')),
  content text not null,
  attachment_urls text[] not null default '{}',
  is_commissioner boolean not null default false,
  triage_tier text not null check (triage_tier in (
    'auto_implement_commissioner', 'auto_implement_bug', 'queue_for_rob_approval')),
  status text not null default 'new' check (status in ('new', 'triaged', 'planned', 'done', 'dismissed')),
  webhook_delivered_at timestamptz,
  webhook_error text,
  created_at timestamptz not null default now(),
  -- tier must agree with kind + commissioner flag
  constraint dynasty_feedback_intake_tier_consistency check (
    (is_commissioner and triage_tier = 'auto_implement_commissioner')
    or (not is_commissioner and kind = 'bug' and triage_tier = 'auto_implement_bug')
    or (not is_commissioner and kind = 'suggestion' and triage_tier = 'queue_for_rob_approval')
  )
);

create index if not exists dynasty_feedback_intake_status_created_idx
  on public.dynasty_feedback_intake (status, created_at desc);
create index if not exists dynasty_feedback_intake_author_created_idx
  on public.dynasty_feedback_intake (author_discord_id, created_at desc);

alter table public.dynasty_feedback_intake enable row level security;
revoke all on table public.dynasty_feedback_intake from anon, authenticated;
grant select, insert, update, delete on public.dynasty_feedback_intake to service_role;

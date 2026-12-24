/* 20261224000026_feedback_intake_reply_context.sql
   Record reply parent context, intake source, Commissioner approval, and requester attribution on feedback intake rows. */

alter table public.dynasty_feedback_intake
  add column if not exists intake_source text not null default 'prefix',
  add column if not exists referenced_message_id text,
  add column if not exists referenced_author_discord_id text,
  add column if not exists referenced_author_display_name text,
  add column if not exists referenced_content text,
  add column if not exists referenced_status text,
  add column if not exists commissioner_approved boolean not null default false,
  add column if not exists approved_by_discord_id text,
  add column if not exists requester_discord_user_id text,
  add column if not exists requester_display_name text,
  add column if not exists requester_channel_id text,
  add column if not exists requester_message_id text,
  add column if not exists requester_notified_at timestamptz,
  add column if not exists requester_notification_message_id text;

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_source_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_source_check
  check (intake_source in ('prefix', 'commissioner_backlog', 'member_backlog'));

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_referenced_status_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_referenced_status_check
  check (referenced_status is null or referenced_status in ('ok', 'content_unavailable', 'deleted_or_unfetchable', 'forward'));

create index if not exists dynasty_feedback_intake_referenced_message_idx
  on public.dynasty_feedback_intake (referenced_message_id)
  where referenced_message_id is not null;

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_requester_notice_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_requester_notice_check
  check (requester_notification_message_id is null or requester_notified_at is not null);

create index if not exists dynasty_feedback_intake_requester_pending_idx
  on public.dynasty_feedback_intake (status, created_at)
  where requester_notified_at is null;

/* Backfill requester columns for rows created before this migration: the original submitter. */
update public.dynasty_feedback_intake
  set requester_discord_user_id = coalesce(requester_discord_user_id, author_discord_id),
      requester_display_name = coalesce(requester_display_name, author_display_name),
      requester_channel_id = coalesce(requester_channel_id, channel_id),
      requester_message_id = coalesce(requester_message_id, discord_message_id)
  where requester_discord_user_id is null
     or requester_channel_id is null
     or requester_message_id is null;

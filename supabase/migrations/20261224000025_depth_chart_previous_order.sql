/* 20261224000025_depth_chart_previous_order.sql
   Keep one previous depth chart order so coaches can revert after AI optimize or reset. */

alter table public.dynasty_member_depth_charts
  add column if not exists previous_slots_json jsonb,
  add column if not exists previous_is_custom_edited boolean,
  add column if not exists previous_strategy text,
  add column if not exists previous_reason text,
  add column if not exists previous_saved_at timestamptz;

alter table public.dynasty_member_depth_charts
  drop constraint if exists dynasty_member_depth_charts_previous_strategy_check;
alter table public.dynasty_member_depth_charts
  add constraint dynasty_member_depth_charts_previous_strategy_check
  check (previous_strategy is null or previous_strategy in ('speed_is_king', 'highest_ovr', 'balanced', 'develop_young'));

alter table public.dynasty_member_depth_charts
  drop constraint if exists dynasty_member_depth_charts_previous_reason_check;
alter table public.dynasty_member_depth_charts
  add constraint dynasty_member_depth_charts_previous_reason_check
  check (previous_reason is null or previous_reason in ('ai_optimize', 'reset', 'revert'));

alter table public.dynasty_member_depth_charts
  drop constraint if exists dynasty_member_depth_charts_previous_consistency_check;
alter table public.dynasty_member_depth_charts
  add constraint dynasty_member_depth_charts_previous_consistency_check
  check (
    (previous_slots_json is null and previous_saved_at is null)
    or (previous_slots_json is not null and previous_saved_at is not null)
  );

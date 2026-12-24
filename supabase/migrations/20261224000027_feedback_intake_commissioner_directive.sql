/* 20261224000027_feedback_intake_commissioner_directive.sql
   Allow natural Commissioner directives to be logged with intake_source commissioner_directive. */

alter table public.dynasty_feedback_intake
  drop constraint if exists dynasty_feedback_intake_source_check;
alter table public.dynasty_feedback_intake
  add constraint dynasty_feedback_intake_source_check
  check (intake_source in ('prefix', 'commissioner_backlog', 'member_backlog', 'commissioner_directive'));

-- Optional preferred display name for a registered coach. Display-only:
-- never used for matching, filtering, or identity.
alter table public.dynasty_member_links
  add column if not exists display_name text;

alter table public.dynasty_member_links
  drop constraint if exists dynasty_member_links_display_name_check;
alter table public.dynasty_member_links
  add constraint dynasty_member_links_display_name_check check (
    display_name is null or (
      display_name = btrim(display_name)
      and char_length(display_name) between 1 and 32
      and display_name !~ '[<>@]'
    )
  );

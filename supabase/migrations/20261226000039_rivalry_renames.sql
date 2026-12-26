create table if not exists public.rivalry_renames (
  rivalry_key text primary key,
  rivalry_name text,
  trophy_name text,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.rivalry_renames enable row level security;
revoke all on table public.rivalry_renames from anon, authenticated;
grant select, insert, update, delete on table public.rivalry_renames to service_role;

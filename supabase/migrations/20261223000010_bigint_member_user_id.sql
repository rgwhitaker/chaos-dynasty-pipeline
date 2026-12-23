-- Dynasty API member user IDs can exceed the 32-bit integer range
-- (e.g. Clemson / vAutoBoard = 1005453896963). Widen both columns to bigint.
-- Lossless on existing data. PK/unique indexes on these columns are rebuilt
-- automatically by ALTER COLUMN TYPE. Re-runnable.
do $migration$
declare
  target record;
begin
  for target in
    select * from (values
      ('dynasty_member_links', 'member_user_id'),
      ('dynasty_ready_declarations', 'member_user_id')
    ) as t(table_name, column_name)
  loop
    if exists (
      select 1
      from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = target.table_name
        and c.column_name = target.column_name
        and c.data_type = 'integer'
    ) then
      execute format(
        'alter table public.%I alter column %I type bigint',
        target.table_name, target.column_name
      );
    end if;
  end loop;
end
$migration$;

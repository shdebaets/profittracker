-- Deleting an account (lib/account-delete.ts) relies on every table with a member's rows being cleared when
-- their login goes. Changes nothing; stops the deploy if any table in this database doesn't do that.
do $$
declare
  missing text;
begin
  select string_agg(c.relname, ', ') into missing
  from pg_class c
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
  where c.relnamespace = 'public'::regnamespace
    and c.relkind = 'r'
    and not exists (
      select 1 from pg_constraint k
      where k.conrelid = c.oid and k.contype = 'f' and k.confrelid = 'auth.users'::regclass
        and k.confdeltype = 'c' and k.conkey = array[a.attnum]
    );
  if missing is not null then
    raise exception 'user_id without "references auth.users on delete cascade": %', missing;
  end if;
end $$;

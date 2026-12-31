-- ---- passwords only change after proof of who you are: the old password, a code or a link sent by email.
create table private.may_change (who uuid primary key references auth.users (id) on delete cascade, until timestamptz not null);
create function private.guard_password() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from private.may_change m where m.who = new.id and m.until > now();
  if not found then raise exception 'A password only changes after proof of who you are'; end if;
  return new;
end $$;
create trigger guard_password before update on auth.users for each row
  when (old.email_confirmed_at is not null and new.encrypted_password is distinct from old.encrypted_password) execute function private.guard_password();
create function public.password_permit(address text) returns uuid language sql security definer set search_path = '' as $$
  insert into private.may_change (who, until) select u.id, now() + interval '10 minutes' from auth.users u where u.email = lower(trim(address)) limit 1
    on conflict (who) do update set until = excluded.until returning who
$$;
create function public.password_is(person uuid, guess text) returns boolean language sql stable security definer set search_path = '' as
  $$ select exists (select 1 from auth.users u where u.id = person and u.encrypted_password <> '' and extensions.crypt(guess, u.encrypted_password) = u.encrypted_password) $$;
-- Logs out every device of a person, except the one named.
create function public.log_out_others(person uuid, keep uuid) returns void language sql security definer set search_path = '' as
  $$ delete from auth.sessions s where s.user_id = person and s.id is distinct from keep $$;
-- A link from an email: works once, and only for as long as a code does.
create function public.signup_link_take(code_mark text) returns text language sql security definer set search_path = '' as
  $$ delete from private.codes c where c.kind = 'link' and c.mark = code_mark and c.until > now() returning c.email $$;

-- ---- nobody can fill the database: besides how many things an account keeps, there is a limit on how large they are.
drop trigger enough_items on public.items;
create or replace function private.enough_items() returns trigger language plpgsql security definer set search_path = '' as $$
declare first boolean := new.owner is not distinct from private.founder();
begin
  if tg_op = 'INSERT' and not first
    and (select count(*) from (select 1 from public.items i where i.owner = new.owner limit 4000) x) >= 4000
    and not exists (select 1 from public.items i where i.owner = new.owner and i.kind = new.kind and i.id = new.id) then
    raise exception 'This vault holds as many items as it can';
  end if;
  if pg_column_size(new.data) > 4000 and (select sum(pg_column_size(i.data)) from public.items i where i.owner = new.owner) > (case when first then 150000000 else 30000000 end) then
    raise exception 'This vault holds as much as it can';
  end if;
  return new;
end $$;
create trigger enough_items before insert or update on public.items for each row execute function private.enough_items();

-- ---- a second lock on tables that only the functions above use
alter table private.settings enable row level security;
alter table private.attempts enable row level security;
alter table private.door enable row level security;
alter table private.codes enable row level security;
alter table private.blobs enable row level security;
alter table private.may_change enable row level security;

revoke all on function private.guard_password(), public.password_permit(text), public.password_is(uuid, text), public.log_out_others(uuid, uuid), public.signup_link_take(text) from public, anon, authenticated;
grant execute on function public.password_permit(text), public.password_is(uuid, text), public.log_out_others(uuid, uuid), public.signup_link_take(text) to service_role;

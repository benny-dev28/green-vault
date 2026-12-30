-- Everyone can have an account, each with a private vault of their own. The "signup" function sends a code to the
-- address first; only an address it let in can become an account, and nobody gets in before entering the code.
create table private.door (email text primary key, until timestamptz not null);
insert into private.settings (name, value) values
  ('room', '200000000'),    -- storage for each account
  ('others', '600000000'),  -- storage for all accounts together, besides the first one
  ('whole', '1000000000')   -- storage there is in total
  on conflict (name) do nothing;

drop trigger one_owner on auth.users;
drop function private.one_owner();
create function private.at_the_door() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.door d where d.email = lower(new.email) and d.until > now()) then
    raise exception 'Accounts are made on the sign-up page';
  end if;
  return new;
end $$;
create trigger at_the_door before insert on auth.users for each row execute function private.at_the_door();

-- Says whether an address is new, waiting for its code or already an account, and lets a new one in for an hour.
create function public.signup_admit(address text) returns text language plpgsql security definer set search_path = '' as $$
declare who text := lower(trim(address)); confirmed boolean;
begin
  delete from private.door where until < now();
  delete from auth.users where email_confirmed_at is null and last_sign_in_at is null and created_at < now() - interval '2 days';
  select u.email_confirmed_at is not null into confirmed from auth.users u where u.email = who limit 1;
  if confirmed then return 'known'; end if;
  insert into private.door values (who, now() + interval '1 hour') on conflict (email) do update set until = excluded.until;
  return case when confirmed is null then 'new' else 'waiting' end;
end $$;

-- ---- a fair share of the storage for everyone. The first account isn't held to the share.
create function private.founder() returns uuid language sql stable security definer set search_path = '' as
  $$ select id from auth.users where email_confirmed_at is not null order by created_at limit 1 $$;
create function private.setting(name text) returns bigint language sql stable security definer set search_path = '' as
  $$ select s.value::bigint from private.settings s where s.name = setting.name $$;
create function public.vault_room() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid(); first boolean := me = private.founder(); mine bigint; everyone bigint; others bigint; most bigint; free bigint;
begin
  select coalesce(sum(b) filter (where o = me::text), 0), coalesce(sum(b), 0), coalesce(sum(b) filter (where o <> private.founder()::text), 0) into mine, everyone, others
    from (select (storage.foldername(name))[1] o, (metadata ->> 'size')::bigint b from storage.objects where bucket_id = 'vault') x;
  most := case when first then private.setting('whole') else private.setting('room') end;
  free := least(most - mine, private.setting('whole') - everyone);
  if not first then free := least(free, private.setting('others') - others); end if;
  return jsonb_build_object('used', mine, 'max', most, 'left', greatest(free, 0));
end $$;
create function public.vault_has_room() returns boolean language sql stable security definer set search_path = '' as
  $$ select (public.vault_room() ->> 'left')::bigint > 0 $$;
drop policy "vault add" on storage.objects;
create policy "vault add" on storage.objects for insert to authenticated
  with check (bucket_id = 'vault' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.vault_has_room()));

create function private.enough_items() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.owner is distinct from private.founder()
    and (select count(*) from (select 1 from public.items i where i.owner = new.owner limit 4000) x) >= 4000
    and not exists (select 1 from public.items i where i.owner = new.owner and i.kind = new.kind and i.id = new.id) then
    raise exception 'This vault holds as many items as it can';
  end if;
  return new;
end $$;
create trigger enough_items before insert on public.items for each row execute function private.enough_items();

revoke all on function public.signup_admit(text), public.vault_room(), public.vault_has_room() from public, anon, authenticated;
revoke all on function private.at_the_door(), private.founder(), private.setting(text), private.enough_items() from public, anon, authenticated;
grant execute on function public.signup_admit(text) to service_role;
grant execute on function public.vault_room(), public.vault_has_room() to authenticated;

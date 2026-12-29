-- Green Vault on Supabase: one private vault, readable and writable only by the person who owns it.

create table public.items (
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('projects', 'folders', 'files', 'decisions', 'comments', 'mine')),
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 262144),
  updated_at timestamptz not null default now(),
  primary key (owner, kind, id)
);
alter table public.items enable row level security;
revoke all on public.items from anon;
grant select, insert, update, delete on public.items to authenticated;
create policy "owner only" on public.items for all to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
alter publication supabase_realtime add table public.items;

-- Files: a private bucket where each person can only reach the folder named after them.
insert into storage.buckets (id, name, public, file_size_limit) values ('vault', 'vault', false, 52428800);
create policy "vault read" on storage.objects for select to authenticated
  using (bucket_id = 'vault' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "vault add" on storage.objects for insert to authenticated
  with check (bucket_id = 'vault' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "vault delete" on storage.objects for delete to authenticated
  using (bucket_id = 'vault' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- This is a personal vault: the first person to sign up owns it, then sign-up closes.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create function private.one_owner() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(727274);
  if exists (select 1 from auth.users) then raise exception 'This vault already has an owner'; end if;
  return new;
end $$;
create trigger one_owner before insert on auth.users for each row execute function private.one_owner();

create function public.vault_is_open() returns boolean language sql stable security definer set search_path = '' as
  $$ select not exists (select 1 from auth.users) $$;
create function public.vault_bytes() returns bigint language sql stable security definer set search_path = '' as
  $$ select coalesce(sum((metadata ->> 'size')::bigint), 0)::bigint from storage.objects
     where bucket_id = 'vault' and (storage.foldername(name))[1] = auth.uid()::text $$;
revoke all on function public.vault_is_open(), public.vault_bytes() from public, anon, authenticated;
grant execute on function public.vault_is_open() to anon, authenticated, service_role;
grant execute on function public.vault_bytes() to authenticated;

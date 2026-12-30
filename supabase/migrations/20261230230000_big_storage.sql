-- The big storage (see supabase/functions/files). Each file is counted here before it is sent, so the total can never go
-- past what is free, however many people upload at once.
create table private.blobs (owner uuid not null, id text not null, size bigint not null check (size >= 0), kept boolean not null default false, at timestamptz not null default now(), primary key (owner, id));
create index blobs_waiting on private.blobs (at) where not kept;
insert into private.settings (name, value) values
  ('big_room', '2000000000'),    -- for each account
  ('big_others', '8000000000'),  -- for all accounts together, besides the first one
  ('big_whole', '9500000000')    -- in total, a little under the 10 GB that is free
  on conflict (name) do nothing;
create function public.blob_space(who uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare first boolean := coalesce(who = private.founder(), false); mine bigint; everyone bigint; others bigint; old bigint; most bigint; free bigint;
begin
  select coalesce(sum(b.size) filter (where b.owner = who), 0), coalesce(sum(b.size), 0), coalesce(sum(b.size) filter (where b.owner is distinct from private.founder()), 0) into mine, everyone, others from private.blobs b;
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0) into old from storage.objects o where o.bucket_id = 'vault' and (storage.foldername(o.name))[1] = who::text;
  most := private.setting(case when first then 'big_whole' else 'big_room' end);
  free := least(most - mine - old, private.setting('big_whole') - everyone);
  if not first then free := least(free, private.setting('big_others') - others); end if;
  return jsonb_build_object('used', mine + old, 'max', most, 'left', greatest(free, 0));
end $$;
create function public.blob_reserve(who uuid, blob text, bytes bigint) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(727275); -- one at a time, so two uploads can't both take the last of the room
  if bytes < 0 or bytes > (public.blob_space(who) ->> 'left')::bigint then return false; end if;
  insert into private.blobs (owner, id, size) values (who, blob, bytes);
  return true;
end $$;
-- True only when what arrived is exactly what was announced.
create function public.blob_keep(who uuid, blob text, bytes bigint) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update private.blobs b set kept = true where b.owner = who and b.id = blob and b.size = bytes;
  return found;
end $$;
create function public.blob_drop(who uuid, blob text) returns void language sql security definer set search_path = '' as
  $$ delete from private.blobs b where b.owner = who and b.id = blob $$;
create function public.blob_stale() returns table (owner uuid, id text) language sql stable security definer set search_path = '' as
  $$ select b.owner, b.id from private.blobs b where not b.kept and b.at < now() - interval '6 hours' order by b.at limit 20 $$;
revoke all on function public.blob_space(uuid), public.blob_reserve(uuid, text, bigint), public.blob_keep(uuid, text, bigint), public.blob_drop(uuid, text), public.blob_stale() from public, anon, authenticated;
grant execute on function public.blob_space(uuid), public.blob_reserve(uuid, text, bigint), public.blob_keep(uuid, text, bigint), public.blob_drop(uuid, text), public.blob_stale() to service_role;

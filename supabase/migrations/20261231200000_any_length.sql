-- Files of any size, sent in parts. Parts are counted as they are announced, so a video can start uploading while it is
-- still being made, and still nobody gets past their share.
alter table private.blobs add column upload text, add column parts jsonb not null default '{}';
create function public.blob_begin(who uuid, blob text, upload_id text) returns void language sql security definer set search_path = '' as
  $$ update private.blobs b set upload = upload_id where b.owner = who and b.id = blob and not b.kept $$;
-- Gives the upload these parts belong to, or nothing when there is no room for them. Announcing a part again replaces it.
create function public.blob_parts(who uuid, blob text, adds jsonb) returns text language plpgsql security definer set search_path = '' as $$
declare b private.blobs; more bigint; all_parts jsonb;
begin
  perform pg_advisory_xact_lock(727275);
  select * into b from private.blobs x where x.owner = who and x.id = blob and not x.kept and x.upload is not null;
  if b.id is null then raise exception 'no such upload'; end if;
  all_parts := b.parts || adds;
  more := greatest((select sum(v::bigint) from jsonb_each_text(all_parts) p(k, v)) - b.size, 0);
  if more > (public.blob_space(who) ->> 'left')::bigint then return null; end if;
  update private.blobs x set parts = all_parts, size = x.size + more, at = now() where x.owner = who and x.id = blob;
  return b.upload;
end $$;
-- True when no more arrived than was announced. From then on it counts for what it really weighs.
create function public.blob_done(who uuid, blob text, bytes bigint) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update private.blobs b set kept = true, size = bytes, upload = null, parts = '{}' where b.owner = who and b.id = blob and not b.kept and bytes <= b.size;
  return found;
end $$;
create function public.blob_upload(who uuid, blob text) returns text language sql stable security definer set search_path = '' as
  $$ select b.upload from private.blobs b where b.owner = who and b.id = blob and not b.kept $$;
drop function public.blob_stale();
create function public.blob_stale() returns table (owner uuid, id text, upload text) language sql stable security definer set search_path = '' as
  $$ select b.owner, b.id, b.upload from private.blobs b where not b.kept and b.at < now() - interval '6 hours' order by b.at limit 20 $$;
revoke all on function public.blob_begin(uuid, text, text), public.blob_parts(uuid, text, jsonb), public.blob_done(uuid, text, bigint), public.blob_upload(uuid, text), public.blob_stale() from public, anon, authenticated;
grant execute on function public.blob_begin(uuid, text, text), public.blob_parts(uuid, text, jsonb), public.blob_done(uuid, text, bigint), public.blob_upload(uuid, text), public.blob_stale() to service_role;

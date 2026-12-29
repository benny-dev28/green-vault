-- Review links. Clients never touch the database: the "review" function checks each request and answers for them.
alter table public.items drop constraint items_kind_check;
alter table public.items add constraint items_kind_check
  check (kind in ('projects', 'folders', 'files', 'decisions', 'comments', 'mine', 'shares', 'visits'));
create unique index items_share_token on public.items ((data ->> 'token')) where kind = 'shares';
create index items_project on public.items (owner, kind, (data ->> 'project_id'));
create index items_version on public.items (owner, (data ->> 'version_id')) where kind = 'comments';
grant select, insert, update, delete on public.items to service_role;

-- Counts attempts, so nobody can guess a link's password or flood a video with comments.
create table private.attempts (key text primary key, n integer not null, until timestamptz not null);
create function public.review_allow(key text, most integer, seconds integer) returns boolean
  language plpgsql security definer set search_path = '' as $$
declare total integer;
begin
  delete from private.attempts where until < now();
  insert into private.attempts as a values (review_allow.key, 1, now() + make_interval(secs => seconds))
    on conflict on constraint attempts_pkey do update set n = a.n + 1 returning a.n into total;
  return total <= most;
end $$;
create function public.review_visit(share_owner uuid, share_id text) returns void
  language sql security definer set search_path = '' as $$
  insert into public.items as i (owner, kind, id, data)
    values (share_owner, 'visits', share_id, jsonb_build_object('views', 1, 'last', floor(extract(epoch from now()) * 1000)))
  on conflict (owner, kind, id) do update
    set data = jsonb_build_object('views', (i.data ->> 'views')::int + 1, 'last', excluded.data -> 'last'), updated_at = now()
$$;
revoke all on function public.review_allow(text, integer, integer), public.review_visit(uuid, text) from public, anon, authenticated;
grant execute on function public.review_allow(text, integer, integer), public.review_visit(uuid, text) to service_role;

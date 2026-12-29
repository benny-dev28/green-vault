-- Clients can say who they are with their Google account. Links can require it, and remember who opened them.
create table private.settings (name text primary key, value text not null);
create function public.review_setting(name text) returns text language sql stable security definer set search_path = '' as
  $$ select s.value from private.settings s where s.name = review_setting.name $$;
drop function public.review_visit(uuid, text);
create function public.review_visit(share_owner uuid, share_id text, viewer_email text default null, viewer_name text default null) returns void
  language plpgsql security definer set search_path = '' as $$
declare
  ms bigint := floor(extract(epoch from now()) * 1000);
  who jsonb := case when viewer_email is null then '{}'::jsonb else jsonb_build_object(viewer_email, jsonb_build_object('name', viewer_name, 'last', ms)) end;
begin
  insert into public.items as i (owner, kind, id, data) values (share_owner, 'visits', share_id, jsonb_build_object('views', 1, 'last', ms, 'people', who))
  on conflict (owner, kind, id) do update set updated_at = now(), data = jsonb_build_object('views', coalesce((i.data ->> 'views')::int, 0) + 1, 'last', ms,
    'people', case when (select count(*) from jsonb_object_keys(coalesce(i.data -> 'people', '{}'))) < 500 then coalesce(i.data -> 'people', '{}') || who else i.data -> 'people' end);
end $$;
revoke all on function public.review_setting(text), public.review_visit(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.review_setting(text), public.review_visit(uuid, text, text, text) to service_role;

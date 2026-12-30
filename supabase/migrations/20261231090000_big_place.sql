-- Where the big storage is, kept once it has been found and tried out, so nobody waits for that again.
create function public.big_place(spot jsonb default null) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if spot is not null then insert into private.settings (name, value) values ('big_place', spot::text) on conflict (name) do update set value = excluded.value; end if;
  return (select s.value::jsonb from private.settings s where s.name = 'big_place');
end $$;
revoke all on function public.big_place(jsonb) from public, anon, authenticated;
grant execute on function public.big_place(jsonb) to service_role;

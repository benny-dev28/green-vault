-- The six digits people get by email. Each code stands in for the longer token that really confirms the address, works
-- once, for an hour, and is thrown away after a few wrong tries.
create table private.codes (email text not null, kind text not null, mark text not null, token text not null, tries integer not null default 0, until timestamptz not null, primary key (email, kind));
create function public.signup_code_put(address text, what text, code_mark text, real_token text) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from private.codes c where c.until < now();
  insert into private.codes (email, kind, mark, token, until) values (lower(trim(address)), what, code_mark, real_token, now() + interval '1 hour')
    on conflict (email, kind) do update set mark = excluded.mark, token = excluded.token, tries = 0, until = excluded.until;
end $$;
create function public.signup_code_try(address text, what text, code_mark text) returns text language plpgsql security definer set search_path = '' as $$
declare c private.codes;
begin
  update private.codes x set tries = x.tries + 1 where x.email = lower(trim(address)) and x.kind = what and x.until > now() returning * into c;
  if c.email is null then return null; end if;
  if c.mark = code_mark and c.tries <= 6 then
    delete from private.codes x where x.email = c.email and x.kind = c.kind;
    return c.token;
  end if;
  if c.tries >= 6 then delete from private.codes x where x.email = c.email and x.kind = c.kind; end if;
  return null;
end $$;
revoke all on function public.signup_code_put(text, text, text, text), public.signup_code_try(text, text, text) from public, anon, authenticated;
grant execute on function public.signup_code_put(text, text, text, text), public.signup_code_try(text, text, text) to service_role;

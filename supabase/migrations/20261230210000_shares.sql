-- Codes last five minutes. Each account may use half of all the storage, as long as there is some left for everyone.
create or replace function public.signup_code_put(address text, what text, code_mark text, real_token text) returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from private.codes c where c.until < now();
  insert into private.codes (email, kind, mark, token, until) values (lower(trim(address)), what, code_mark, real_token, now() + interval '5 minutes')
    on conflict (email, kind) do update set mark = excluded.mark, token = excluded.token, tries = 0, until = excluded.until;
end $$;
update private.settings set value = '500000000' where name = 'room';
update private.settings set value = '800000000' where name = 'others';

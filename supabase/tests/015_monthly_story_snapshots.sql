-- Synthetic, rollback-only cache contract. No model calls or personal ledger changes.
begin;
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select id,'authenticated','authenticated',email,'',now(),'{}','{}',now(),now() from (values
 ('a1500000-0000-4000-8000-000000000001'::uuid,'story-owner-a@example.test'),
 ('a1500000-0000-4000-8000-000000000002'::uuid,'story-owner-b@example.test'),
 ('a1500000-0000-4000-8000-000000000003'::uuid,'story-member@example.test')) f(id,email);
insert into public.households(id,name,created_by) values
 ('a1500000-1000-4000-8000-000000000001','Story household A','a1500000-0000-4000-8000-000000000001'),
 ('a1500000-1000-4000-8000-000000000002','Story household B','a1500000-0000-4000-8000-000000000002');
insert into public.household_members(household_id,display_name,member_type,profile_id)
values ('a1500000-1000-4000-8000-000000000001','Story member','user','a1500000-0000-4000-8000-000000000003');
do $$
declare caller text; fn regprocedure;
begin
  foreach caller in array array['authenticated','anon','service_role'] loop
    if has_table_privilege(caller,'private.monthly_story_snapshots','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') then
      raise exception 'Unexpected table permission for %', caller;
    end if;
    foreach fn in array array['public.get_monthly_story(date,text)'::regprocedure,
                              'public.put_monthly_story(date,text,jsonb)'::regprocedure] loop
      if has_function_privilege(caller,fn,'EXECUTE') <> (caller='authenticated') then
        raise exception 'Invalid RPC grant for %', caller;
      end if;
    end loop;
  end loop;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1500000-0000-4000-8000-000000000001',true);
do $$
declare d date := '2025-11-01'; s text := repeat('a',64); original jsonb := '{"data":"A","tag":"test-a"}';
begin
  if public.get_monthly_story(d,s) is not null then raise exception 'Unexpected cache hit'; end if;
  if public.put_monthly_story(d,s,original) is distinct from original
     then raise exception 'First write changed'; end if;
  if public.put_monthly_story(d,s,'{"data":"different"}') is distinct from original
     then raise exception 'Repeat replaced first story'; end if;
  if public.get_monthly_story(d,s) is distinct from original
     or public.get_monthly_story(d,repeat('b',64)) is not null
     or public.get_monthly_story('2025-12-01',s) is not null then
    raise exception 'Report key did not isolate the snapshot';
  end if;
  begin perform public.get_monthly_story(d+1,s); raise exception 'Accepted non-month date';
  exception when invalid_parameter_value then null; end;
  begin perform public.put_monthly_story(d,'input','{}'); raise exception 'Accepted invalid digest';
  exception when invalid_parameter_value then null; end;
  begin perform public.put_monthly_story(d,s,'[]'); raise exception 'Accepted invalid envelope';
  exception when invalid_parameter_value then null; end;
  begin perform public.put_monthly_story(d,s,jsonb_build_object('data',repeat('a',32768)));
    raise exception 'Accepted oversized envelope';
  exception when invalid_parameter_value then null; end;
  for i in 1..127 loop
    perform public.put_monthly_story(d,lpad(to_hex(i),64,'0'),'{}');
  end loop;
  begin perform public.put_monthly_story(d,repeat('b',64),'{}'); raise exception 'Monthly quota not enforced';
  exception when program_limit_exceeded then null; end;
  if public.put_monthly_story(d,s,original) is distinct from original then raise exception 'Existing story lost at quota'; end if;
end $$;
select set_config('request.jwt.claim.sub','a1500000-0000-4000-8000-000000000002',true);
do $$
begin
  if public.get_monthly_story('2025-11-01',repeat('a',64)) is not null then raise exception 'Cross-owner read'; end if;
  if public.put_monthly_story('2025-11-01',repeat('a',64),'{"data":"B"}') is distinct from '{"data":"B"}'::jsonb
    then raise exception 'Cross-owner collision'; end if;
end $$;
select set_config('request.jwt.claim.sub','a1500000-0000-4000-8000-000000000003',true);
do $$
begin
  begin perform public.get_monthly_story('2025-11-01',repeat('a',64)); raise exception 'Non-owner read';
  exception when insufficient_privilege then null; end;
  begin perform public.put_monthly_story('2025-11-01',repeat('a',64),'{}'); raise exception 'Non-owner write';
  exception when insufficient_privilege then null; end;
end $$;
rollback;

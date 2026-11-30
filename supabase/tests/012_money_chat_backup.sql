-- Synthetic owners and throwaway capabilities only. No external service, credentials or data.
begin;
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select id,'authenticated','authenticated',email,'',now(),'{}','{}',now(),now() from (values
 ('c1000000-0000-4000-8000-000000000001'::uuid,'backup-a@example.test'),
 ('c1000000-0000-4000-8000-000000000002'::uuid,'backup-b@example.test')) f(id,email);
insert into public.households(id,name,created_by) values
 ('c1000000-1000-4000-8000-000000000001','Backup A','c1000000-0000-4000-8000-000000000001'),
 ('c1000000-1000-4000-8000-000000000002','Backup B','c1000000-0000-4000-8000-000000000002');
do $$
begin
 if has_table_privilege('anon','private.money_backup_grants','SELECT')
   or has_table_privilege('authenticated','private.money_backup_grants','UPDATE')
   or has_function_privilege('anon','public.money_backup_settings(text,text)','EXECUTE')
   or has_function_privilege('anon','public.export_money_chat_bundle()','EXECUTE')
   or has_function_privilege('authenticated','public.money_backup_run(text,text)','EXECUTE')
   or not has_function_privilege('anon','public.money_backup_run(text,text)','EXECUTE')
   or (select proargnames from pg_catalog.pg_proc where oid='public.money_backup_run(text,text)'::regprocedure)
     is distinct from array['p_capability','p_action']::text[]
   or (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
       and proname='money_backup_run')<>1 then
   raise exception 'backup worker must have exactly one scoped RPC with no owner or table selector';
 end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
select public.money_chat_send('c1500000-1000-4000-8000-000000000001','Synthetic A note');
select public.money_backup_settings('enable',encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'));
select set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000002',true);
select public.money_chat_send('c1500000-1000-4000-8000-000000000002','Synthetic B note');
do $$
begin
 if public.money_backup_settings('status') is distinct from '{"enabled":false}'::jsonb then
   raise exception 'backup enrolled an unrelated account';
 end if;
end $$;
select public.money_backup_settings('enable',encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex'));

reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{"role":"anon"}',true);
do $$
declare b jsonb;
begin
 b:=public.money_backup_run(repeat('a',64),'export');
 if b#>>'{household,name}' is distinct from 'Backup A' or b#>>'{diary,0,text}' is distinct from 'Synthetic A note'
    or jsonb_array_length(b->'diary')<>1 or b::text like '%Synthetic B note%' then
   raise exception 'capability returned incorrect data';
 end if;
 if coalesce(current_setting('request.jwt.claim.sub',true),'')<>''
    or current_setting('request.jwt.claims',true)::jsonb is distinct from '{"role":"anon"}'::jsonb then
   raise exception 'backup did not clear internal owner identity';
 end if;
 begin perform public.money_backup_run(repeat('c',64),'export'); raise exception 'unknown capability was accepted';
 exception when insufficient_privilege then null; end;
 begin perform public.money_backup_run('invalid','export'); raise exception 'invalid capability was accepted';
 exception when insufficient_privilege then null; end;
 begin perform public.money_backup_run(repeat('a',64),'write'); raise exception 'unrecognized action was accepted';
 exception when invalid_parameter_value then null; end;
 perform public.money_backup_run(repeat('a',64),'saved');
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
select set_config('test_artha.last_good',public.money_backup_settings('status')->>'last_success',true);
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select public.money_backup_run(repeat('a',64),'failed');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
do $$
declare s jsonb:=public.money_backup_settings('status');
begin
 if s->>'last_result' is distinct from 'failed' or s->>'last_success' is null
    or s->>'last_success' is distinct from current_setting('test_artha.last_good')
    or s->>'last_attempt' is null or s ?| array['capability','capability_hash','owner_id'] then
   raise exception 'failed attempt erased prior good status or disclosed credential material';
 end if;
 perform public.money_backup_settings('disable');
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
 begin perform public.money_backup_run(repeat('a',64),'export'); raise exception 'disabled grant still works';
 exception when insufficient_privilege then null; end;
 if public.money_backup_run(repeat('b',64),'export')#>>'{household,name}' is distinct from 'Backup B' then
   raise exception 'disabling one owner disabled another';
 end if;
end $$;
rollback;

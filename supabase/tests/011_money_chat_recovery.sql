-- Real v2 round trip, in a rolled-back transaction and two fictional accounts.
begin;
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select id,'authenticated','authenticated',email,'',now(),'{}','{}',now(),now() from
 (values ('b0000000-0000-4000-8000-000000000001'::uuid,'bundle-a@example.test'),
         ('b0000000-0000-4000-8000-000000000002'::uuid,'bundle-b@example.test')) as u(id,email);
insert into public.households(id,name,created_by) values
 ('b1000000-0000-4000-8000-000000000001','Recovery source','b0000000-0000-4000-8000-000000000001');
insert into public.accounts(id,household_id,name,account_type,opening_balance_paise) values
 ('b2000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','Test bank','bank',1234);
insert into public.categories(id,household_id,name,category_type) values
 ('b3000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001','Test food','expense');
insert into public.money_chat_messages(owner_id,household_id,id,text,status,created_at,updated_at) values(
 'b0000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000001',
 'b4000000-0000-4000-8000-000000000004','Old conversation','answered',now()-interval '40 days',now()-interval '40 days');
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare m public.money_chat_messages; b jsonb;
begin
 perform public.money_chat_send('b4000000-0000-4000-8000-000000000001','Buy snack');
 select * into m from public.money_chat_confirm('b4000000-0000-4000-8000-000000000001',1,
   '{"kind":"expense","description":"Test snack","amount_paise":500,"personal_share_paise":500,"splits":[],
     "source_account_id":"b2000000-0000-4000-8000-000000000001","category":"Test food","occurred_at":"2026-11-30T11:00:00+05:30"}');
 perform public.money_chat_send('b4000000-0000-4000-8000-000000000002','Unconfirmed snack');
 perform public.money_chat_update('b4000000-0000-4000-8000-000000000002',1,'pending',
   '{"sourceAccountId":"b2000000-0000-4000-8000-000000000001","merchant":"b2000000-0000-4000-8000-000000000001"}',null);
 perform public.money_chat_send('b4000000-0000-4000-8000-000000000003','What did I record?');
 perform public.money_chat_update('b4000000-0000-4000-8000-000000000003',1,'answered',
   jsonb_build_object('rows',jsonb_build_array(jsonb_build_object('id',m.receipt_id))),'One purchase');
 b:=public.export_money_chat_bundle();
 if b->>'schema_version'<>'2' or jsonb_array_length(b->'diary')<>4
   or (b->'diary'->0) ?| array['owner_id','household_id'] then raise exception 'export shape'; end if;
 perform set_config('test_artha.fixture',b::text,true);
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
do $$
declare b jsonb:=current_setting('test_artha.fixture')::jsonb;
 r jsonb; replay jsonb; bad jsonb; m public.money_chat_messages; bank uuid; saved uuid;
begin
 bad:=b||jsonb_build_object('diary',(b->'diary')||jsonb_build_array(
    (b->'diary'->0)||jsonb_build_object('id',gen_random_uuid(),'status','confirmed','receipt_id',gen_random_uuid())));
 begin perform public.restore_money_chat_bundle(bad,'test-invalid-bundle');
   raise exception 'bad reference accepted'; exception when invalid_parameter_value then null; end;
 if public.get_current_household() is not null then raise exception 'partial restore'; end if;
 r:=public.restore_money_chat_bundle(b,'test-valid-bundle');
 if (r->'summary'->>'diary')::int<>4 then raise exception 'wrong diary count'; end if;
 select id into strict bank from public.accounts where name='Test bank';
 select * into strict m from public.money_chat_messages where text='Buy snack';
 saved:=m.receipt_id;
 if m.status<>'confirmed' or (public.get_ledger_activity(public.get_current_household(),saved)->>'amount_paise')::int<>500
   or bank::text='b2000000-0000-4000-8000-000000000001' or (m.draft->>'source_account_id')::uuid<>bank then
   raise exception 'lost receipt or wrong confirmation reference'; end if;
 select * into strict m from public.money_chat_messages where text='Unconfirmed snack';
 if (m.draft->>'sourceAccountId')::uuid<>bank or m.draft->>'merchant'<>'b2000000-0000-4000-8000-000000000001'
   or m.receipt_id is not null then raise exception 'draft references/text corruption'; end if;
 if not exists(select from public.money_chat_messages where (draft#>>'{rows,0,id}')::uuid=saved)
   or (select count(*) from public.money_chat_list('archive','Old',null,null,20))<>1 then
   raise exception 'lost answer evidence or archive'; end if;
 replay:=public.restore_money_chat_bundle(b,'test-valid-bundle');
 if replay->>'idempotent_replay'<>'true' or replay->>'household_id'<>r->>'household_id' then raise exception 'replay'; end if;
 begin perform public.restore_money_chat_bundle(b||'{"diary":[]}','test-valid-bundle');
   raise exception 'changed replay'; exception when sqlstate 'PT409' then null; end;
 if (select count(*) from public.transactions)<>1 then raise exception 'duplicated financial rows'; end if;
end $$;
rollback;

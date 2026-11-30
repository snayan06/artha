-- All fixtures are synthetic. Never commit rows to the application ledger.
begin;
insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at,
                       raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  select id,'authenticated','authenticated',email,'',now(),'{}','{}',now(),now() from
  (values ('90000000-0000-4000-8000-000000000001'::uuid,'diary-a@example.test'),
          ('90000000-0000-4000-8000-000000000002'::uuid,'diary-b@example.test')) a(id,email);
insert into public.households(id,name,created_by) values
 ('91000000-0000-4000-8000-000000000001','Test A','90000000-0000-4000-8000-000000000001'),
 ('91000000-0000-4000-8000-000000000002','Test B','90000000-0000-4000-8000-000000000002');
insert into public.accounts(id,household_id,name,account_type) values
 ('92000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','Test bank','bank'),
 ('92000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','Test card','credit_card');
insert into public.categories(id,household_id,name,category_type) values
 ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','Sample food','expense'),
 ('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','Sample salary','income');

insert into public.money_chat_messages(owner_id,household_id,id,text,status,created_at,updated_at)
 select '90000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001',
        id, note, state, now()-interval '40 days',now()-interval '40 days' from (values
   ('94000000-0000-4000-8000-000000000003'::uuid,'Older question','answered'),
   ('94000000-0000-4000-8000-000000000004'::uuid,'Older draft','pending')) v(id,note,state);
set local role authenticated;
select set_config('request.jwt.claim.sub','90000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare id_a uuid:='94000000-0000-4000-8000-000000000001';
 id_b uuid:='94000000-0000-4000-8000-000000000002';
 row_a public.money_chat_messages; row_b public.money_chat_messages;
 d jsonb := '{"kind":"expense","amount_paise":27500,"personal_share_paise":27500,
  "description":"Test grocery","category":"sample FOOD","source_account_id":"92000000-0000-4000-8000-000000000001",
  "occurred_at":"2026-11-28T12:00:00+05:30","splits":[]}';
begin
  if has_table_privilege('authenticated','public.money_chat_messages','INSERT')
    or has_table_privilege('authenticated','public.money_chat_messages','UPDATE')
    or has_table_privilege('anon','public.money_chat_messages','SELECT')
    or has_function_privilege('anon','public.money_chat_confirm(uuid,integer,jsonb)','EXECUTE') then
    raise exception 'unsafe diary grants';
  end if;
  if (select count(*) from public.money_chat_list('archive','OLDER QUESTION',null,null,20))<>1
    or (select count(*) from public.money_chat_list('recent','older draft',null,null,20))<>1
    or exists(select from public.money_chat_list('archive','older draft',null,null,20)) then
    raise exception 'archive must preserve old receipts and retain unfinished notes in recent';
  end if;
  perform public.money_chat_send(id_a,'275 grocery');
  perform public.money_chat_send(id_a,'275 grocery');
  begin perform public.money_chat_send(id_a,'different'); raise exception 'replay changed note';
    exception when sqlstate 'PT409' then null; end;
  select * into row_a from public.money_chat_update(id_a,1,'pending','{"amount":275}',null);
  begin perform public.money_chat_update(id_a,1,'cancelled',null,null); raise exception 'stale edit';
    exception when sqlstate 'PT409' then null; end;
  begin perform public.money_chat_confirm(id_a,2,d||'{"category":"missing"}'); raise exception 'faulty confirm';
    exception when invalid_parameter_value then null; end;
  if exists(select 1 from public.transactions where merchant='Test grocery') then raise exception 'draft wrote money'; end if;
  select * into row_a from public.money_chat_confirm(id_a,2,d);
  select * into row_b from public.money_chat_confirm(id_a,2,d);
  if row_a.status<>'confirmed' or row_a.receipt_id is null or row_a.receipt_id<>row_b.receipt_id
    or (public.get_ledger_activity('91000000-0000-4000-8000-000000000001',row_a.receipt_id)->>'kind') is distinct from 'expense'
    or (select count(*) from public.transactions where merchant='Test grocery')<>1 then
    raise exception 'duplicate retry, bad receipt, or lost ledger write';
  end if;
  begin perform public.money_chat_confirm(id_a,2,d||'{"amount_paise":100}'); raise exception 'mismatched retry accepted';
    exception when sqlstate 'PT409' then null; end;
  perform public.money_chat_send(id_b,'test card repayment');
  select * into row_b from public.money_chat_confirm(id_b,1,d||'{"kind":"transfer",
    "destination_account_id":"92000000-0000-4000-8000-000000000002"}');
  if (public.get_ledger_activity('91000000-0000-4000-8000-000000000001',row_b.receipt_id)->>'kind')
     is distinct from 'transfer' then raise exception 'missing logical transfer receipt'; end if;
  perform public.money_chat_send('94000000-0000-4000-8000-000000000005','salary received');
  select * into row_b from public.money_chat_confirm('94000000-0000-4000-8000-000000000005',1,
    d||'{"kind":"income","category":"Sample salary","amount_paise":4200000,"personal_share_paise":4200000}');
  if (public.get_ledger_activity('91000000-0000-4000-8000-000000000001',row_b.receipt_id)->>'kind')
     is distinct from 'income' then raise exception 'missing income receipt'; end if;
  if (select count(*) from public.transactions where direction='expense')<>1 then
    raise exception 'salary/repayment counted as spending'; end if;
  select * into row_b from public.money_chat_list('recent','',null,null,1);
  if not exists(select from public.money_chat_list('recent','',row_b.created_at,row_b.id,20)) then
    raise exception 'lost next page'; end if;
end $$;
select set_config('request.jwt.claim.sub','90000000-0000-4000-8000-000000000002',true);
do $$
begin
 if exists(select from public.money_chat_messages)
   or exists(select from public.money_chat_list('archive','',null,null,40)) then
   raise exception 'second owner saw first diary'; end if;
 begin perform public.money_chat_update('94000000-0000-4000-8000-000000000001',1,'answered',null,'test');
   raise exception 'second owner changed first diary'; exception when sqlstate 'PT404' then null; end;
 -- Send ids are scoped: a collision can neither leak text nor block a new owner's note.
 perform public.money_chat_send('94000000-0000-4000-8000-000000000001','independent note');
 if (select count(*) from public.money_chat_messages)<>1 then raise exception 'second owner diary failed'; end if;
end $$;
rollback;

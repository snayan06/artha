-- Synthetic, rollback-only: reconcile every source, the India month, and private owner access.
begin;
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select id,'authenticated','authenticated',email,'',now(),'{}','{}',now(),now() from (values
 ('a1400000-0000-4000-8000-000000000001'::uuid,'monthly-a@example.test'),
 ('a1400000-0000-4000-8000-000000000002'::uuid,'monthly-b@example.test'),
 ('a1400000-0000-4000-8000-000000000003'::uuid,'monthly-member@example.test')) f(id,email);
insert into public.households(id,name,created_by) values
 ('a1400000-1000-4000-8000-000000000001','Test household A','a1400000-0000-4000-8000-000000000001'),
 ('a1400000-1000-4000-8000-000000000002','Test household B','a1400000-0000-4000-8000-000000000002');
insert into public.household_members(id,household_id,display_name,member_type,profile_id) values
 ('a1400000-0100-4000-8000-000000000003','a1400000-1000-4000-8000-000000000001',
  'Test member','user','a1400000-0000-4000-8000-000000000003');

do $$
declare
  house constant uuid := 'a1400000-1000-4000-8000-000000000001';
  owner_id constant uuid := 'a1400000-0000-4000-8000-000000000001';
  member_id uuid;
  other_member constant uuid := 'a1400000-0100-4000-8000-000000000003';
  bank_id constant uuid := 'a1400000-1100-4000-8000-000000000001';
  card_id constant uuid := 'a1400000-1100-4000-8000-000000000002';
  food_id uuid := gen_random_uuid();
  pay_id uuid := gen_random_uuid();
  txn uuid;
  item record;
begin
  select id into strict member_id from public.household_members
    where household_id=house and profile_id=owner_id;
  insert into public.accounts(id,household_id,name,account_type) values
    (bank_id,house,'Test bank','bank'),(card_id,house,'Test card','credit_card'),
    ('a1400000-1100-4000-8000-000000000003',house,'Test cash','cash');
  insert into public.categories(id,household_id,name,category_type) values
    (food_id,house,'Meals','expense'),(pay_id,house,'Deposits','income');
  for item in select * from (values
    -- Nov 1 local midnight is included, Dec 1 local midnight is excluded.
    ('Prior month', 'expense', 90,90, bank_id, '2025-10-31 18:29:59Z'::timestamptz),
    ('Shared lunch','expense',8000,4000,card_id,'2025-10-31 18:30:00Z'),
    (null,'expense',2300,2300,bank_id,'2025-11-30 18:29:59.999999Z'),
    ('Next month','expense',80,80,bank_id,'2025-11-30 18:30:00Z'),
    ('Today, captured without time','expense',20,20,bank_id,((now() at time zone 'Asia/Kolkata')::date
       +time '23:59:59.999999') at time zone 'Asia/Kolkata'),
    ('Tomorrow','expense',30,30,bank_id,((now() at time zone 'Asia/Kolkata')::date
       +1)::timestamp at time zone 'Asia/Kolkata'),
    ('Salary','income',15000,15000,bank_id,'2025-11-05 12:00Z'),
    ('Refund received','income',500,500,card_id,'2025-11-05 15:00Z'),
    ('Pending refund','income',10,10,bank_id,'2025-11-05 16:00Z'),
    ('A transfer back','settlement_in',150,0,bank_id,'2025-11-12 01:00Z'),
    (null,'settlement_out',120,0,bank_id,'2025-11-13 01:00Z')
  ) as f(label,kind,gross,personal,account_id,at_time) loop
    txn := gen_random_uuid();
    insert into public.transactions(id,household_id,account_id,category_id,direction,amount_paise,
      occurred_at,merchant,note,created_by,paid_by_member_id,idempotency_key,request_hash)
    values(txn,house,item.account_id,
      case item.kind when 'expense' then food_id when 'income' then pay_id end,
      item.kind,item.gross,item.at_time,item.label,'sensitive raw source',owner_id,member_id,
      'month-fixture-'||txn::text,repeat('a',64));
    if item.personal>0 then
      insert into public.transaction_splits(household_id,transaction_id,member_id,amount_paise)
      values(house,txn,member_id,item.personal);
      if item.personal<item.gross then
        insert into public.transaction_splits(household_id,transaction_id,member_id,amount_paise)
        values(house,txn,other_member,item.gross-item.personal);
      end if;
    end if;
  end loop;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1400000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select * from public.create_transfer('a1400000-1000-4000-8000-000000000001',
  'a1400000-1100-4000-8000-000000000001','a1400000-1100-4000-8000-000000000002',
  4100,'INR','2025-11-10 12:00Z','monthly-card-pay','private repayment note');
select * from public.create_transfer('a1400000-1000-4000-8000-000000000001',
  'a1400000-1100-4000-8000-000000000001','a1400000-1100-4000-8000-000000000003',
  700,'INR','2025-11-10 12:00Z','monthly-cash-transfer','private transfer note');
do $$
declare r jsonb; first_entry jsonb; last_entry jsonb;
  fn regprocedure := 'public.monthly_money_review(date)'::regprocedure;
begin
  if has_function_privilege('anon',fn,'EXECUTE') or has_function_privilege('service_role',fn,'EXECUTE')
    or not has_function_privilege('authenticated',fn,'EXECUTE') then
    raise exception 'Invalid monthly report execution permissions';
  end if;
  r := public.monthly_money_review('2025-11-01');
  if public.money_review_window('2025-11-30','2025-12-01') is distinct from
    jsonb_build_array(r, public.monthly_money_review('2025-12-01')) then
    raise exception 'Date window did not return the two owner-scoped month sources';
  end if;
  if has_function_privilege('anon','public.money_review_window(date,date)','EXECUTE')
     or has_function_privilege('service_role','public.money_review_window(date,date)','EXECUTE') then
    raise exception 'Window must only run for signed-in owners';
  end if;
  first_entry := r#>'{categories,0,entries,0}'; last_entry := r#>'{categories,0,entries,1}';
  if not (r @> '{"month":"2025-11","purchase_count":2,"spend_paise":6300,"income_paise":15000,
                  "refund_paise":500,"card_repaid_paise":4100,
                  "categories":[{"label":"Meals","amount_paise":6300}]}'::jsonb)
    or jsonb_array_length(r->'categories')<>1 or jsonb_array_length(r#>'{categories,0,entries}')<>2
    or jsonb_array_length(r->'other_activity')<>7
    or not (first_entry @> '{"label":"Purchase","date":"2025-11-30","personal_share_paise":2300}'::jsonb)
    or not (last_entry @> '{"label":"Shared lunch","date":"2025-11-01","account":"Test card",
                           "amount_paise":8000,"personal_share_paise":4000}'::jsonb)
    or not ((r->'other_activity') @> '[{"kind":"card_repayment","amount_paise":4100,
                "account":"Test bank","destination_account":"Test card","personal_share_paise":null},
                {"kind":"transfer","amount_paise":700},{"kind":"settlement_in","amount_paise":150},
                {"kind":"settlement_out","amount_paise":120},{"kind":"refund_needs_review","label":"Pending refund"}]'::jsonb)
    or r::text ~ 'sensitive raw|private repayment|private transfer|Prior month|Next month' then
    raise exception 'Incorrect monthly report or leaked source notes: %',r;
  end if;
  if public.monthly_money_review('2025-10-01')->>'spend_paise' <> '90'
    or public.monthly_money_review('2025-12-01')->>'spend_paise' <> '80' then
    raise exception 'IST month boundary misplaced a purchase';
  end if;
  r := public.monthly_money_review(date_trunc('month',now() at time zone 'Asia/Kolkata')::date);
  if r->>'purchase_count'<>'1' or r->>'spend_paise'<>'20' then
    raise exception 'Month-to-date must include today in full but not tomorrow';
  end if;
  begin perform public.monthly_money_review(null); raise exception 'Null month accepted'; exception when sqlstate '22023' then null; end;
  begin perform public.monthly_money_review('2025-11-02'); raise exception 'Non-first date accepted'; exception when sqlstate '22023' then null; end;
  begin perform public.monthly_money_review((date_trunc('month',now() at time zone 'Asia/Kolkata')+interval '1 month')::date);
    raise exception 'Future month accepted'; exception when sqlstate '22023' then null; end;
end;
$$;
select set_config('request.jwt.claim.sub','a1400000-0000-4000-8000-000000000002',true);
do $$
begin
  if public.monthly_money_review('2025-11-01') <> '{"month":"2025-11","purchase_count":0,"spend_paise":0,
    "income_paise":0,"refund_paise":0,"card_repaid_paise":0,"categories":[],"other_activity":[]}'::jsonb then
    raise exception 'Other owner saw foreign activity or null arrays';
  end if;
  if public.money_review_window('2025-11-01','2025-11-30') is distinct from
    jsonb_build_array(public.monthly_money_review('2025-11-01')) then
    raise exception 'Window disclosed another owner ledger';
  end if;
end;
$$;
select set_config('request.jwt.claim.sub','a1400000-0000-4000-8000-000000000003',true);
do $$
begin
  perform public.monthly_money_review('2025-11-01'); raise exception 'Non-owner accessed household review';
exception when insufficient_privilege then null; end;
$$;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  perform public.monthly_money_review('2025-11-01'); raise exception 'Missing identity received a report';
exception when insufficient_privilege then null; end;
$$;
rollback;

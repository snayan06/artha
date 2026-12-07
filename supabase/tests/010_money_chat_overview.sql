-- Rollback-only; synthetic purchases exercise a complete aggregate over the old 1,000-row cap.
begin;
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select id,'authenticated','authenticated',email,'',now(),'{}','{}',now(),now() from (values
 ('a1000000-0000-4000-8000-000000000001'::uuid,'chart-a@example.test'),
 ('a1000000-0000-4000-8000-000000000002'::uuid,'chart-b@example.test')) f(id,email);
insert into public.households(id,name,created_by) values
 ('a1000000-1000-4000-8000-000000000001','Chart A','a1000000-0000-4000-8000-000000000001'),
 ('a1000000-1000-4000-8000-000000000002','Chart B','a1000000-0000-4000-8000-000000000002');
insert into public.accounts(id,household_id,name,account_type) values
 ('a1000000-1100-4000-8000-000000000001','a1000000-1000-4000-8000-000000000001','Chart cash','cash'),
 ('a1000000-1100-4000-8000-000000000002','a1000000-1000-4000-8000-000000000001','Chart card','credit_card'),
 ('a1000000-1100-4000-8000-000000000003','a1000000-1000-4000-8000-000000000001','Chart bank','bank');
insert into public.categories(id,household_id,name,category_type) values
 ('a1000000-1200-4000-8000-000000000001','a1000000-1000-4000-8000-000000000001','Chart food','expense');
with added as (
  insert into public.transactions(household_id,category_id,account_id,direction,
    amount_paise,occurred_at,merchant,metadata,created_by,paid_by_member_id,idempotency_key,request_hash)
  select hm.household_id,'a1000000-1200-4000-8000-000000000001',
    'a1000000-1100-4000-8000-000000000001','expense',100,
    case when n=0 then '2026-10-31 18:29:59Z'::timestamptz else '2026-10-31 18:30:00Z'::timestamptz end,
    case when n%2=0 then 'Sample Shop' else 'sample shop' end,
    '{"tags":[{"name":"delivery"}]}'::jsonb, hm.profile_id,hm.id,
    'chart-test-' || n::text, lpad(to_hex(n),64,'0')
  from public.household_members hm cross join generate_series(0,1001) n
  where hm.profile_id='a1000000-0000-4000-8000-000000000001'
  returning household_id,id,paid_by_member_id
)
insert into public.transaction_splits(household_id,transaction_id,member_id,amount_paise)
select household_id,id,paid_by_member_id,100 from added;
-- One bank purchase and one card purchase in a separate month. Their account movements
-- and later bill payment must not change how much the owner actually spent.
with added as (
  insert into public.transactions(household_id,category_id,account_id,direction,
    amount_paise,occurred_at,merchant,created_by,paid_by_member_id,idempotency_key,request_hash)
  select hm.household_id,'a1000000-1200-4000-8000-000000000001',sample.account_id,
    'expense',sample.amount,'2025-07-04T12:00:00Z','Chart purchase',hm.profile_id,hm.id,
    'position-purchase-'||sample.amount,lpad(to_hex(sample.amount),64,'0')
  from public.household_members hm cross join (values
    ('a1000000-1100-4000-8000-000000000002'::uuid,700),
    ('a1000000-1100-4000-8000-000000000003'::uuid,300)
  ) sample(account_id,amount) where hm.profile_id='a1000000-0000-4000-8000-000000000001'
  returning household_id,id,paid_by_member_id,amount_paise
)
insert into public.transaction_splits(household_id,transaction_id,member_id,amount_paise)
select household_id,id,paid_by_member_id,amount_paise from added;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select * from public.create_transfer('a1000000-1000-4000-8000-000000000001',
  'a1000000-1100-4000-8000-000000000003','a1000000-1100-4000-8000-000000000002',
  700,'INR','2025-07-06T12:00:00Z','position-card-repayment','Pay chart card bill');
do $$
declare result jsonb;
  fn regprocedure := 'public.money_chat_overview(date,text,uuid,text,text,text,integer)'::regprocedure;
begin
  if has_function_privilege('anon',fn,'execute') or has_function_privilege('service_role',fn,'execute')
    or not has_function_privilege('authenticated',fn,'execute') then
    raise exception 'Unexpected chart execution privileges';
  end if;
  result := public.money_chat_overview('2026-11-01','chart FOOD',
    'a1000000-1100-4000-8000-000000000001','DELIVERY','expense','sample Shop',1000);
  if (result->>'spend_paise')::int <> 100100 or (result->>'source_count')::int <> 1001
     or (result->>'has_more')::boolean or result#>>'{entries,0,occurred_on}' <> '2026-11-01'
     or jsonb_array_length(result->'entries') <> 1
     or jsonb_array_length(result->'merchants') <> 1 then
    raise exception 'Last page must agree with the full scoped aggregate and India date';
  end if;
  result := public.money_chat_overview('2026-10-01');
  if (result->>'spend_paise')::int <> 100 then raise exception 'India-time month boundary failed'; end if;
  result := public.money_chat_overview('2026-11-01',p_search=>'%');
  if (result->>'source_count')::int <> 0 then raise exception 'Search must be a literal'; end if;
  result := public.money_chat_overview('2026-11-01',p_kind=>'income');
  if (result->>'income_count')::int <> 0 then raise exception 'Missing income is not a recorded entry'; end if;
  result := public.money_chat_overview('2025-07-01');
  if (result->>'spend_paise')::int <> 1000 or (result->>'expense_count')::int <> 2
     or jsonb_array_length(result->'entries') <> 2 or (result->>'income_count')::int <> 0 then
    raise exception 'Count the bank and card purchase once each, excluding both card repayment legs';
  end if;
end;
$$;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000002',true);
do $$
begin
  if (public.money_chat_overview('2026-11-01')->>'source_count')::int <> 0 then
    raise exception 'Chart leaked entries across household owners';
  end if;
end;
$$;
rollback;

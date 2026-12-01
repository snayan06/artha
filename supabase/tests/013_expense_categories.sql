-- Fictional fixtures; every change is rolled back.
begin;
insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at,
                       raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id, 'authenticated', 'authenticated', email, '', now(), '{}', '{}', now(), now()
from (values
  ('d1000000-0000-4000-8000-000000000001'::uuid,'labels-a@example.test'),
  ('d1000000-0000-4000-8000-000000000002'::uuid,'labels-b@example.test')
) t(id,email);
insert into public.households(id,name,created_by) values
  ('d2000000-0000-4000-8000-000000000001','A','d1000000-0000-4000-8000-000000000001'),
  ('d2000000-0000-4000-8000-000000000002','B','d1000000-0000-4000-8000-000000000002');
insert into public.accounts(id,household_id,name,account_type) values
  ('d3000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','Example card','credit_card');
insert into public.categories(id,household_id,name,category_type,is_archived) values
  ('d4000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','Other','both',false),
  ('d4000000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000001','Salary','income',false),
  ('d4000000-0000-4000-8000-000000000003','d2000000-0000-4000-8000-000000000001','Past trips','expense',true),
  ('d4000000-0000-4000-8000-000000000004','d2000000-0000-4000-8000-000000000002','Other','both',false);
set local role authenticated;
select set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare
  note_id uuid := 'd5000000-0000-4000-8000-000000000001';
  c uuid; tx uuid; before_row jsonb; before_splits jsonb;
  income_tx uuid;
  original_cat uuid := 'd4000000-0000-4000-8000-000000000001';
begin
  if has_function_privilege('anon','public.ensure_expense_category(text)','EXECUTE') or
     has_function_privilege('anon','public.set_expense_category(uuid,uuid,uuid)','EXECUTE') or
     has_table_privilege('authenticated','public.transactions','UPDATE') then
    raise exception 'unexpected write grants';
  end if;
  c := (public.ensure_expense_category(' Weekend   Trips ')->>'id')::uuid;
  if public.ensure_expense_category('Weekend trips') is distinct from
     jsonb_build_object('id',c,'name','Weekend Trips','kind','expense') then
    raise exception 'noncanonical repeated category';
  end if;
  begin perform public.ensure_expense_category('SALARY'); raise exception 'income name collision';
    exception when sqlstate 'PT409' then null; end;
  begin perform public.ensure_expense_category(' '); raise exception 'accepted blank';
    exception when invalid_parameter_value then null; end;
  if exists(select 1 from public.transactions) then raise exception 'creating category posted money'; end if;
  perform public.money_chat_send(note_id,'sample guesthouse');
  select receipt_id into strict tx from public.money_chat_confirm(note_id,1,
    '{"kind":"expense","description":"Sample guesthouse","amount_paise":7800,"personal_share_paise":7800,
      "category":"Other","source_account_id":"d3000000-0000-4000-8000-000000000001",
      "occurred_at":"2026-11-01T12:22:12+05:30","splits":[],"notes":"test only",
      "metadata":{"attributes":[],"evidence":{}},"tags":[]}');
  select to_jsonb(t)-'category_id' into before_row from public.transactions t where id=tx;
  select jsonb_agg(to_jsonb(s) order by s.id) into before_splits from public.transaction_splits s where transaction_id=tx;
  begin perform public.set_expense_category(tx,'d4000000-0000-4000-8000-000000000003');
    raise exception 'assigned archived'; exception when sqlstate 'PT404' then null; end;
  begin perform public.set_expense_category(tx,'d4000000-0000-4000-8000-000000000004');
    raise exception 'assigned foreign category'; exception when sqlstate 'PT404' then null; end;
  begin perform public.set_expense_category(tx,'d4000000-0000-4000-8000-000000000002');
    raise exception 'assigned income'; exception when sqlstate 'PT404' then null; end;
  perform public.set_expense_category(tx,c,original_cat);
  perform public.set_expense_category(tx,c,original_cat);
  begin perform public.set_expense_category(tx,original_cat,original_cat);
    raise exception 'stale changed'; exception when sqlstate 'PT409' then null; end;
  if not exists(select from public.transactions t where id=tx and category_id=c and to_jsonb(t)-'category_id'=before_row)
    or before_splits is distinct from (select jsonb_agg(to_jsonb(s) order by s.id) from public.transaction_splits s where transaction_id=tx)
    or (select count(*) from public.audit_events where entity_id=tx and action='category_changed')<>1
    or (select count(*) from public.audit_events where entity_id=c and action='created')<>1 then
    raise exception 'category correction moved money or produced extra audit events';
  end if;
  perform public.money_chat_send('d5000000-0000-4000-8000-000000000002','sample income');
  select receipt_id into strict income_tx from public.money_chat_confirm('d5000000-0000-4000-8000-000000000002',1,
    '{"kind":"income","description":"Example earnings","amount_paise":35000,"personal_share_paise":35000,
      "category":"Salary","source_account_id":"d3000000-0000-4000-8000-000000000001",
      "occurred_at":"2026-11-02T09:20:22+05:30","splits":[]}');
  begin perform public.set_expense_category(income_tx,c);
    raise exception 'edited income as an expense'; exception when sqlstate 'PT404' then null; end;
  perform set_config('request.jwt.claim.sub','d1000000-0000-4000-8000-000000000002',true);
  begin perform public.set_expense_category(tx,'d4000000-0000-4000-8000-000000000004');
    raise exception 'cross-household edit'; exception when sqlstate 'PT404' then null; end;
end $$;
rollback;

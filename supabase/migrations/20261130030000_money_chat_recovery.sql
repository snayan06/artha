-- A v2 bundle includes the entire private diary in the same statement snapshot as
-- the canonical ledger. V1 functions stay intact for old app versions and files.
create function public.export_money_chat_bundle() returns jsonb
language sql stable security definer set search_path='' as $$
  select public.export_household_bundle() || jsonb_build_object('schema_version',2,
    'diary',coalesce((select jsonb_agg(to_jsonb(m)-'owner_id'-'household_id' order by m.created_at,m.id)
      from public.money_chat_messages m where m.owner_id=auth.uid()
      and m.household_id=private.chat_owner_household()),'[]'::jsonb))
$$;
revoke all on function public.export_money_chat_bundle() from public, anon, authenticated, service_role;
grant execute on function public.export_money_chat_bundle() to authenticated;

-- Only the owner restore RPC can record/replay this operation. Imported historic
-- audit entries (including previous backup events) never grant a replay.
create table private.money_chat_recovery_receipts(
  owner_id uuid not null references auth.users(id) on delete cascade,
  request_key text not null, bundle_hash text not null, result jsonb not null,
  primary key(owner_id,request_key)
);
revoke all on private.money_chat_recovery_receipts from public, anon, authenticated, service_role;

-- Remap only known identity slots, never free text, amounts, or notes. Fail
-- closed for a referenced id missing from the imported household, not a foreign
-- key from an earlier installation. Preserve arbitrary non-reference user data.
create function private.money_chat_rebind(v jsonb, maps jsonb, field text, depth int)
returns jsonb language plpgsql immutable set search_path='' as $$
declare m text; rebound jsonb; x text;
begin
  if depth>32 then raise exception 'draft is too deeply nested' using errcode='22023'; end if;
  if jsonb_typeof(v)='object' then
    select coalesce(jsonb_object_agg(k,private.money_chat_rebind(val,maps,
      case when k='id' and field in ('rows','sources','entries','transactions') then 'entryId' else k end,
      depth+1)),'{}'::jsonb)
      into rebound from jsonb_each(v) as e(k,val);
    return rebound;
  elsif jsonb_typeof(v)='array' then
    select coalesce(jsonb_agg(private.money_chat_rebind(val,maps,field,depth+1) order by n),'[]'::jsonb)
      into rebound from jsonb_array_elements(v) with ordinality as e(val,n);
    return rebound;
  elsif jsonb_typeof(v)='string' then
    x := v #>> '{}';
    m := case
      when field in ('account_id','accountId','source_account_id','sourceAccountId','destinationAccountId',
        'destination_account_id','to_account_id','from_account_id') then 'account'
      when field in ('category_id','categoryId') then 'category'
      when field in ('member_id','memberId','member_ids','memberIds','paid_by_member_id','paidByMemberId') then 'member'
      when field in ('rule_id','ruleId') then 'rule'
      when field in ('entryId','transaction_id','transactionId','receipt_id','source_ids','entryIds') then 'activity'
      else null end;
    if m is not null and x ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
      rebound := maps->m->lower(x);
      if rebound is null then raise exception 'unknown diary reference' using errcode='22023'; end if;
      return rebound;
    end if;
  end if;
  return v;
end $$;
revoke all on function private.money_chat_rebind(jsonb,jsonb,text,int) from public,anon,authenticated,service_role;

-- The ledger portion follows the V1 restore, with its empty-account guard,
-- freshly allocated IDs and transactional fail/rollback. This version consumes
-- those maps before commit so resumed drafts and answer cards use real new IDs.
create or replace function public.restore_money_chat_bundle(
  p_bundle jsonb,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_user_id uuid := auth.uid();
  v_household_id uuid;
  v_owner_member_id uuid;
  v_source_owner_id text;
  v_item jsonb;
  v_new_id uuid;
  v_member_map jsonb := '{}'::jsonb;
  v_account_map jsonb := '{}'::jsonb;
  v_category_map jsonb := '{}'::jsonb;
  v_transaction_map jsonb := '{}'::jsonb;
  v_cashflow_map jsonb := '{}'::jsonb;
  v_transfer_map jsonb := '{}'::jsonb;
  v_settlement_map jsonb := '{}'::jsonb;
  v_rule_map jsonb := '{}'::jsonb;
  v_entity_id uuid;
  v_previous jsonb;
  v_bundle_hash text;
  v_previous_hash text;
  v_ref uuid;
  v_maps jsonb;
  v_summary jsonb;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_idempotency_key is null
     or char_length(trim(p_idempotency_key)) not between 8 and 128 then
    raise exception 'idempotency key must contain 8-128 characters'
      using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('artha:restore:' || v_user_id::text, 0));
  v_bundle_hash := encode(extensions.digest(convert_to(p_bundle::text,'UTF8'),'sha256'),'hex');
  select r.bundle_hash,r.result into v_previous_hash,v_previous
    from private.money_chat_recovery_receipts r
    where r.owner_id=v_user_id and r.request_key=trim(p_idempotency_key);
  if found then
    if v_previous_hash is distinct from v_bundle_hash then
      raise exception 'different restore request' using errcode='PT409';
    end if;
    return v_previous || jsonb_build_object('idempotent_replay',true);
  end if;

  if p_bundle is null
     or jsonb_typeof(p_bundle) <> 'object'
     or (p_bundle ->> 'format') is distinct from 'artha-recovery'
     or (p_bundle ->> 'schema_version') is distinct from '2'
     or jsonb_typeof(p_bundle->'diary') is distinct from 'array'
     or jsonb_array_length(p_bundle->'diary')>50000 then
    raise exception 'unsupported recovery bundle' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.household_members hm
    where hm.profile_id = v_user_id and hm.is_active
  ) then
    raise exception 'restore requires an account with no active household'
      using errcode = '23505';
  end if;
  if not (p_bundle ?& array['members','accounts','categories','transactions','splits','transfers',
       'settlements','merchant_rules','audit_events','household','profile','exported_at'])
     or jsonb_typeof(p_bundle -> 'members') <> 'array'
     or jsonb_array_length(p_bundle -> 'members') not between 1 and 100
     or jsonb_typeof(p_bundle -> 'accounts') <> 'array'
     or jsonb_array_length(p_bundle -> 'accounts') not between 1 and 100
     or jsonb_typeof(p_bundle -> 'categories') <> 'array'
     or jsonb_array_length(p_bundle -> 'categories') not between 1 and 200
     or jsonb_typeof(p_bundle -> 'transactions') <> 'array'
     or jsonb_array_length(p_bundle -> 'transactions') > 50000
     or jsonb_typeof(p_bundle -> 'splits') <> 'array'
     or jsonb_array_length(p_bundle -> 'splits') > 100000
     or jsonb_typeof(p_bundle -> 'transfers') <> 'array'
     or jsonb_array_length(p_bundle -> 'transfers') > 50000
     or jsonb_typeof(p_bundle -> 'settlements') <> 'array'
     or jsonb_array_length(p_bundle -> 'settlements') > 50000
     or jsonb_typeof(p_bundle -> 'merchant_rules') <> 'array'
     or jsonb_array_length(p_bundle -> 'merchant_rules') > 5000
     or jsonb_typeof(p_bundle -> 'audit_events') <> 'array'
     or jsonb_array_length(p_bundle -> 'audit_events') > 100000 then
    raise exception 'recovery bundle collection limits are invalid'
      using errcode = '22023';
  end if;

  select m.value ->> 'source_id'
  into strict v_source_owner_id
  from jsonb_array_elements(p_bundle -> 'members') m(value)
  where m.value ->> 'member_type' = 'user'
    and m.value ->> 'role' = 'owner';


  insert into public.profiles (id, display_name)
  values (v_user_id, trim(p_bundle #>> '{profile,display_name}'))
  on conflict (id) do update
    set display_name = excluded.display_name;

  insert into public.households (name, created_by)
  values (trim(p_bundle #>> '{household,name}'), v_user_id)
  returning id into v_household_id;

  select hm.id into strict v_owner_member_id
  from public.household_members hm
  where hm.household_id = v_household_id
    and hm.profile_id = v_user_id
    and hm.role = 'owner';
  update public.household_members
  set display_name = trim(p_bundle #>> '{profile,display_name}')
  where id = v_owner_member_id;
  v_member_map := jsonb_set(
    v_member_map,
    array[v_source_owner_id],
    to_jsonb(v_owner_member_id::text),
    true
  );

  for v_item in select value from jsonb_array_elements(p_bundle -> 'members')
  loop
    if v_item ->> 'source_id' = v_source_owner_id then
      continue;
    end if;
    if v_item ->> 'member_type' <> 'participant'
       or v_item ->> 'role' <> 'member' then
      raise exception 'only the owner and participant members can be restored'
        using errcode = '22023';
    end if;
    insert into public.household_members (
      household_id, display_name, member_type, role, is_active
    ) values (
      v_household_id,
      trim(v_item ->> 'display_name'),
      'participant',
      'member',
      (v_item ->> 'is_active')::boolean
    ) returning id into v_new_id;
    v_member_map := jsonb_set(
      v_member_map,
      array[v_item ->> 'source_id'],
      to_jsonb(v_new_id::text),
      true
    );
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'accounts')
  loop
    insert into public.accounts (
      household_id, name, account_type, currency, opening_balance_paise,
      credit_limit_paise, statement_day, payment_due_day, is_archived,
      created_at, updated_at
    ) values (
      v_household_id,
      trim(v_item ->> 'name'),
      v_item ->> 'account_type',
      v_item ->> 'currency',
      (v_item ->> 'opening_balance_paise')::bigint,
      (v_item ->> 'credit_limit_paise')::bigint,
      (v_item ->> 'statement_day')::smallint,
      (v_item ->> 'payment_due_day')::smallint,
      (v_item ->> 'is_archived')::boolean,
      (v_item ->> 'created_at')::timestamptz,
      (v_item ->> 'created_at')::timestamptz
    ) returning id into v_new_id;
    v_account_map := jsonb_set(
      v_account_map,
      array[v_item ->> 'source_id'],
      to_jsonb(v_new_id::text),
      true
    );
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'categories')
  loop
    insert into public.categories (
      household_id, name, category_type, icon, is_archived, created_at, updated_at
    ) values (
      v_household_id,
      trim(v_item ->> 'name'),
      v_item ->> 'category_type',
      v_item ->> 'icon',
      (v_item ->> 'is_archived')::boolean,
      (v_item ->> 'created_at')::timestamptz,
      (v_item ->> 'created_at')::timestamptz
    ) returning id into v_new_id;
    v_category_map := jsonb_set(
      v_category_map,
      array[v_item ->> 'source_id'],
      to_jsonb(v_new_id::text),
      true
    );
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'transactions')
  loop
    insert into public.transactions (
      household_id, account_id, category_id, paid_by_member_id, direction,
      amount_paise, currency, occurred_at, merchant, note, status,
      idempotency_key, request_hash, metadata, created_by, created_at, voided_at
    ) values (
      v_household_id,
      (v_account_map ->> (v_item ->> 'account_source_id'))::uuid,
      (v_category_map ->> (v_item ->> 'category_source_id'))::uuid,
      (v_member_map ->> (v_item ->> 'paid_by_member_source_id'))::uuid,
      v_item ->> 'direction',
      (v_item ->> 'amount_paise')::bigint,
      v_item ->> 'currency',
      (v_item ->> 'occurred_at')::timestamptz,
      v_item ->> 'merchant',
      v_item ->> 'note',
      v_item ->> 'status',
      'restore-' || (v_item ->> 'source_id'),
      encode(extensions.digest(
        convert_to(v_household_id::text || ':' || (v_item ->> 'source_id'), 'UTF8'),
        'sha256'
      ), 'hex'),
      coalesce(v_item -> 'metadata', '{}'::jsonb) || jsonb_build_object('restored', true),
      v_user_id,
      (v_item ->> 'created_at')::timestamptz,
      (v_item ->> 'voided_at')::timestamptz
    ) returning id into v_new_id;
    v_transaction_map := jsonb_set(
      v_transaction_map,
      array[v_item ->> 'source_id'],
      to_jsonb(v_new_id::text),
      true
    );
    if v_item->>'direction' in ('income','expense') then
      v_cashflow_map := jsonb_set(v_cashflow_map,array[v_item->>'source_id'],to_jsonb(v_new_id::text),true);
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'splits')
  loop
    insert into public.transaction_splits (
      household_id, transaction_id, member_id, amount_paise
    ) values (
      v_household_id,
      (v_transaction_map ->> (v_item ->> 'transaction_source_id'))::uuid,
      (v_member_map ->> (v_item ->> 'member_source_id'))::uuid,
      (v_item ->> 'amount_paise')::bigint
    );
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'transfers')
  loop
    insert into public.transfer_links (
      household_id, transfer_out_transaction_id, transfer_in_transaction_id,
      created_at, created_by, idempotency_key, request_hash
    ) values (
      v_household_id,
      (v_transaction_map ->> (v_item ->> 'out_transaction_source_id'))::uuid,
      (v_transaction_map ->> (v_item ->> 'in_transaction_source_id'))::uuid,
      (v_item ->> 'created_at')::timestamptz,
      v_user_id,
      'restore-' || (v_item ->> 'source_id'),
      encode(extensions.digest(
        convert_to(v_household_id::text || ':transfer:' || (v_item ->> 'source_id'), 'UTF8'),
        'sha256'
      ), 'hex')
    ) returning id into v_new_id;
    v_transfer_map := jsonb_set(
      v_transfer_map,
      array[v_item ->> 'source_id'],
      to_jsonb(v_new_id::text),
      true
    );
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'settlements')
  loop
    insert into public.settlements (
      household_id, payer_member_id, payee_member_id, account_id,
      account_direction, transaction_id, amount_paise, currency, settled_at,
      note, created_by, created_at, idempotency_key, request_hash
    ) values (
      v_household_id,
      (v_member_map ->> (v_item ->> 'payer_member_source_id'))::uuid,
      (v_member_map ->> (v_item ->> 'payee_member_source_id'))::uuid,
      (v_account_map ->> (v_item ->> 'account_source_id'))::uuid,
      v_item ->> 'account_direction',
      (v_transaction_map ->> (v_item ->> 'transaction_source_id'))::uuid,
      (v_item ->> 'amount_paise')::bigint,
      v_item ->> 'currency',
      (v_item ->> 'settled_at')::timestamptz,
      v_item ->> 'note',
      v_user_id,
      (v_item ->> 'created_at')::timestamptz,
      'restore-' || (v_item ->> 'source_id'),
      encode(extensions.digest(
        convert_to(v_household_id::text || ':settlement:' || (v_item ->> 'source_id'), 'UTF8'),
        'sha256'
      ), 'hex')
    ) returning id into v_new_id;
    v_settlement_map := jsonb_set(
      v_settlement_map,
      array[v_item ->> 'source_id'],
      to_jsonb(v_new_id::text),
      true
    );
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'merchant_rules')
  loop
    insert into public.merchant_rules (
      household_id, match_type, merchant_pattern, category_id, account_id,
      priority, is_active, created_by, created_at, updated_at
    ) values (
      v_household_id,
      v_item ->> 'match_type',
      trim(v_item ->> 'merchant_pattern'),
      (v_category_map ->> (v_item ->> 'category_source_id'))::uuid,
      (v_account_map ->> (v_item ->> 'account_source_id'))::uuid,
      (v_item ->> 'priority')::integer,
      (v_item ->> 'is_active')::boolean,
      v_user_id,
      (v_item ->> 'created_at')::timestamptz,
      (v_item ->> 'created_at')::timestamptz
    ) returning id into v_new_id;
    v_rule_map := jsonb_set(
      v_rule_map,
      array[v_item ->> 'source_id'],
      to_jsonb(v_new_id::text),
      true
    );
  end loop;

  for v_item in select value from jsonb_array_elements(p_bundle -> 'audit_events')
  loop
    v_entity_id := case v_item ->> 'entity_type'
      when 'household' then v_household_id
      when 'profile' then v_user_id
      when 'member' then (v_member_map ->> (v_item ->> 'entity_source_id'))::uuid
      when 'account' then (v_account_map ->> (v_item ->> 'entity_source_id'))::uuid
      when 'category' then (v_category_map ->> (v_item ->> 'entity_source_id'))::uuid
      when 'transaction' then (v_transaction_map ->> (v_item ->> 'entity_source_id'))::uuid
      when 'transfer' then (v_transfer_map ->> (v_item ->> 'entity_source_id'))::uuid
      when 'settlement' then (v_settlement_map ->> (v_item ->> 'entity_source_id'))::uuid
      when 'merchant_rule' then (v_rule_map ->> (v_item ->> 'entity_source_id'))::uuid
      else null
    end;
    insert into public.audit_events (
      household_id, actor_profile_id, entity_type, entity_id, action,
      payload, occurred_at
    ) values (
      v_household_id,
      v_user_id,
      v_item ->> 'entity_type',
      v_entity_id,
      v_item ->> 'action',
      coalesce(v_item -> 'payload', '{}'::jsonb)
        || jsonb_build_object('restored_from_event_id', v_item ->> 'source_id'),
      (v_item ->> 'occurred_at')::timestamptz
    );
  end loop;

  v_maps := jsonb_build_object('account',v_account_map,'category',v_category_map,'member',v_member_map,
    'rule',v_rule_map,'activity',v_transaction_map || v_transfer_map || v_settlement_map);
  v_cashflow_map := v_cashflow_map || v_transfer_map;
  for v_item in select value from jsonb_array_elements(p_bundle->'diary')
  loop
    v_ref := (v_cashflow_map->>(v_item->>'receipt_id'))::uuid;
    if (v_item->>'receipt_id' is not null and v_ref is null)
      or ((v_item->>'status'='confirmed') <> (v_ref is not null)) then
      raise exception 'invalid diary receipt' using errcode='22023';
    end if;
    insert into public.money_chat_messages(owner_id,household_id,id,text,status,version,
      created_at,updated_at,draft,reply,receipt_id)
    values(v_user_id,v_household_id,(v_item->>'id')::uuid,v_item->>'text',v_item->>'status',
      (v_item->>'version')::int,(v_item->>'created_at')::timestamptz,(v_item->>'updated_at')::timestamptz,
      nullif(private.money_chat_rebind(v_item->'draft',v_maps,'',0),'null'::jsonb),
      v_item->>'reply',v_ref);
  end loop;

  v_summary := jsonb_build_object(
    'diary',jsonb_array_length(p_bundle->'diary'),
    'members', jsonb_array_length(p_bundle -> 'members'),
    'accounts', jsonb_array_length(p_bundle -> 'accounts'),
    'categories', jsonb_array_length(p_bundle -> 'categories'),
    'transactions', jsonb_array_length(p_bundle -> 'transactions'),
    'splits', jsonb_array_length(p_bundle -> 'splits'),
    'transfers', jsonb_array_length(p_bundle -> 'transfers'),
    'settlements', jsonb_array_length(p_bundle -> 'settlements'),
    'merchant_rules', jsonb_array_length(p_bundle -> 'merchant_rules'),
    'audit_events', jsonb_array_length(p_bundle -> 'audit_events')
  );

  insert into public.audit_events (
    household_id, actor_profile_id, entity_type, entity_id, action, payload
  ) values (
    v_household_id,
    v_user_id,
    'household',
    v_household_id,
    'recovery_restored',
    jsonb_build_object(
      'idempotency_key', trim(p_idempotency_key),
      'summary', v_summary,
      'schema_version', 2
    )
  );

  v_previous := jsonb_build_object(
    'household_id', v_household_id,
    'restored', true,
    'idempotent_replay', false,
    'summary', v_summary
  );
  insert into private.money_chat_recovery_receipts(owner_id,request_key,bundle_hash,result)
    values(v_user_id,trim(p_idempotency_key),v_bundle_hash,v_previous);
  return v_previous;
exception
  when no_data_found then
    raise exception 'recovery bundle is missing its owner'
      using errcode = '22023';
  when too_many_rows then
    raise exception 'recovery bundle must contain exactly one owner'
      using errcode = '22023';
end;
$$;

revoke all on function public.restore_money_chat_bundle(jsonb, text)
  from public, anon, service_role;
grant execute on function public.restore_money_chat_bundle(jsonb, text)
  to authenticated;

notify pgrst, 'reload schema';

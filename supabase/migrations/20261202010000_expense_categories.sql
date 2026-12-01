-- Creating a label never posts money. Both commands derive the household from
-- the authenticated owner; there is no arbitrary household or table-write grant.
create function public.ensure_expense_category(p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  h uuid := private.chat_owner_household();
  n text := btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g'));
  c public.categories;
begin
  if n is null or char_length(n) not between 1 and 80 or n ~ '[[:cntrl:]]' then
    raise exception 'invalid category name' using errcode='22023';
  end if;
  insert into public.categories (household_id, name, category_type)
    values (h, n, 'expense')
    on conflict (household_id, lower(name)) where not is_archived do nothing
    returning * into c;
  if not found then
    select * into c from public.categories
      where household_id=h and lower(name)=lower(n) and not is_archived for share;
    if not found or c.category_type not in ('expense','both') then
      raise exception 'category name unavailable for expenses' using errcode='PT409';
    end if;
  else
    insert into public.audit_events(household_id, actor_profile_id, entity_type, entity_id, action)
      values (h, auth.uid(), 'category', c.id, 'created');
  end if;
  return jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.category_type);
end $$;

-- Change the classification only. An expense retains its original receipt,
-- payer, split rows, timestamps, amounts, metadata and idempotency identity.
create function public.set_expense_category(
  p_transaction_id uuid, p_category_id uuid, p_expected_category_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  h uuid := private.chat_owner_household();
  previous uuid;
  c public.categories;
begin
  -- Serialize with void/replace before acquiring row locks.
  perform pg_advisory_xact_lock(hashtextextended(
    'artha:ledger-activity:' || h::text || ':' || p_transaction_id::text, 0));
  select category_id into previous from public.transactions
    where household_id=h and id=p_transaction_id and direction='expense' and status='posted'
    for update;
  if not found then
    raise exception 'posted expense not found' using errcode='PT404';
  end if;
  select * into c from public.categories
    where household_id=h and id=p_category_id and not is_archived
      and category_type in ('expense','both') for share;
  if not found then
    raise exception 'expense category not found' using errcode='PT404';
  end if;
  if previous is distinct from c.id then
    if p_expected_category_id is not null and previous is distinct from p_expected_category_id then
      raise exception 'expense category has changed; refresh it first' using errcode='PT409';
    end if;
    update public.transactions set category_id=c.id where household_id=h and id=p_transaction_id;
    insert into public.audit_events(household_id, actor_profile_id, entity_type, entity_id, action, payload)
      values (h, auth.uid(), 'transaction', p_transaction_id, 'category_changed',
              jsonb_build_object('from_category_id',previous,'to_category_id',c.id));
  end if;
  return jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.category_type);
end $$;

revoke all on function public.ensure_expense_category(text), public.set_expense_category(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.ensure_expense_category(text), public.set_expense_category(uuid,uuid,uuid)
  to authenticated;

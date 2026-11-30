-- The chart, assistant and evidence page share one owner-scoped, statement-consistent
-- population. Do not aggregate the first N rows of the activity feed.
create function public.money_chat_overview(
  p_month date, p_category text default null, p_account_id uuid default null,
  p_search text default null, p_kind text default null, p_merchant text default null,
  p_offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_household uuid := public.get_current_household();
  v_owner uuid;
  v_result jsonb;
begin
  if auth.uid() is null or v_household is null
     or not private.is_household_owner(v_household) then
    raise exception 'Owner session required' using errcode = '42501';
  end if;
  select id into strict v_owner from public.household_members where household_id = v_household
    and profile_id = auth.uid() and is_active and role = 'owner' and member_type = 'user';
  if p_month is null or extract(day from p_month) <> 1 or p_offset is null
    or p_offset not between 0 and 1000000 or length(p_category)>100
    or length(p_search)>120 or length(p_merchant)>160
    or (p_kind is not null and p_kind not in ('income','expense')) then
    raise exception 'Invalid ledger scope' using errcode='22023';
  end if;
  with visible as materialized (
    select t.id, t.direction as kind, coalesce(c.name,'Uncategorized') as category,
      coalesce(t.merchant,case when t.direction='income' then 'Income' else 'Expense' end) as label,
      (t.occurred_at at time zone 'Asia/Kolkata')::date as occurred_on,
      t.occurred_at, coalesce(s.amount_paise,0) as amount_paise
    from public.transactions t
    join public.accounts a on a.id=t.account_id and a.household_id=t.household_id
    left join public.categories c on c.id=t.category_id and c.household_id=t.household_id
    left join public.transaction_splits s on s.household_id=t.household_id
      and s.transaction_id=t.id and s.member_id=v_owner
    where t.household_id=v_household and t.status='posted' and t.currency='INR'
      and t.direction in ('income','expense')
      and t.occurred_at >= (p_month::timestamp at time zone 'Asia/Kolkata')
      and t.occurred_at < ((p_month + interval '1 month') at time zone 'Asia/Kolkata')
      and (p_account_id is null or p_account_id=t.account_id)
      and (p_kind is null or p_kind=t.direction)
      and (p_category is null or lower(p_category)=lower(coalesce(c.name,'Uncategorized')))
      and (p_merchant is null or lower(p_merchant)=lower(coalesce(t.merchant,initcap(t.direction))))
      and (p_search is null or strpos(lower(concat_ws(' ', t.merchant, c.name, a.name,
          t.metadata->>'platform', t.metadata->>'subcategory')),lower(p_search))>0
        or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.metadata->'tags')='array'
              then t.metadata->'tags' else '[]'::jsonb end) tag
            where strpos(lower(coalesce(tag->>'name', tag->>'label', tag#>>'{}')),lower(p_search))>0))
  ), page_rows as (
    select id, kind, category, label, occurred_on, amount_paise, occurred_at from visible
    order by occurred_at desc,id desc limit 100 offset p_offset
  ), merchants as (
    select min(label) as label, sum(amount_paise) as amount_paise,count(*) as source_count
    from visible where kind='expense' group by lower(label)
    order by sum(amount_paise) desc, lower(label) limit 20
  ), categories as (
    select min(category) as label, sum(amount_paise) as amount_paise,count(*) as source_count
    from visible where kind='expense' group by lower(category) order by lower(category)
  )
  select jsonb_build_object(
    'month',to_char(p_month,'YYYY-MM'), 'source_count',count(*),
    'income_count',count(*) filter(where kind='income'),
    'expense_count',count(*) filter(where kind='expense'),
    'income_paise',coalesce(sum(amount_paise) filter(where kind='income'),0),
    'spend_paise',coalesce(sum(amount_paise) filter(where kind='expense'),0),
    'has_more',count(*)>p_offset+100,
    'entries',coalesce((select jsonb_agg(to_jsonb(p)-'occurred_at' order by p.occurred_at desc,p.id desc)
      from page_rows p),'[]'::jsonb),
    'merchants',coalesce((select jsonb_agg(to_jsonb(m) order by m.amount_paise desc,lower(m.label))
      from merchants m),'[]'::jsonb),
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by lower(c.label))
      from categories c),'[]'::jsonb)
  ) into v_result from visible;
  return v_result;
end;
$$;
revoke all on function public.money_chat_overview(date,text,uuid,text,text,text,integer)
  from public, anon, service_role;
grant execute on function public.money_chat_overview(date,text,uuid,text,text,text,integer)
  to authenticated;
notify pgrst, 'reload schema';

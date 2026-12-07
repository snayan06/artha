-- Signed-in only. There is no recipient, worker, or owner-ID argument.
create function public.monthly_money_review(p_month date)
returns jsonb language plpgsql stable security definer
set search_path = '' set row_security=off
as $$
declare
  v_house uuid;
  v_member uuid;
  v_start timestamptz;
  v_end timestamptz;
  v_report jsonb;
begin
  if auth.uid() is null then raise exception 'Owner required' using errcode='42501'; end if;
  if p_month is null or extract(day from p_month) <> 1 or p_month < date '1900-01-01'
     or p_month > date_trunc('month', now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Invalid month' using errcode='22023';
  end if;
  v_house := public.get_current_household();
  select hm.id into strict v_member from public.household_members hm where hm.household_id=v_house
    and hm.profile_id=auth.uid() and hm.member_type='user' and hm.role='owner' and hm.is_active;
  v_start := p_month::timestamp at time zone 'Asia/Kolkata';
  -- Date-only captures can be normalized to noon. Include the whole current IST
  -- business date, including a recorded purchase viewed earlier that morning.
  v_end := least((p_month+interval '1 month') at time zone 'Asia/Kolkata',
    ((now() at time zone 'Asia/Kolkata')::date+1)::timestamp at time zone 'Asia/Kolkata');

  with base as materialized (
    select t.id,t.direction,t.amount_paise,t.occurred_at,t.merchant,t.account_id,
      a.name as account,a.account_type,coalesce(c.name,'Uncategorized') as category,
      case when t.direction in ('expense','income') then coalesce(s.amount_paise,0) end as personal
    from public.transactions t
    join public.accounts a on a.household_id=t.household_id and a.id=t.account_id
    left join public.categories c on c.household_id=t.household_id and c.id=t.category_id
    left join public.transaction_splits s on s.household_id=t.household_id and s.transaction_id=t.id and s.member_id=v_member
    where t.household_id=v_house and t.occurred_at>=v_start and t.occurred_at<v_end
      and t.status='posted' and t.currency='INR'
      and t.direction in ('expense','income','transfer_out','settlement_in','settlement_out')
  ), logical_rows as (
    select b.id,b.occurred_at,b.category,b.account,null::text as destination_account,
      b.amount_paise,b.personal,
      case when b.direction='income' and concat_ws(' ',b.merchant,b.category) ~* '\m(unrefunded|refund(ed|s)?)\M'
        then case when concat_ws(' ',b.merchant,b.category) ~* '\m(pending|awaiting|expected|unrefunded|not refunded|no refund)\M'
          then 'refund_needs_review' else 'refund' end else b.direction end as kind,
      coalesce(b.merchant,case b.direction when 'expense' then 'Purchase' when 'income' then 'Income'
        when 'settlement_in' then 'Shared repayment received' else 'Shared repayment made' end) as label
    from base b where b.direction<>'transfer_out'
    union all
    select tl.id,b.occurred_at,null,b.account,dest.name,b.amount_paise,null::bigint,
      case when dest.account_type='credit_card' and b.account_type in ('bank','cash','wallet') then 'card_repayment'
        else 'transfer' end,
      case when dest.account_type='credit_card' and b.account_type in ('bank','cash','wallet') then 'Card bill payment'
        else 'Account transfer' end
    from base b join public.transfer_links tl on tl.household_id=v_house and tl.transfer_out_transaction_id=b.id
    join public.transactions incoming on incoming.household_id=v_house and incoming.id=tl.transfer_in_transaction_id
      and incoming.direction='transfer_in' and incoming.status='posted' and incoming.currency='INR'
    join public.accounts dest on dest.household_id=v_house and dest.id=incoming.account_id where b.direction='transfer_out'
  ), entries as materialized (
    select l.*, jsonb_build_object('id',id,'kind',kind,'date',(occurred_at at time zone 'Asia/Kolkata')::date,
      'label',label,'account',account,'destination_account',destination_account,'amount_paise',amount_paise,
      'personal_share_paise',personal) as row_json from logical_rows l
  ), groups as (
    select min(category) as label,sum(personal) as amount_paise,
      jsonb_agg(row_json order by occurred_at desc,id) as entries
    from entries where kind='expense' group by lower(category)
  )
  select jsonb_build_object('month',to_char(p_month,'YYYY-MM'),
    'purchase_count',count(*) filter(where kind='expense'),
    'spend_paise',coalesce(sum(personal) filter(where kind='expense'),0),
    'income_paise',coalesce(sum(personal) filter(where kind='income'),0),
    'refund_paise',coalesce(sum(personal) filter(where kind='refund'),0),
    'card_repaid_paise',coalesce(sum(amount_paise) filter(where kind='card_repayment'),0),
    'categories',coalesce((select jsonb_agg(to_jsonb(g) order by g.amount_paise desc,lower(g.label)) from groups g),'[]'::jsonb),
    'other_activity',coalesce(jsonb_agg(row_json order by occurred_at desc,id) filter(where kind<>'expense'),'[]'::jsonb)
  ) into v_report from entries;
  return v_report;
exception when no_data_found or too_many_rows then
  raise exception 'Single active owner household required' using errcode='42501';
end;
$$;
revoke all on function public.monthly_money_review(date) from public,anon,authenticated,service_role;
grant execute on function public.monthly_money_review(date) to authenticated;
notify pgrst,'reload schema';

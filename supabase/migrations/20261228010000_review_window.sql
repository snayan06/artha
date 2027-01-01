-- Read all source months in one PostgreSQL statement/snapshot. Each source
-- still enforces its existing signed-in-owner checks; no caller-supplied owner.
create function public.money_review_window(p_start date, p_end date)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Owner required' using errcode='42501'; end if;
  if p_start is null or p_end is null or p_start < date '1900-01-01' or p_end < p_start
     or p_end - p_start > 365 or p_end > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Invalid report period' using errcode='22023';
  end if;
  return (select jsonb_agg(public.monthly_money_review(s::date) order by s)
          from generate_series(date_trunc('month',p_start::timestamp),
                               date_trunc('month',p_end::timestamp), interval '1 month') s);
end;
$$;
revoke all on function public.money_review_window(date,date) from public, anon, authenticated, service_role;
grant execute on function public.money_review_window(date,date) to authenticated;

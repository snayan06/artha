-- Counts only. No event log, actor, household, path, attributes or client timestamps.
create schema artha_usage;
revoke all on schema artha_usage from public, anon, authenticated, service_role;

create type artha_usage.action as enum (
  'chat_sent', 'dashboard_question_sent', 'draft_ready', 'batch_ready',
  'clarification_shown', 'answer_shown', 'assistant_failed', 'entry_saved',
  'screenshot_sent', 'screenshot_read', 'dashboard_filters_opened', 'dashboard_entry_opened'
);
create table artha_usage.daily_counts (
  day_ist date not null,
  action artha_usage.action not null,
  occurrences bigint not null default 1 check (occurrences > 0),
  primary key (day_ist, action)
);
alter table artha_usage.daily_counts enable row level security;
revoke all on artha_usage.daily_counts from public, anon, authenticated, service_role;

create function public.record_product_usage(p_event text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  action_name artha_usage.action;
  bucket date := (statement_timestamp() at time zone 'Asia/Kolkata')::date;
begin
  -- Only a signed-in session may increment; its identity never becomes a column or dimension.
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Sign-in required';
  end if;
  select a into action_name from unnest(enum_range(null::artha_usage.action)) a
    where a::text = p_event;
  if action_name is null then
    raise exception using errcode = '22023', message = 'Unknown product action';
  end if;
  insert into artha_usage.daily_counts as c(day_ist, action)
    values (bucket, action_name)
    on conflict (day_ist, action) do update set occurrences = c.occurrences + 1;
  -- At pilot volume this indexed sweep avoids a separate scheduled worker.
  delete from artha_usage.daily_counts where day_ist < bucket - 89;
end;
$$;
revoke all on function public.record_product_usage(text) from public, anon, authenticated, service_role;
grant execute on function public.record_product_usage(text) to authenticated;
notify pgrst, 'reload schema';

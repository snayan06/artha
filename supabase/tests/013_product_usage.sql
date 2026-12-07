-- No ledger data is read or modified. All synthetic counter changes roll back.
begin;
do $$ begin
  if has_function_privilege('anon','public.record_product_usage(text)','execute')
     or not has_function_privilege('authenticated','public.record_product_usage(text)','execute')
     or has_schema_privilege('authenticated','artha_usage','usage')
     or has_table_privilege('authenticated','artha_usage.daily_counts','select,insert,update,delete')
     or has_table_privilege('anon','artha_usage.daily_counts','select,insert,update,delete') then
    raise exception 'unexpected usage grants';
  end if;
end $$;
delete from artha_usage.daily_counts where action='chat_sent';
insert into artha_usage.daily_counts values
  ((statement_timestamp() at time zone 'Asia/Kolkata')::date - 90, 'chat_sent', 2);
set local role authenticated;
select set_config('request.jwt.claim.sub','99000000-0000-4000-8000-000000000001',true);
select public.record_product_usage('chat_sent');
select set_config('request.jwt.claim.sub','99000000-0000-4000-8000-000000000002',true);
select public.record_product_usage('chat_sent');
do $$ begin
  begin perform public.record_product_usage('unapproved'); raise exception 'accepted unknown action';
    exception when invalid_parameter_value then null; end;
  begin perform public.record_product_usage(null); raise exception 'accepted empty action';
    exception when invalid_parameter_value then null; end;
end $$;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin perform public.record_product_usage('chat_sent'); raise exception 'accepted missing identity';
    exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  if (select count(*) from artha_usage.daily_counts where action='chat_sent') <> 1
     or (select occurrences from artha_usage.daily_counts where day_ist=(statement_timestamp() at time zone 'Asia/Kolkata')::date and action='chat_sent') is distinct from 2 then
    raise exception 'daily aggregate or retention failed';
  end if;
  if (select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema='artha_usage' and table_name='daily_counts')
     is distinct from array['day_ist','action','occurrences'] then raise exception 'counter data minimization changed'; end if;
end $$;
rollback;

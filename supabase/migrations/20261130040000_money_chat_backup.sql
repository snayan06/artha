-- A scheduled job gets an explicitly enrolled owner's *export only*, not a
-- service-role key, login refresh token, SQL access, or a user-id selector.
create table private.money_backup_grants (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  capability_hash text not null unique check (capability_hash ~ '^[a-f0-9]{64}$'),
  last_success timestamptz,
  last_attempt timestamptz,
  last_result text check(last_result in ('saved','failed'))
);
revoke all on private.money_backup_grants from public, anon, authenticated, service_role;

create function public.money_backup_settings(p_action text, p_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); result jsonb;
begin
  if u is null then raise insufficient_privilege; end if;
  if p_action='enable' then
    perform private.chat_owner_household();
    insert into private.money_backup_grants(owner_id,capability_hash) values(u,p_hash)
    on conflict(owner_id) do update set capability_hash=excluded.capability_hash;
  elsif p_action='disable' then
    delete from private.money_backup_grants where owner_id=u;
  elsif p_action <> 'status' then raise invalid_parameter_value;
  end if;
  select jsonb_build_object('enabled',true,'last_success',last_success,
          'last_attempt',last_attempt,'last_result',last_result) into result
    from private.money_backup_grants where owner_id=u;
  return coalesce(result,'{"enabled":false}'::jsonb);
end $$;
revoke all on function public.money_backup_settings(text,text) from public, anon, authenticated, service_role;
grant execute on function public.money_backup_settings(text,text) to authenticated;

create function public.money_backup_run(p_capability text, p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid; snapshot jsonb;
  previous_sub text := current_setting('request.jwt.claim.sub',true);
  previous_claims text := current_setting('request.jwt.claims',true);
begin
  if p_capability is null or p_capability !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
  select owner_id into u from private.money_backup_grants
    where capability_hash=encode(sha256(convert_to(p_capability,'UTF8')),'hex');
  if u is null then raise insufficient_privilege; end if;
  if p_action='export' then
    perform set_config('request.jwt.claim.sub',u::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
    select public.export_money_chat_bundle() into snapshot;
    perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
    perform set_config('request.jwt.claims',coalesce(previous_claims,'{}'),true);
    return snapshot;
  elsif p_action in ('saved','failed') then
    update private.money_backup_grants set last_attempt=now(),last_result=p_action,
      last_success=case when p_action='saved' then now() else last_success end where owner_id=u;
    return '{}'::jsonb;
  else raise invalid_parameter_value;
  end if;
end $$;
revoke all on function public.money_backup_run(text,text) from public, anon, authenticated, service_role;
grant execute on function public.money_backup_run(text,text) to anon;
notify pgrst,'reload schema';

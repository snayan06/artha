-- An owner-private cache, not a source of trusted narrative or ledger data.
-- The API must verify its own signed envelope on both get and put results.
-- p_source is the SHA-256 hex digest of the versioned report inputs.
create table private.monthly_story_snapshots (
  owner_id uuid not null references auth.users(id) on delete cascade,
  report_month date not null check (extract(day from report_month) = 1),
  source_digest text not null check (source_digest collate "C" ~ '^[0-9a-f]{64}$'),
  story jsonb not null check (jsonb_typeof(story) = 'object' and octet_length(story::text) <= 32768),
  primary key (owner_id, report_month, source_digest)
);
alter table private.monthly_story_snapshots enable row level security;
revoke all on private.monthly_story_snapshots from public, anon, authenticated, service_role;

create function private.monthly_story_owner(p_month date, p_source text)
returns uuid language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.chat_owner_household();
  if p_month is null or not isfinite(p_month) or extract(day from p_month) <> 1
     or p_month < date '1900-01-01'
     or p_month > date_trunc('month', now() at time zone 'Asia/Kolkata')::date
     or p_source is null or p_source collate "C" !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid report key' using errcode = '22023';
  end if;
  return auth.uid();
end $$;
revoke all on function private.monthly_story_owner(date,text) from public, anon, authenticated, service_role;

create function public.get_monthly_story(p_month date, p_source text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare u uuid := private.monthly_story_owner(p_month,p_source);
begin
  return (select story from private.monthly_story_snapshots
          where owner_id=u and report_month=p_month and source_digest=p_source);
end $$;

create function public.put_monthly_story(p_month date, p_source text, p_story jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare u uuid := private.monthly_story_owner(p_month,p_source); existing jsonb;
begin
  if p_story is null or jsonb_typeof(p_story) <> 'object' or octet_length(p_story::text) > 32768 then
    raise exception 'Invalid report envelope' using errcode = '22023';
  end if;
  -- Serialise this owner's cache writes, including quota checks, until transaction end.
  perform pg_advisory_xact_lock(hashtextextended('monthly-story:' || u::text, 0));
  select story into existing from private.monthly_story_snapshots
    where owner_id=u and report_month=p_month and source_digest=p_source;
  if found then return existing; end if;
  if (select count(*) from private.monthly_story_snapshots where owner_id=u and report_month=p_month) >= 128
     or (select count(*) from private.monthly_story_snapshots where owner_id=u) >= 2048 then
    raise exception 'Report cache quota reached' using errcode = '54000';
  end if;
  insert into private.monthly_story_snapshots(owner_id,report_month,source_digest,story)
    values(u,p_month,p_source,p_story);
  return p_story;
end $$;
revoke all on function public.get_monthly_story(date,text), public.put_monthly_story(date,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.get_monthly_story(date,text), public.put_monthly_story(date,text,jsonb)
  to authenticated;
notify pgrst, 'reload schema';

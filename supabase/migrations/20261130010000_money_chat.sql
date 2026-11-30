-- A diary is private to its signed-in owner, including if household permissions
-- expand later. Archive is a query, never a move/delete or a second ledger.
create table public.money_chat_messages (
  owner_id uuid not null references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  id uuid not null, text text not null check (char_length(trim(text)) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending','confirmed','answered','cancelled')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  draft jsonb check (jsonb_typeof(draft) = 'object' and octet_length(draft::text) <= 32768),
  reply text check (char_length(reply) <= 4000),
  -- Logical transaction or transfer-link id. Logical detail applies correction and visibility rules.
  receipt_id uuid,
  primary key (owner_id, household_id, id),
  check ((status = 'confirmed') = (receipt_id is not null))
);
create index money_chat_history_idx on public.money_chat_messages
  (owner_id, household_id, created_at desc, id desc);
create index money_chat_household_idx on public.money_chat_messages (household_id);
alter table public.money_chat_messages enable row level security;
create policy money_chat_owner_read on public.money_chat_messages for select to authenticated
  using (owner_id = (select auth.uid()) and private.is_household_owner(household_id));
revoke all on public.money_chat_messages from public, anon, authenticated, service_role;
grant select on public.money_chat_messages to authenticated;

create function private.chat_owner_household() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare h uuid := public.get_current_household();
begin
  if auth.uid() is null or h is null or not private.is_household_owner(h) then
    raise exception 'active household owner required' using errcode = '42501';
  end if;
  return h;
end $$;
revoke all on function private.chat_owner_household() from public, anon, authenticated, service_role;

create function public.money_chat_send(p_id uuid, p_text text)
returns public.money_chat_messages language plpgsql security definer set search_path = '' as $$
declare h uuid := private.chat_owner_household(); m public.money_chat_messages;
begin
  insert into public.money_chat_messages(owner_id, household_id, id, text)
    values(auth.uid(), h, p_id, p_text) on conflict do nothing;
  select * into strict m from public.money_chat_messages
    where owner_id = auth.uid() and household_id = h and id = p_id;
  if m.text is distinct from p_text then
    raise exception 'message already exists with different content' using errcode='PT409';
  end if;
  return m;
end $$;

create function public.money_chat_list(
  p_view text, p_query text, p_before timestamptz, p_before_id uuid, p_limit int
) returns setof public.money_chat_messages
language plpgsql stable security definer set search_path = '' as $$
declare h uuid := private.chat_owner_household();
begin
  if p_view is null or p_view not in ('recent','archive') or p_limit is null
    or p_limit not between 1 and 101 or char_length(p_query) > 160
    or (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid page' using errcode='22023';
  end if;
  return query select m.* from public.money_chat_messages m
    where m.owner_id=auth.uid() and m.household_id=h
    and ((p_view='recent') = (m.status='pending' or m.updated_at > now() - interval '720 hours'))
    and (nullif(p_query,'') is null or strpos(lower(m.text),lower(p_query)) > 0
      or strpos(lower(coalesce(m.reply,'')),lower(p_query)) > 0)
    and (p_before is null or (m.created_at,m.id) < (p_before,p_before_id))
    order by m.created_at desc,m.id desc limit p_limit;
end $$;

create function public.money_chat_update(
  p_id uuid, p_version int, p_status text, p_draft jsonb, p_reply text
) returns public.money_chat_messages language plpgsql security definer set search_path = '' as $$
declare h uuid := private.chat_owner_household(); m public.money_chat_messages;
begin
  if p_status is null or p_status not in ('pending','answered','cancelled') then
    raise exception 'invalid action' using errcode='22023';
  end if;
  select * into m from public.money_chat_messages
    where owner_id=auth.uid() and household_id=h and id=p_id for update;
  if not found then raise exception 'not found' using errcode='PT404'; end if;
  if m.status <> 'pending' or m.version is distinct from p_version then
    raise exception 'message changed; reload' using errcode='PT409';
  end if;
  update public.money_chat_messages set version=version+1, updated_at=clock_timestamp(),
    status=p_status, draft=p_draft, reply=p_reply
    where owner_id=auth.uid() and household_id=h and id=p_id returning * into m;
  return m;
end $$;

-- The lock, existing canonical ledger mutation and receipt link share one
-- transaction. A lost HTTP response cannot leave an orphan or cause a double save.
create function public.money_chat_confirm(p_id uuid, p_version int, p_draft jsonb)
returns public.money_chat_messages language plpgsql security definer set search_path = '' as $$
declare
  h uuid := private.chat_owner_household(); m public.money_chat_messages;
  owner_member uuid; category uuid; receipt uuid; splits jsonb; meta jsonb;
  k text := p_draft->>'kind'; src uuid := (p_draft->>'source_account_id')::uuid;
  dst uuid := (p_draft->>'destination_account_id')::uuid;
  amount bigint := (p_draft->>'amount_paise')::bigint;
  share bigint := (p_draft->>'personal_share_paise')::bigint;
  occurred timestamptz := (p_draft->>'occurred_at')::timestamptz;
  description text := trim(p_draft->>'description');
  ikey text := 'money-chat:' || p_id::text;
begin
  select * into m from public.money_chat_messages
    where owner_id=auth.uid() and household_id=h and id=p_id for update;
  if not found then raise exception 'not found' using errcode='PT404'; end if;
  if m.status='confirmed' and m.version=p_version+1 and m.draft=p_draft then return m; end if;
  if m.status<>'pending' or m.version is distinct from p_version then
    raise exception 'message changed; reload' using errcode='PT409';
  end if;
  if occurred is null or amount is null or amount <= 0 or src is null or k is null
    or share is null or share not between 0 and amount
    or description is null or char_length(description) not between 1 and 240
    or jsonb_typeof(p_draft) is distinct from 'object' or octet_length(p_draft::text)>32768 then
    raise exception 'invalid reviewed draft' using errcode='22023';
  end if;
  splits := coalesce(p_draft->'splits','[]'::jsonb);
  if jsonb_typeof(splits) is distinct from 'array' or jsonb_array_length(splits)>20 then
    raise exception 'invalid splits' using errcode='22023';
  end if;
  if k='transfer' then
    if dst is null or src=dst or share<>amount or splits<>'[]'::jsonb
      or p_draft->>'paid_by_member_id' is not null then
      raise exception 'invalid transfer' using errcode='22023';
    end if;
    select t.transfer_link_id into strict receipt from public.create_transfer(
      h,src,dst,amount,'INR',occurred,ikey,coalesce(p_draft->>'notes',description)) t;
  elsif k in ('income','expense') then
    if dst is not null or (k='income' and splits<>'[]'::jsonb) then
      raise exception 'invalid direction or splits' using errcode='22023';
    end if;
    select hm.id into strict owner_member from public.household_members hm
      where hm.household_id=h and hm.profile_id=auth.uid() and hm.role='owner' and hm.is_active;
    select c.id into category from public.categories c where c.household_id=h and not c.is_archived
      and c.category_type in (k,'both') and lower(trim(c.name))=lower(trim(p_draft->>'category'));
    if category is null then raise exception 'unknown category' using errcode='22023'; end if;
    if share>0 then
      splits := splits || jsonb_build_array(jsonb_build_object('member_id',owner_member,'amount_paise',share));
    end if;
    meta := jsonb_build_object('source','artha-api');
    if k='expense' and jsonb_typeof(p_draft->'metadata')='object' then
      meta := meta || jsonb_build_object('version',1,'platform',p_draft->'platform',
        'subcategory',p_draft->'subcategory','evidence',p_draft->'metadata'->'evidence',
        'attributes',p_draft->'metadata'->'attributes','tags',p_draft->'tags');
    end if;
    select t.id into strict receipt from public.confirm_transaction(h,src,category,
      coalesce((p_draft->>'paid_by_member_id')::uuid,owner_member),k,amount,'INR',occurred,
      splits,ikey,description,p_draft->>'notes',meta) t;
  else raise exception 'unsupported kind' using errcode='22023'; end if;
  update public.money_chat_messages set status='confirmed', version=version+1,
    updated_at=clock_timestamp(),receipt_id=receipt,draft=p_draft,reply=null
    where owner_id=auth.uid() and household_id=h and id=p_id returning * into m;
  return m;
end $$;

revoke all on function public.money_chat_send(uuid,text),
  public.money_chat_list(text,text,timestamptz,uuid,int),
  public.money_chat_update(uuid,int,text,jsonb,text),public.money_chat_confirm(uuid,int,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.money_chat_send(uuid,text),
  public.money_chat_list(text,text,timestamptz,uuid,int),
  public.money_chat_update(uuid,int,text,jsonb,text),public.money_chat_confirm(uuid,int,jsonb)
  to authenticated;
notify pgrst, 'reload schema';

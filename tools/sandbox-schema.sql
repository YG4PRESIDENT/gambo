-- Local virtual-money realm only. No live financial table/policy is changed.
create table if not exists public.gambo_sandbox_accounts (
  owner_eoa text primary key check (owner_eoa ~ '^0x[0-9a-f]{40}$'),
  payload jsonb not null check (payload->>'realm'='sandbox' and lower(payload->>'owner')=owner_eoa and octet_length(payload::text)<2097152)
);
create table if not exists public.gambo_sandbox_operations (
  owner_eoa text not null references public.gambo_sandbox_accounts(owner_eoa), id uuid not null, fingerprint text not null, result jsonb not null,
  primary key(owner_eoa,id)
);
create table if not exists public.gambo_sandbox_rooms (
  id uuid primary key, creator_eoa text not null references public.gambo_sandbox_accounts(owner_eoa), title text not null,
  revision integer not null default 1, locked boolean not null default false, draft jsonb not null, version bigint not null default 0,
  created_at timestamptz not null default clock_timestamp(), check(octet_length(draft::text)<65536)
);
create table if not exists public.gambo_sandbox_room_members (
  room_id uuid not null references public.gambo_sandbox_rooms(id), owner_eoa text not null references public.gambo_sandbox_accounts(owner_eoa),
  public_id uuid not null default gen_random_uuid(), display_name text not null check(length(display_name) between 1 and 24),
  primary key(room_id,owner_eoa), unique(room_id,public_id)
);
create table if not exists public.gambo_sandbox_room_events (
  sequence bigserial primary key, id uuid not null unique default gen_random_uuid(), room_id uuid not null references public.gambo_sandbox_rooms(id),
  owner_eoa text not null, kind text not null, revision integer not null, body jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create unique index if not exists gambo_sandbox_room_receipt on public.gambo_sandbox_room_events(room_id,(body->>'receiptId')) where kind in ('buy','sell','redeem');
create unique index if not exists gambo_sandbox_member_round on public.gambo_sandbox_room_events(room_id,owner_eoa,revision) where kind='buy';
alter table public.gambo_sandbox_accounts enable row level security;
alter table public.gambo_sandbox_operations enable row level security;
alter table public.gambo_sandbox_rooms enable row level security;
alter table public.gambo_sandbox_room_members enable row level security;
alter table public.gambo_sandbox_room_events enable row level security;
revoke all on public.gambo_sandbox_accounts,public.gambo_sandbox_operations,public.gambo_sandbox_rooms,public.gambo_sandbox_room_members,public.gambo_sandbox_room_events from public,anon,authenticated;
grant select,insert on public.gambo_sandbox_accounts to service_role;
grant select on public.gambo_sandbox_operations,public.gambo_sandbox_rooms,public.gambo_sandbox_room_members,public.gambo_sandbox_room_events to service_role;

create or replace function public.gambo_sandbox_room_mutate(p_owner text,p_room uuid,p_kind text,p_revision integer,p_body jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.gambo_sandbox_rooms; member uuid; count_members integer; event_body jsonb;
begin
  if p_kind='create' then
    insert into public.gambo_sandbox_rooms(id,creator_eoa,title,draft) values(p_room,p_owner,p_body->>'title',p_body->'draft') on conflict do nothing;
  end if;
  select * into r from public.gambo_sandbox_rooms where id=p_room for update;
  if not found then raise exception 'Room not found'; end if;
  if p_kind='create' then
    if r.creator_eoa<>p_owner or r.draft->'input' is distinct from p_body->'draft'->'input'
      or r.draft->>'source' is distinct from p_body->'draft'->>'source' or r.title is distinct from p_body->>'title' then raise exception 'Room identity conflict'; end if;
    insert into public.gambo_sandbox_room_members(room_id,owner_eoa,public_id,display_name)
      values(p_room,p_owner,(p_body->>'memberId')::uuid,p_body->>'displayName') on conflict do nothing;
    return true;
  end if;
  select public_id into member from public.gambo_sandbox_room_members where room_id=p_room and owner_eoa=p_owner;
  if p_kind='join' then
    if member is not null then return true; end if;
    select count(*) into count_members from public.gambo_sandbox_room_members where room_id=p_room;
    if count_members>=24 then raise exception 'Room is full'; end if;
    insert into public.gambo_sandbox_room_members(room_id,owner_eoa,display_name) values(p_room,p_owner,p_body->>'displayName') returning public_id into member;
  else
    if member is null then raise exception 'Join the room first'; end if;
    if r.revision<>p_revision then return false; end if;
    if p_kind='edit' then
      if r.locked then return false; end if;
      update public.gambo_sandbox_rooms set draft=p_body->'draft',revision=revision+1 where id=p_room returning * into r;
    elsif p_kind='lock' then
      if r.creator_eoa<>p_owner then raise exception 'Only the creator can lock the draft'; end if;
      update public.gambo_sandbox_rooms set locked=true where id=p_room;
    else raise exception 'Unknown room action'; end if;
  end if;
  event_body:=jsonb_build_object('memberId',member,'displayName',(select display_name from public.gambo_sandbox_room_members where room_id=p_room and owner_eoa=p_owner),
    'receiptId',null,'stance',null,'stakeUnits','0','payoutUnits','0','mode',null,'legs','[]'::jsonb,'positionIds','[]'::jsonb,'parentReceiptId',null);
  insert into public.gambo_sandbox_room_events(room_id,owner_eoa,kind,revision,body) values(p_room,p_owner,case p_kind when 'join' then 'joined' when 'edit' then 'edited' else 'locked' end,r.revision,event_body);
  update public.gambo_sandbox_rooms set version=version+1 where id=p_room;
  return true;
end $$;

-- Remove the old six-argument signature, avoiding ambiguous PostgREST overloads.
drop function if exists public.gambo_sandbox_commit(text,bigint,jsonb,uuid,text,jsonb);
create or replace function public.gambo_sandbox_commit(p_owner text,p_version bigint,p_payload jsonb,
  p_operation uuid default null,p_fingerprint text default null,p_result jsonb default null,p_room jsonb default null,p_action text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare current_payload jsonb; prior record; r public.gambo_sandbox_rooms; member uuid; q jsonb; expected_legs jsonb; event_body jsonb; event_revision integer;
begin
  -- Consistent room -> personal-account lock order; no group wallet or group debit.
  if p_room is not null then
    select * into r from public.gambo_sandbox_rooms where id=(p_room->>'roomId')::uuid for update;
    if not found then raise exception 'Original room unavailable'; end if;
    select public_id into member from public.gambo_sandbox_room_members where room_id=r.id and owner_eoa=p_owner;
    if member is null then raise exception 'Join the room first'; end if;
    if p_action='buy' and (not r.locked or r.revision<>(p_room->>'revision')::integer) then raise exception 'Room revision changed'; end if;
    if p_action='buy' and exists(select 1 from public.gambo_sandbox_room_events where room_id=r.id and owner_eoa=p_owner and revision=r.revision and kind='buy') then
      -- Existing original operations below remain readable/idempotent.
      if p_operation is null or not exists(select 1 from public.gambo_sandbox_operations where owner_eoa=p_owner and id=p_operation) then raise exception 'This round is already placed'; end if;
    end if;
  end if;
  select payload into current_payload from public.gambo_sandbox_accounts where owner_eoa=p_owner for update;
  if current_payload is null then raise exception 'Sandbox account not found'; end if;
  if p_operation is not null then
    select * into prior from public.gambo_sandbox_operations where owner_eoa=p_owner and id=p_operation;
    if found then
      if prior.fingerprint is distinct from p_fingerprint then raise exception 'Original sandbox operation changed'; end if;
      return jsonb_build_object('account',current_payload,'receipt',prior.result,'replayed',true);
    end if;
  end if;
  if (current_payload->>'version')::bigint<>p_version then return jsonb_build_object('conflict',true); end if;
  if p_payload->>'realm' is distinct from 'sandbox' or lower(p_payload->>'owner') is distinct from p_owner
    or (p_payload->>'version')::bigint is distinct from p_version+1 then raise exception 'Sandbox scope/version mismatch'; end if;
  if p_room is not null then
    if p_operation is null then q:=p_payload->'quotes'->-1;
    else select value into q from jsonb_array_elements(current_payload->'quotes') where value->>'id'=p_operation::text; end if;
    if q is null or q->'squad' is distinct from p_room or q->>'kind' is distinct from p_action then raise exception 'Original room quote changed'; end if;
    if p_action='buy' then
      expected_legs:=r.draft->'input'->'legs';
      if p_room->>'stance'='fade' then select jsonb_agg(jsonb_set(value,'{outcomeIndex}',to_jsonb(1-(value->>'outcomeIndex')::integer)) order by n) into expected_legs
        from jsonb_array_elements(expected_legs) with ordinality as x(value,n); end if;
      if q->'preview'->'input'->'legs' is distinct from expected_legs
        or q->'preview'->'input'->>'mode' is distinct from r.draft->'input'->>'mode'
        or q->'preview'->'input'->'weightsBps' is distinct from r.draft->'input'->'weightsBps' then raise exception 'Room selections changed'; end if;
    end if;
  end if;
  update public.gambo_sandbox_accounts set payload=p_payload where owner_eoa=p_owner;
  if p_operation is not null then
    if p_fingerprint is null or p_result is null then raise exception 'Original sandbox receipt required'; end if;
    insert into public.gambo_sandbox_operations(owner_eoa,id,fingerprint,result) values(p_owner,p_operation,p_fingerprint,p_result);
    if p_room is not null and p_action in ('buy','sell','redeem') then
      event_revision:=(p_room->>'revision')::integer;
      event_body:=jsonb_build_object('memberId',member,'displayName',(select display_name from public.gambo_sandbox_room_members where room_id=r.id and owner_eoa=p_owner),
        'receiptId',p_operation,'stance',p_room->>'stance','stakeUnits',p_result->>'amountUnits','payoutUnits',p_result->>'resultUnits',
        'mode',q->'preview'->'input'->'mode','legs',coalesce((select jsonb_agg(jsonb_build_object('leg',jsonb_build_object('eventId',value->>'eventId','marketId',value->>'marketId','outcomeIndex',(value->>'outcomeIndex')::integer),'label',value->>'label')) from jsonb_array_elements(q->'preview'->'legs')),'[]'::jsonb),
        'positionIds',case when p_action='buy' then (select jsonb_agg(value->'id') from jsonb_array_elements(p_payload->'positions') where value->>'quoteId'=p_operation::text) else jsonb_build_array(q->>'positionId') end,
        'parentReceiptId',case when p_action='buy' then null else (select value->>'quoteId' from jsonb_array_elements(current_payload->'positions') where value->>'id'=q->>'positionId') end);
      insert into public.gambo_sandbox_room_events(room_id,owner_eoa,kind,revision,body) values(r.id,p_owner,p_action,event_revision,event_body);
      update public.gambo_sandbox_rooms set version=version+1 where id=r.id;
    end if;
  end if;
  return jsonb_build_object('account',p_payload,'receipt',p_result,'replayed',false);
end $$;
revoke all on function public.gambo_sandbox_room_mutate(text,uuid,text,integer,jsonb),public.gambo_sandbox_commit(text,bigint,jsonb,uuid,text,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.gambo_sandbox_room_mutate(text,uuid,text,integer,jsonb),public.gambo_sandbox_commit(text,bigint,jsonb,uuid,text,jsonb,jsonb,text) to service_role;

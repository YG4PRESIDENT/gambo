-- Migration 31: read-only chain inventory. Independent of pending 27-30 internals.
-- Observational transfers are NOT trades, opening basis, a balance oracle, or
-- authorization. Never write/reset the financial ledger, nonces or money leases.
create table public.gambo_canonical_inventory(
 owner_id uuid not null,wallet_id uuid not null,revision integer not null default 0,
 state jsonb,lease uuid,lease_until timestamptz,updated_at timestamptz not null default now(),
 primary key(owner_id,wallet_id),foreign key(wallet_id,owner_id) references public.gambo_wallets(id,owner_id),
 check(state is null or octet_length(state::text)<=16777216));
create table public.gambo_canonical_inventory_ranges(
 owner_id uuid not null,wallet_id uuid not null,epoch integer not null,
 from_block numeric(78,0) not null,to_block numeric(78,0) not null,block_hash text not null,target jsonb not null,
 created_at timestamptz not null default now(),primary key(owner_id,wallet_id,epoch,from_block),
 foreign key(owner_id,wallet_id) references public.gambo_canonical_inventory(owner_id,wallet_id),
 check(from_block>=0 and to_block>=from_block and block_hash ~ '^0x[0-9a-f]{64}$'));
create table public.gambo_canonical_inventory_transfers(
 owner_id uuid not null,wallet_id uuid not null,epoch integer not null,event_id text not null,
 payload jsonb not null,created_at timestamptz not null default now(),
 primary key(owner_id,wallet_id,epoch,event_id),
 foreign key(owner_id,wallet_id) references public.gambo_canonical_inventory(owner_id,wallet_id),
 check(octet_length(payload::text)<8192));
create table public.gambo_canonical_inventory_reorgs(
 owner_id uuid not null,wallet_id uuid not null,epoch integer not null,old_state jsonb not null,new_target jsonb not null,
 detected_at timestamptz not null default now(),primary key(owner_id,wallet_id,epoch),
 foreign key(owner_id,wallet_id) references public.gambo_canonical_inventory(owner_id,wallet_id));

create function public.gambo_claim_canonical_inventory(p_owner uuid,p_wallet uuid) returns jsonb
 language plpgsql security definer set search_path='' as $$
declare s public.gambo_canonical_inventory;l uuid:=gen_random_uuid();
begin
 if not exists(select 1 from public.gambo_wallets where id=p_wallet and owner_id=p_owner and chain_id=137) then raise exception 'Personal wallet not found';end if;
 insert into public.gambo_canonical_inventory(owner_id,wallet_id) values(p_owner,p_wallet) on conflict do nothing;
 select * into s from public.gambo_canonical_inventory where owner_id=p_owner and wallet_id=p_wallet for update;
 if s.lease_until>clock_timestamp() then return null;end if;
 update public.gambo_canonical_inventory set lease=l,lease_until=clock_timestamp()+interval '10 minutes' where owner_id=p_owner and wallet_id=p_wallet;
 return jsonb_build_object('state',s.state,'lease',l,'revision',s.revision);
end $$;

create function public.gambo_apply_canonical_inventory(p_owner uuid,p_wallet uuid,p_lease uuid,p_revision integer,
 p_state jsonb,p_transfers jsonb,p_range jsonb,p_invalidated boolean) returns boolean
 language plpgsql security definer set search_path='' as $$
declare s public.gambo_canonical_inventory;w public.gambo_wallets;r jsonb;prior jsonb;e integer;old_epoch integer;from_n numeric;to_n numeric;
begin
 select * into w from public.gambo_wallets where id=p_wallet and owner_id=p_owner and chain_id=137;
 if not found then raise exception 'Personal wallet not found';end if;
 select * into s from public.gambo_canonical_inventory where owner_id=p_owner and wallet_id=p_wallet for update;
 if not found or s.lease is distinct from p_lease or s.revision<>p_revision or s.lease_until<clock_timestamp() then raise exception 'Stale canonical inventory claim';end if;
 if p_state is null or p_invalidated is null or jsonb_typeof(p_transfers) is distinct from 'array' or jsonb_array_length(p_transfers)>229376
  or octet_length(p_state::text)>16777216 or p_state->>'version' is distinct from '1' or p_state->>'chainId' is distinct from '137'
  or p_state->>'ownerId' is distinct from p_owner::text or p_state->>'walletId' is distinct from p_wallet::text or p_state->>'wallet' is distinct from w.deposit_address
  or p_state->>'epoch' is null or p_state->>'epoch' !~ '^(0|[1-9][0-9]{0,8})$'
  or p_state->>'phase' is null or p_state->>'phase' not in ('scan','reconcile','complete') or p_state->>'nextBlock' !~ '^(0|[1-9][0-9]{0,77})$'
  or p_state#>>'{start,number}' !~ '^(0|[1-9][0-9]{0,77})$' or p_state#>>'{target,number}' !~ '^(0|[1-9][0-9]{0,77})$'
  or p_state#>>'{target,hash}' !~ '^0x[0-9a-f]{64}$' or p_state#>>'{start,hash}' !~ '^0x[0-9a-f]{64}$'
  or (p_state->>'filter')::integer not between 0 and 13 or (p_state->>'span')::integer not between 1 and 100000
  or jsonb_typeof(p_state->'assets') is distinct from 'object' or jsonb_typeof(p_state->'staged') is distinct from 'array'
  or (p_state->>'verifiedStart')::boolean is distinct from (p_state#>>'{start,number}'='0') then raise exception 'Bound canonical inventory evidence required';end if;
 e:=(p_state->>'epoch')::integer;old_epoch:=coalesce((s.state->>'epoch')::integer,0);
 if e<>old_epoch+(case when p_invalidated then 1 else 0 end) or (p_invalidated and s.state is null) then raise exception 'Invalid inventory epoch';end if;
 if p_invalidated then
  if p_range is not null or jsonb_array_length(p_transfers)<>0 or p_state->>'phase'<>'scan' or p_state->>'nextBlock' is distinct from p_state#>>'{start,number}' then raise exception 'Reorg requires inventory replay';end if;
  insert into public.gambo_canonical_inventory_reorgs(owner_id,wallet_id,epoch,old_state,new_target) values(p_owner,p_wallet,e,s.state,p_state->'target');
 elsif s.state is null then
  if p_state->>'phase'<>'scan' or (p_state->>'filter')::integer not between 0 and 1
   or p_state->>'nextBlock' is distinct from p_state#>>'{start,number}' or p_state->>'last' is not null or p_range is not null then raise exception 'Initial inventory requires exact start';end if;
 elsif s.state is not null then
  if p_state->'start' is distinct from s.state->'start' or (p_state->>'nextBlock')::numeric<(s.state->>'nextBlock')::numeric then raise exception 'Inventory start/continuation changed';end if;
  if p_state->'target' is distinct from s.state->'target' and s.state->>'phase'<>'complete' then raise exception 'Inventory target changed without replay';end if;
  if p_range is null and (p_state->'last' is distinct from s.state->'last' or (p_state->>'filter')::integer not in (0,(s.state->>'filter')::integer,(s.state->>'filter')::integer+1)) then raise exception 'Invalid inventory filter continuation';end if;
 end if;
 if p_range is not null then
  from_n:=coalesce((s.state->>'nextBlock')::numeric,(p_state#>>'{start,number}')::numeric);to_n:=(p_range->>'number')::numeric;
  if s.state is null or (s.state->>'filter')::integer<>13 or to_n is distinct from (s.state->>'rangeEnd')::numeric
   or to_n>(p_state#>>'{target,number}')::numeric or p_state->'last' is distinct from p_range or (p_state->>'nextBlock')::numeric<>to_n+1 or to_n<from_n or to_n-from_n>=100000
   or (p_state->>'filter')::integer<>0 or p_state->>'rangeEnd' is not null then raise exception 'Exact contiguous completed range required';end if;
  insert into public.gambo_canonical_inventory_ranges(owner_id,wallet_id,epoch,from_block,to_block,block_hash,target)
   values(p_owner,p_wallet,e,from_n,to_n,p_range->>'hash',p_state->'target');
 elsif jsonb_array_length(p_transfers)>0 or (s.state is not null and not p_invalidated and p_state->>'nextBlock' is distinct from s.state->>'nextBlock') then raise exception 'Transfers require completed range';end if;
 for r in select value from jsonb_array_elements(p_transfers) loop
  if r->>'id' !~ '^137:0x[0-9a-f]{64}:0x[0-9a-f]{64}:[0-9]+:[0-9]+$' or r->>'transactionHash' !~ '^0x[0-9a-f]{64}$'
   or r->>'asset' !~ '^erc(20|1155):137:0x[0-9a-f]{40}(:[0-9]+)?$' or r->>'units' !~ '^(0|[1-9][0-9]{0,77})$'
   or r->>'delta' !~ '^-?(0|[1-9][0-9]{0,77})$' or (r->>'units')::numeric>115792089237316195423570985008687907853269984665640564039457584007913129639935
   or (r->>'blockNumber')::numeric not between from_n and to_n or (r->>'from'<>w.deposit_address and r->>'to'<>w.deposit_address)
   or r->>'attribution' is distinct from 'unknown' or r->>'basisUnits' is not null or r->>'proceedsUnits' is not null then raise exception 'Exact unattributed owned transfer required';end if;
  select payload into prior from public.gambo_canonical_inventory_transfers where owner_id=p_owner and wallet_id=p_wallet and epoch=e and event_id=r->>'id';
  if found and prior is distinct from r then raise exception 'Conflicting canonical inventory identity';end if;
  insert into public.gambo_canonical_inventory_transfers(owner_id,wallet_id,epoch,event_id,payload) values(p_owner,p_wallet,e,r->>'id',r) on conflict do nothing;
 end loop;
 if p_state->>'phase'='complete' and ((s.state->>'phase') not in ('reconcile','complete') or (p_state->>'filter')::integer<>0 or not (p_state->>'verifiedStart')::boolean or not (p_state->>'balanceReconciled')::boolean
  or p_state->>'error' is not null or (p_state->>'nextBlock')::numeric<=(p_state#>>'{target,number}')::numeric
  or exists(select 1 from jsonb_each(p_state->'assets') a where a.value->>'observedUnits' is null or a.value->>'observedUnits' is distinct from a.value->>'expectedUnits')) then raise exception 'Reconciled inventory completion required';end if;
 update public.gambo_canonical_inventory set state=p_state,revision=revision+1,lease=null,lease_until=null,updated_at=clock_timestamp() where owner_id=p_owner and wallet_id=p_wallet;
 return true;
end $$;

create function public.gambo_read_canonical_inventory(p_owner uuid,p_wallet uuid) returns jsonb
 language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from public.gambo_wallets where id=p_wallet and owner_id=p_owner and chain_id=137) then raise exception 'Personal wallet not found';end if;
 return (select state from public.gambo_canonical_inventory where owner_id=p_owner and wallet_id=p_wallet);
end $$;

alter table public.gambo_canonical_inventory enable row level security;
alter table public.gambo_canonical_inventory_ranges enable row level security;
alter table public.gambo_canonical_inventory_transfers enable row level security;
alter table public.gambo_canonical_inventory_reorgs enable row level security;
revoke all on public.gambo_canonical_inventory,public.gambo_canonical_inventory_ranges,public.gambo_canonical_inventory_transfers,public.gambo_canonical_inventory_reorgs from public,anon,authenticated,service_role;
grant select on public.gambo_canonical_inventory,public.gambo_canonical_inventory_ranges,public.gambo_canonical_inventory_transfers,public.gambo_canonical_inventory_reorgs to service_role;
revoke all on function public.gambo_claim_canonical_inventory(uuid,uuid),public.gambo_apply_canonical_inventory(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb,boolean),public.gambo_read_canonical_inventory(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gambo_claim_canonical_inventory(uuid,uuid),public.gambo_apply_canonical_inventory(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb,boolean),public.gambo_read_canonical_inventory(uuid,uuid) to service_role;

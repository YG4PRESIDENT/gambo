-- Migration 29. Discovery is not spend authority. Never infer coverage from a
-- terminal cursor, or basis from a mark/position average-price field.
create table public.gambo_history_streams(
 owner_id uuid not null,wallet_id uuid not null,stream text not null check(stream in ('positions','closed_positions','combo_positions','trades','activity','combo_activity')),
 cursor text,epoch bigint not null default 0,pages bigint not null default 0,exhausted boolean not null default false,capped boolean not null default false,conflict boolean not null default false,
 watermark bigint,lease uuid,lease_until timestamptz,updated_at timestamptz not null default now(),
 primary key(owner_id,wallet_id,stream),foreign key(wallet_id,owner_id) references public.gambo_wallets(id,owner_id));
create table public.gambo_history_discoveries(
 owner_id uuid not null,wallet_id uuid not null,stream text not null,event_key text not null,asset text,transaction_hash text,event_time bigint,payload jsonb not null,
 first_seen timestamptz not null default now(),last_seen timestamptz not null default now(),
 primary key(owner_id,wallet_id,stream,event_key),foreign key(owner_id,wallet_id,stream) references public.gambo_history_streams(owner_id,wallet_id,stream),
 check(octet_length(payload::text)<32768));
create table public.gambo_history_conflicts(owner_id uuid not null,wallet_id uuid not null,stream text not null,event_key text not null,original jsonb not null,conflicting jsonb not null,observed_at timestamptz not null default now(),primary key(owner_id,wallet_id,stream,event_key));
create table public.gambo_history_receipts(
 owner_id uuid not null,wallet_id uuid not null,transaction_hash text not null,status text not null default 'discovered' check(status in ('discovered','canonical','unattributed','reorg','linked_original')),
 block_number numeric(78,0),block_hash text,event_id text,reason text,lease uuid,lease_until timestamptz,checked_at timestamptz,
 primary key(owner_id,wallet_id,transaction_hash),foreign key(wallet_id,owner_id) references public.gambo_wallets(id,owner_id));
create table public.gambo_history_events(
 owner_id uuid not null,wallet_id uuid not null,event_id text not null,transaction_hash text not null,block_number numeric(78,0) not null,block_hash text not null,
 asset text not null,side text not null check(side in ('BUY','SELL')),quantity_units numeric(78,0) not null check(quantity_units>0),cash_units numeric(78,0) not null check(cash_units>=0),
 payload jsonb not null,original_event_key text,postings jsonb not null check(public.gambo_balanced_postings(postings)),created_at timestamptz not null default now(),
 primary key(owner_id,wallet_id,event_id),foreign key(owner_id,wallet_id,transaction_hash) references public.gambo_history_receipts(owner_id,wallet_id,transaction_hash),check(octet_length(payload::text)<65536));
create trigger gambo_history_event_immutable before update or delete on public.gambo_history_events for each row execute function public.gambo_freeze_execution_quote();
create index gambo_history_pending on public.gambo_history_receipts(checked_at nulls first);

create function public.gambo_claim_history_page(p_owner uuid,p_wallet uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.gambo_history_streams;l uuid:=gen_random_uuid();
begin
 if not exists(select 1 from public.gambo_wallets where id=p_wallet and owner_id=p_owner and chain_id=137) then raise exception 'Personal wallet not found';end if;
 insert into public.gambo_history_streams(owner_id,wallet_id,stream) select p_owner,p_wallet,v from unnest(array['positions','closed_positions','combo_positions','trades','activity','combo_activity']) v on conflict do nothing;
 select * into s from public.gambo_history_streams where owner_id=p_owner and wallet_id=p_wallet and not capped and not conflict and (lease_until is null or lease_until<clock_timestamp()) and (not exhausted or updated_at<clock_timestamp()-interval '60 seconds') order by exhausted,pages,updated_at,stream for update skip locked limit 1;
 if not found then return null;end if;
 update public.gambo_history_streams set lease=l,lease_until=clock_timestamp()+interval '30 seconds',epoch=epoch+case when exhausted then 1 else 0 end,cursor=case when exhausted then null else cursor end,exhausted=false where owner_id=p_owner and wallet_id=p_wallet and stream=s.stream returning * into s;
 return to_jsonb(s);
end $$;
create function public.gambo_apply_history_page(p_owner uuid,p_wallet uuid,p_stream text,p_lease uuid,p_cursor text,p_next text,p_exhausted boolean,p_capped boolean,p_rows jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare s public.gambo_history_streams;r jsonb;prior public.gambo_history_discoveries;has_conflict boolean:=false;
begin
 select * into s from public.gambo_history_streams where owner_id=p_owner and wallet_id=p_wallet and stream=p_stream for update;
 if not found or s.lease is distinct from p_lease or s.lease_until<clock_timestamp() or s.cursor is distinct from p_cursor then raise exception 'Stale history page claim';end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>100 or (not p_exhausted and not p_capped and (p_next is null or p_next is not distinct from p_cursor)) or (p_exhausted and (p_capped or p_next is not null)) then raise exception 'Invalid bounded history continuation';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if length(r->>'key') not between 1 and 400 or (r->>'transactionHash' is not null and r->>'transactionHash' !~ '^0x[0-9a-f]{64}$') then raise exception 'Invalid discovery identity';end if;
  select * into prior from public.gambo_history_discoveries where owner_id=p_owner and wallet_id=p_wallet and stream=p_stream and event_key=r->>'key';
  if found and prior.payload is distinct from r->'payload' and p_stream not in ('positions','closed_positions','combo_positions') then
   insert into public.gambo_history_conflicts values(p_owner,p_wallet,p_stream,r->>'key',prior.payload,r->'payload',clock_timestamp()) on conflict do nothing;has_conflict:=true;
  elsif found then
   update public.gambo_history_discoveries set last_seen=clock_timestamp(),payload=case when p_stream in ('positions','closed_positions','combo_positions') then r->'payload' else payload end where owner_id=p_owner and wallet_id=p_wallet and stream=p_stream and event_key=r->>'key';
  else
   insert into public.gambo_history_discoveries(owner_id,wallet_id,stream,event_key,asset,transaction_hash,event_time,payload) values(p_owner,p_wallet,p_stream,r->>'key',r->>'asset',r->>'transactionHash',(r->>'timestamp')::bigint,r->'payload');
  end if;
  if r->>'transactionHash' is not null then insert into public.gambo_history_receipts(owner_id,wallet_id,transaction_hash) values(p_owner,p_wallet,r->>'transactionHash') on conflict do nothing;end if;
 end loop;
 update public.gambo_history_streams set cursor=p_next,pages=pages+1,exhausted=p_exhausted,capped=p_capped,conflict=conflict or has_conflict,watermark=greatest(watermark,(select max((value->>'timestamp')::bigint) from jsonb_array_elements(p_rows))),lease=null,lease_until=null,updated_at=clock_timestamp() where owner_id=p_owner and wallet_id=p_wallet and stream=p_stream;
 return not has_conflict;
end $$;
create function public.gambo_claim_history_receipt(p_owner uuid default null,p_wallet uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.gambo_history_receipts;l uuid:=gen_random_uuid();
begin
 select h.* into r from public.gambo_history_receipts h where (p_owner is null or h.owner_id=p_owner) and (p_wallet is null or h.wallet_id=p_wallet) and h.status<>'reorg' and (h.lease_until is null or h.lease_until<clock_timestamp()) and (h.checked_at is null or h.checked_at<clock_timestamp()-interval '5 minutes') order by h.checked_at nulls first,h.transaction_hash for update skip locked limit 1;
 if not found then return null;end if;
 update public.gambo_history_receipts set lease=l,lease_until=clock_timestamp()+interval '30 seconds' where owner_id=r.owner_id and wallet_id=r.wallet_id and transaction_hash=r.transaction_hash;
 return to_jsonb(r)||jsonb_build_object('lease',l);
end $$;
create function public.gambo_apply_history_receipt(p_owner uuid,p_wallet uuid,p_hash text,p_lease uuid,p_event jsonb,p_reason text default null) returns text language plpgsql security definer set search_path='' as $$
declare r public.gambo_history_receipts;e public.gambo_history_events;original text;qty numeric;cash numeric;
begin
 -- Same lock used by original-operation accounting; no original is retried.
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text||':'||p_wallet::text,22));
 select * into r from public.gambo_history_receipts where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash for update;
 if not found or r.lease is distinct from p_lease or r.lease_until<clock_timestamp() then raise exception 'Stale canonical receipt claim';end if;
 if p_event is null then
  update public.gambo_history_receipts set status=case when p_reason='canonical_block_changed' then 'reorg' else 'unattributed' end,reason=left(p_reason,200),checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;return 'unattributed';
 end if;
 if p_event->>'transactionHash' is distinct from p_hash or p_event->>'blockHash' !~ '^0x[0-9a-f]{64}$' or p_event->>'units' !~ '^[1-9][0-9]{0,77}$' or p_event->>'cashUnits' !~ '^(0|[1-9][0-9]{0,77})$' or not public.gambo_balanced_postings(p_event->'postings') then raise exception 'Exact balanced canonical receipt required';end if;
 qty:=(p_event->>'units')::numeric;cash:=(p_event->>'cashUnits')::numeric;
 if qty>115792089237316195423570985008687907853269984665640564039457584007913129639935 or cash>115792089237316195423570985008687907853269984665640564039457584007913129639935 then raise exception 'uint256 overflow';end if;
 select * into e from public.gambo_history_events where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash limit 1;
 if found then
  if e.payload is distinct from p_event then update public.gambo_history_receipts set status='reorg',reason='canonical_evidence_changed',checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;return 'reorg';end if;
 else
  -- Match canonical economic and tx/asset identities to original accounting.
  -- Ambiguous local/import overlap is blocked, not silently counted twice.
  select j.event_key into original from public.ledger_entries j where j.owner_id=p_owner and j.wallet_id=p_wallet and j.phase='CONFIRMED' and j.purpose=p_event->>'side' and lower(j.evidence->>'transactionHash')=p_hash and exists(select 1 from jsonb_array_elements(j.postings) p where p->>'asset'=p_event->>'asset' and p->>'account'='user_position_units' and abs((p->>'delta')::numeric)=qty) and exists(select 1 from jsonb_array_elements(j.postings) p where p->>'account' in ('user_pusd_available','user_pusd_reserved') and p->>'asset'='erc20:137:0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb' and abs((p->>'delta')::numeric)=cash) limit 1;
  if original is null and exists(select 1 from public.ledger_entries j where j.owner_id=p_owner and j.wallet_id=p_wallet and lower(j.evidence->>'transactionHash')=p_hash) then
   update public.gambo_history_receipts set status='unattributed',reason='ambiguous_original_overlap',checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;return 'unattributed';
  end if;
  insert into public.gambo_history_events(owner_id,wallet_id,event_id,transaction_hash,block_number,block_hash,asset,side,quantity_units,cash_units,payload,original_event_key,postings) values(p_owner,p_wallet,p_event->>'id',p_hash,(p_event->>'blockNumber')::numeric,p_event->>'blockHash',p_event->>'asset',p_event->>'side',qty,cash,p_event,original,case when original is null then p_event->'postings' else '[]'::jsonb end);
 end if;
 if original is null and exists(select 1 from public.ledger_entries j where j.owner_id=p_owner and j.wallet_id=p_wallet and lower(j.evidence->>'transactionHash')=p_hash) then original:='late_original_recovery';end if;
 update public.gambo_history_receipts set status=case when coalesce(original,e.original_event_key) is null then 'canonical' else 'linked_original' end,block_number=(p_event->>'blockNumber')::numeric,block_hash=p_event->>'blockHash',event_id=p_event->>'id',reason=null,checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;
 return 'canonical';
end $$;

-- A late original recovery supersedes the imported financial projection, not
-- its immutable receipt evidence. Consumers count history postings ONLY while
-- receipt status is canonical; linked originals are already in ledger_entries.
create function public.gambo_history_link_original() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.phase='CONFIRMED' and new.evidence->>'transactionHash' is not null then
  update public.gambo_history_receipts h set status='linked_original',reason='late_original_recovery' where h.owner_id=new.owner_id and h.wallet_id=new.wallet_id and h.transaction_hash=lower(new.evidence->>'transactionHash') and h.status='canonical';
 end if;return new;
end $$;
create trigger gambo_history_original_link after insert on public.ledger_entries for each row execute function public.gambo_history_link_original();
revoke all on function public.gambo_history_link_original() from public,anon,authenticated,service_role;

-- Canonical per-asset observations rotate work past the old first-20 ceiling.
-- These are historical evidence, never a spending cache or coverage proof.
create table public.gambo_history_balances(owner_id uuid not null,wallet_id uuid not null,asset text not null,units numeric(78,0) not null check(units>=0),block_number numeric(78,0) not null,block_hash text not null,observed_at timestamptz not null,primary key(owner_id,wallet_id,asset),foreign key(wallet_id,owner_id) references public.gambo_wallets(id,owner_id));
create function public.gambo_history_inventory_candidates(p_owner uuid,p_wallet uuid) returns table(asset text) language sql stable security definer set search_path='' as $$
 select d.asset from (select distinct h.asset from public.gambo_history_discoveries h where h.owner_id=p_owner and h.wallet_id=p_wallet and h.asset is not null) d left join public.gambo_history_balances b on b.owner_id=p_owner and b.wallet_id=p_wallet and b.asset=d.asset order by b.observed_at nulls first,d.asset limit 20
$$;
create function public.gambo_record_history_balances(p_owner uuid,p_wallet uuid,p_block text,p_hash text,p_rows jsonb) returns void language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
 if not exists(select 1 from public.gambo_wallets where id=p_wallet and owner_id=p_owner) or p_block !~ '^(0|[1-9][0-9]{0,77})$' or p_hash !~ '^0x[0-9a-f]{64}$' or jsonb_array_length(p_rows)>20 then raise exception 'Owned canonical balance evidence required';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if r->>'asset' !~ '^(clob|combo):[1-9][0-9]{0,77}$' or r->>'units' !~ '^(0|[1-9][0-9]{0,77})$' or (r->>'units')::numeric>115792089237316195423570985008687907853269984665640564039457584007913129639935 then raise exception 'Exact uint256 balance required';end if;
  insert into public.gambo_history_balances values(p_owner,p_wallet,r->>'asset',(r->>'units')::numeric,p_block::numeric,p_hash,clock_timestamp()) on conflict(owner_id,wallet_id,asset) do update set units=excluded.units,block_number=excluded.block_number,block_hash=excluded.block_hash,observed_at=excluded.observed_at;
 end loop;
end $$;
alter table public.gambo_history_balances enable row level security;
revoke all on public.gambo_history_balances from public,anon,authenticated,service_role;
grant select on public.gambo_history_balances to service_role;
revoke all on function public.gambo_history_inventory_candidates(uuid,uuid),public.gambo_record_history_balances(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.gambo_history_inventory_candidates(uuid,uuid),public.gambo_record_history_balances(uuid,uuid,text,text,jsonb) to service_role;

-- Preserve tracked FIFO and exact final-remainder conservation. Redemption
-- attribution now requires reviewed per-position module payout evidence, even
-- for one position; a transaction-wide incoming transfer is insufficient.
create or replace function public.gambo_dispose_lots(p_owner uuid,p_wallet uuid,p_asset text,p_units numeric,p_net numeric,p_event text,p_op uuid,p_kind text) returns jsonb language plpgsql security definer set search_path='' as $$
declare lot public.gambo_position_lots;needed numeric:=p_units;take numeric;basis numeric;net numeric;known numeric;known_net numeric;allocated_net numeric:=0;total_basis numeric:=0;allocation jsonb;
begin
 if p_units<=0 or p_units<>trunc(p_units) or (p_net is not null and (p_net<0 or p_net<>trunc(p_net))) then raise exception 'Positive exact disposition required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text||':'||p_wallet::text,22));
 if p_kind='REDEEM' then
  select a into allocation from public.gambo_wallet_receipt_accounting r cross join lateral jsonb_array_elements(coalesce(r.evidence->'positionPayouts','[]')) a where r.operation_id=p_op and r.owner_id=p_owner and r.wallet_id=p_wallet and 'polymarket:137:'||(a->>'positionKey')=p_asset and (a->>'burnedUnits')::numeric=p_units and a->>'evidenceId' is not null;
  p_net:=case when allocation is null then null else (allocation->>'payoutUnits')::numeric end;
 end if;
 select least(p_units,coalesce(sum(remaining_units),0)) into known from public.gambo_position_lots where owner_id=p_owner and wallet_id=p_wallet and asset=p_asset;
 known_net:=case when p_net is not null then trunc(p_net*known/p_units) else null end;
 for lot in select * from public.gambo_position_lots where owner_id=p_owner and wallet_id=p_wallet and asset=p_asset and remaining_units>0 order by sequence for update loop
  exit when needed=0;take:=least(needed,lot.remaining_units);basis:=case when take=lot.remaining_units then lot.remaining_basis_units else trunc(lot.remaining_basis_units*take/lot.remaining_units) end;
  net:=case when p_net is null then null when p_units-needed+take=known then known_net-allocated_net else trunc(p_net*take/p_units) end;
  insert into public.gambo_lot_disposals values(p_event,lot.id,p_op,p_kind,take,basis,net);
  update public.gambo_position_lots set remaining_units=remaining_units-take,remaining_basis_units=remaining_basis_units-basis where id=lot.id;
  needed:=needed-take;total_basis:=total_basis+basis;allocated_net:=allocated_net+coalesce(net,0);
 end loop;
 return jsonb_build_object('knownUnits',known::text,'knownBasisUnits',total_basis::text,'knownNetUnits',case when p_net is null then null else allocated_net::text end,'unattributedUnits',needed::text,'unattributedNetUnits',case when p_net is null then null else (p_net-allocated_net)::text end,'basisScope','gambo-confirmed-lots-FIFO');
end $$;

-- RLS + service-only narrow RPCs. Ordinary clients cannot submit discovered
-- prices as financial evidence, advance checkpoints, or write import journals.
alter table public.gambo_history_streams enable row level security;
alter table public.gambo_history_discoveries enable row level security;
alter table public.gambo_history_conflicts enable row level security;
alter table public.gambo_history_receipts enable row level security;
alter table public.gambo_history_events enable row level security;
revoke all on public.gambo_history_streams,public.gambo_history_discoveries,public.gambo_history_conflicts,public.gambo_history_receipts,public.gambo_history_events from public,anon,authenticated,service_role;
grant select on public.gambo_history_streams,public.gambo_history_discoveries,public.gambo_history_conflicts,public.gambo_history_receipts,public.gambo_history_events to service_role;
revoke all on function public.gambo_claim_history_page(uuid,uuid),public.gambo_apply_history_page(uuid,uuid,text,uuid,text,text,boolean,boolean,jsonb),public.gambo_claim_history_receipt(uuid,uuid),public.gambo_apply_history_receipt(uuid,uuid,text,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.gambo_claim_history_page(uuid,uuid),public.gambo_apply_history_page(uuid,uuid,text,uuid,text,text,boolean,boolean,jsonb),public.gambo_claim_history_receipt(uuid,uuid),public.gambo_apply_history_receipt(uuid,uuid,text,uuid,jsonb,text) to service_role;

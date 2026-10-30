-- Migration 32. Read-only canonical history projection; never creates a signing
-- challenge/order/lot, moves money, or rewrites an original financial journal.
alter table public.gambo_history_events drop constraint gambo_history_events_side_check;
alter table public.gambo_history_events add check(side in ('BUY','SELL','REDEEM'));
create table public.gambo_history_receipt_batches(
 owner_id uuid not null,wallet_id uuid not null,transaction_hash text not null,events jsonb not null,
 primary key(owner_id,wallet_id,transaction_hash),foreign key(owner_id,wallet_id,transaction_hash) references public.gambo_history_receipts(owner_id,wallet_id,transaction_hash));
create trigger gambo_history_batch_immutable before update or delete on public.gambo_history_receipt_batches for each row execute function public.gambo_freeze_execution_quote();

-- Do not let one recovered original suppress unrelated events in the same TX.
-- The original receipt decoders use 137:tx:logIndex as source_item. Log identity
-- plus signed per-asset economics is exact; TX/asset/amount alone is not.
create function public.gambo_history_original_for(p_owner uuid,p_wallet uuid,e jsonb) returns text
 language sql stable security definer set search_path='' as $$
 select j.event_key from public.ledger_entries j
 where j.owner_id=p_owner and j.wallet_id=p_wallet and j.phase='CONFIRMED' and j.purpose=e->>'side'
 and lower(j.evidence->>'transactionHash')=e->>'transactionHash'
 and (j.source_item='137:'||(e->>'transactionHash')||':'||(e->>'logIndex') or
   (e->>'side'='REDEEM' and exists(select 1 from jsonb_array_elements(coalesce(j.evidence#>'{receiptAccountingEvidence,positionPayouts}','[]')) a
    where 'polymarket:137:'||(a->>'positionKey')=e->>'asset' and a->>'burnedUnits'=e->>'units' and a->>'payoutUnits'=e->>'cashUnits'
    and a->>'evidenceId'=(e->>'module')||':'||(e->>'logIndex'))))
 and exists(select 1 from jsonb_array_elements(j.postings) p where p->>'asset'=e->>'asset' and p->>'account' in ('user_position_units','user_position_reserved')
  and (p->>'delta')::numeric=(case when e->>'side'='BUY' then 1 else -1 end)*(e->>'units')::numeric)
 and (e->>'side'='REDEEM' or exists(select 1 from jsonb_array_elements(j.postings) p where p->>'account' in ('user_pusd_available','user_pusd_reserved')
  and p->>'asset'='erc20:137:0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb'
  and (p->>'delta')::numeric=(case when e->>'side'='BUY' then -1 else 1 end)*(e->>'cashUnits')::numeric))
 order by j.event_key limit 1
$$;
create or replace function public.gambo_history_link_original() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.phase='CONFIRMED' and new.evidence->>'transactionHash' is not null then
  update public.gambo_history_receipts h set status='linked_original',reason='exact_original_overlap'
   where h.owner_id=new.owner_id and h.wallet_id=new.wallet_id and h.transaction_hash=lower(new.evidence->>'transactionHash') and h.status='canonical'
   and exists(select 1 from public.gambo_history_events e where e.owner_id=h.owner_id and e.wallet_id=h.wallet_id and e.transaction_hash=h.transaction_hash)
   and not exists(select 1 from public.gambo_history_events e where e.owner_id=h.owner_id and e.wallet_id=h.wallet_id and e.transaction_hash=h.transaction_hash
    and public.gambo_history_original_for(e.owner_id,e.wallet_id,e.payload) is null);
 end if;return new;
end $$;

create function public.gambo_apply_history_receipt_events(p_owner uuid,p_wallet uuid,p_hash text,p_lease uuid,p_events jsonb,p_reason text default null) returns text
 language plpgsql security definer set search_path='' as $$
declare r public.gambo_history_receipts;e jsonb;prior jsonb;original text;ids integer;linked boolean:=true;cash numeric;qty numeric;sign numeric;collateral text:='erc20:137:0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb';
begin
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text||':'||p_wallet::text,22));
 select * into r from public.gambo_history_receipts where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash for update;
 if not found or r.lease is distinct from p_lease or r.lease_until<clock_timestamp() then raise exception 'Stale canonical receipt claim';end if;
 if p_events is null then
  update public.gambo_history_receipts set status=case when p_reason='canonical_block_changed' or status in ('canonical','linked_original') then 'reorg' else 'unattributed' end,
   reason=left(p_reason,200),checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;return 'unattributed';
 end if;
 if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) not between 1 and 1000 then raise exception 'Bounded canonical event set required';end if;
 select least(count(distinct value->>'id'),count(distinct value->>'logIndex')) into ids from jsonb_array_elements(p_events);
 if ids<>jsonb_array_length(p_events) then raise exception 'Duplicate canonical event identity';end if;
 select events into prior from public.gambo_history_receipt_batches where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;
 if (found and prior is distinct from p_events) or (r.block_hash is not null and r.block_hash is distinct from p_events->0->>'blockHash') then
  update public.gambo_history_receipts set status='reorg',reason='canonical_evidence_changed',checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;return 'reorg';
 end if;
 if exists(select 1 from jsonb_array_elements(p_events) v join public.ledger_entries j on j.owner_id=p_owner and j.wallet_id=p_wallet and j.phase='CONFIRMED'
  and lower(j.evidence->>'transactionHash')=p_hash and j.source_item='137:'||p_hash||':'||(v->>'logIndex')
  where public.gambo_history_original_for(p_owner,p_wallet,v) is null) then
  update public.gambo_history_receipts set status='unattributed',reason='original_economics_conflict',checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;
  return 'unattributed';
 end if;
 for e in select value from jsonb_array_elements(p_events) loop
  if coalesce(e->>'transactionHash','')<>p_hash or coalesce(e->>'blockHash','') !~ '^0x[0-9a-f]{64}$'
   or coalesce(e->>'units','') !~ '^[1-9][0-9]{0,77}$' or coalesce(e->>'cashUnits','') !~ '^(0|[1-9][0-9]{0,77})$'
   or coalesce(e->>'feeUnits','') !~ '^(0|[1-9][0-9]{0,77})$' or coalesce(e->>'blockNumber','') !~ '^(0|[1-9][0-9]{0,77})$'
   or coalesce(e->>'transactionIndex','') !~ '^(0|[1-9][0-9]{0,8})$' or coalesce(e->>'logIndex','') !~ '^(0|[1-9][0-9]{0,8})$'
   or (e->>'side' in ('BUY','SELL') and coalesce(e->>'orderHash','') !~ '^0x[0-9a-f]{64}$')
   or (e->>'side'='REDEEM' and e->>'orderHash' is not null) or coalesce(e->>'contract','') !~ '^0x[0-9a-f]{40}$'
   or e->>'side' not in ('BUY','SELL','REDEEM') or e->>'side' is null
   or e->>'asset' !~ '^polymarket:137:(clob|combo):[1-9][0-9]{0,77}$'
   or e->>'inventoryAsset' is distinct from 'erc1155:137:'||(e->>'contract')||':'||split_part(e->>'asset',':',4)
   or e->>'id' is distinct from '137:'||p_hash||':'||(e->>'logIndex')||':'||coalesce(e->>'orderHash','redemption')||':'||(e->>'inventoryAsset')
   or e->>'blockHash' is distinct from p_events->0->>'blockHash' or e->>'blockNumber' is distinct from p_events->0->>'blockNumber'
   or e->>'transactionIndex' is distinct from p_events->0->>'transactionIndex'
   or not public.gambo_balanced_postings(e->'postings') then raise exception 'Exact balanced canonical event required';end if;
  qty:=(e->>'units')::numeric;cash:=(e->>'cashUnits')::numeric;sign:=case when e->>'side'='BUY' then 1 else -1 end;
  if greatest(qty,cash,(e->>'feeUnits')::numeric)>115792089237316195423570985008687907853269984665640564039457584007913129639935
   or e->'postings' is distinct from jsonb_build_array(
    jsonb_build_object('account','user_position_units','asset',e->>'asset','delta',(sign*qty)::text),
    jsonb_build_object('account','venue_positions','asset',e->>'asset','delta',(-sign*qty)::text),
    jsonb_build_object('account','user_pusd_available','asset',collateral,'delta',(-sign*cash)::text),
    jsonb_build_object('account','venue_positions','asset',collateral,'delta',(sign*cash)::text)) then raise exception 'Canonical per-asset economics differ';end if;
  select payload into prior from public.gambo_history_events where owner_id=p_owner and wallet_id=p_wallet and event_id=e->>'id';
  if found and prior is distinct from e then raise exception 'Immutable canonical event changed';end if;
  original:=public.gambo_history_original_for(p_owner,p_wallet,e);linked:=linked and original is not null;
  insert into public.gambo_history_events(owner_id,wallet_id,event_id,transaction_hash,block_number,block_hash,asset,side,quantity_units,cash_units,payload,original_event_key,postings)
   values(p_owner,p_wallet,e->>'id',p_hash,(e->>'blockNumber')::numeric,e->>'blockHash',e->>'asset',e->>'side',qty,cash,e,original,e->'postings') on conflict do nothing;
 end loop;
 insert into public.gambo_history_receipt_batches values(p_owner,p_wallet,p_hash,p_events) on conflict do nothing;
 update public.gambo_history_receipts set status=case when linked then 'linked_original' else 'canonical' end,block_number=(p_events->0->>'blockNumber')::numeric,
  block_hash=p_events->0->>'blockHash',event_id=p_events->0->>'id',reason=null,checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;
 return 'canonical';
end $$;
-- Keep the public compatibility API, with the same atomic importer semantics.
create or replace function public.gambo_apply_history_receipt(p_owner uuid,p_wallet uuid,p_hash text,p_lease uuid,p_event jsonb,p_reason text default null) returns text
 language sql security definer set search_path='' as $$
 select public.gambo_apply_history_receipt_events(p_owner,p_wallet,p_hash,p_lease,case when p_event is null then null else jsonb_build_array(p_event) end,p_reason)
$$;

-- Current epoch only. Invalidated epoch transfers/ranges remain immutable in31.
-- Chain TX discovery is independent of provider pagination caps. Original
-- journals also enroll, including Basket children in the signing journal.
create function public.gambo_enroll_canonical_history(p_owner uuid,p_wallet uuid) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if not exists(select 1 from public.gambo_wallets where id=p_wallet and owner_id=p_owner and chain_id=137) then raise exception 'Personal wallet not found';end if;
 insert into public.gambo_canonical_inventory(owner_id,wallet_id) values(p_owner,p_wallet) on conflict do nothing;
 insert into public.gambo_history_receipts(owner_id,wallet_id,transaction_hash)
 select p_owner,p_wallet,t.payload->>'transactionHash' from public.gambo_canonical_inventory_transfers t join public.gambo_canonical_inventory s using(owner_id,wallet_id)
 where t.owner_id=p_owner and t.wallet_id=p_wallet and t.epoch=(s.state->>'epoch')::integer
 union select p_owner,p_wallet,lower(j.evidence->>'transactionHash') from public.ledger_entries j where j.owner_id=p_owner and j.wallet_id=p_wallet and j.phase='CONFIRMED' and j.evidence->>'transactionHash' ~ '^0x[0-9a-fA-F]{64}$'
 on conflict do nothing;
 get diagnostics n=row_count;return n;
end $$;

-- Each proof records the fixed target and the status observed BEFORE the first
-- page of a cycle, not status fetched after an old exhausted feed. Old epochs
-- remain retained when cycles restart or targets/reorg epochs change.
create table public.gambo_history_cycles(owner_id uuid not null,wallet_id uuid not null,stream text not null,epoch bigint not null,
 target jsonb,status jsonb,started_at timestamptz not null,completed_at timestamptz,
 primary key(owner_id,wallet_id,stream,epoch),foreign key(owner_id,wallet_id,stream) references public.gambo_history_streams(owner_id,wallet_id,stream));
create table public.gambo_history_targets(owner_id uuid not null,wallet_id uuid not null,target jsonb,status jsonb,
 primary key(owner_id,wallet_id),foreign key(wallet_id,owner_id) references public.gambo_wallets(id,owner_id));
create function public.gambo_claim_complete_history_page(p_owner uuid,p_wallet uuid,p_target jsonb,p_status jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb;t public.gambo_history_targets;
begin
 if not exists(select 1 from public.gambo_wallets where id=p_wallet and owner_id=p_owner and chain_id=137) then raise exception 'Personal wallet not found';end if;
 insert into public.gambo_history_targets values(p_owner,p_wallet,p_target,p_status) on conflict do nothing;
 select * into t from public.gambo_history_targets where owner_id=p_owner and wallet_id=p_wallet for update;
 if t.target is null or (select count(*)=6 and bool_and(s.exhausted and not s.capped and not s.conflict) from public.gambo_history_streams s where s.owner_id=p_owner and s.wallet_id=p_wallet) then
  update public.gambo_history_targets set target=p_target,status=p_status where owner_id=p_owner and wallet_id=p_wallet returning * into t;
 end if;
 c:=public.gambo_claim_history_page(p_owner,p_wallet);if c is null then return null;end if;
 insert into public.gambo_history_cycles(owner_id,wallet_id,stream,epoch,target,status,started_at)
 values(p_owner,p_wallet,c->>'stream',(c->>'epoch')::bigint,t.target,t.status,clock_timestamp()) on conflict do nothing;
 return c;
end $$;
create table public.gambo_history_cycle_pages(owner_id uuid not null,wallet_id uuid not null,stream text not null,epoch bigint not null,page bigint not null,
 cursor text,next_cursor text,exhausted boolean not null,capped boolean not null,rows jsonb not null,recorded_at timestamptz not null default now(),
 primary key(owner_id,wallet_id,stream,epoch,page),foreign key(owner_id,wallet_id,stream) references public.gambo_history_streams(owner_id,wallet_id,stream));
create trigger gambo_history_page_immutable before update or delete on public.gambo_history_cycle_pages for each row execute function public.gambo_freeze_execution_quote();
alter function public.gambo_apply_history_page(uuid,uuid,text,uuid,text,text,boolean,boolean,jsonb) rename to gambo_apply_history_page_before32;
create function public.gambo_apply_history_page(p_owner uuid,p_wallet uuid,p_stream text,p_lease uuid,p_cursor text,p_next text,p_exhausted boolean,p_capped boolean,p_rows jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare result boolean;
begin
 result:=public.gambo_apply_history_page_before32(p_owner,p_wallet,p_stream,p_lease,p_cursor,p_next,p_exhausted,p_capped,p_rows);
 insert into public.gambo_history_cycle_pages(owner_id,wallet_id,stream,epoch,page,cursor,next_cursor,exhausted,capped,rows)
 select p_owner,p_wallet,p_stream,s.epoch,s.pages,p_cursor,p_next,p_exhausted,p_capped,p_rows from public.gambo_history_streams s where s.owner_id=p_owner and s.wallet_id=p_wallet and s.stream=p_stream;
 if p_exhausted and not p_capped and result then update public.gambo_history_cycles c set completed_at=clock_timestamp() from public.gambo_history_streams s
  where s.owner_id=p_owner and s.wallet_id=p_wallet and s.stream=p_stream and c.owner_id=s.owner_id and c.wallet_id=s.wallet_id and c.stream=s.stream and c.epoch=s.epoch;end if;
 return result;
end $$;

-- A read-only union, not an additional accounting journal. Exact canonical
-- overlaps appear once. Unmatched originals retain their own provenance and
-- are NOT assigned fabricated chain ordering/opening basis.
create view public.gambo_unified_history with (security_invoker=true) as
 select e.owner_id,e.wallet_id,e.event_id,e.transaction_hash,e.payload,
  public.gambo_history_original_for(e.owner_id,e.wallet_id,e.payload) original_event_key,'canonical_receipt'::text provenance
 from public.gambo_history_events e join public.gambo_history_receipts r using(owner_id,wallet_id,transaction_hash)
 where r.status in ('canonical','linked_original')
 union all
 select j.owner_id,j.wallet_id,j.event_key,lower(j.evidence->>'transactionHash'),jsonb_build_object('postings',j.postings,'evidence',j.evidence,'side',j.purpose,'sourceItem',j.source_item,'sourceOperation',j.source_operation),j.event_key,'original_ledger_unordered'
 from public.ledger_entries j where j.phase='CONFIRMED' and j.purpose in ('BUY','SELL','REDEEM') and jsonb_array_length(j.postings)>0
 and not exists(select 1 from public.gambo_history_events e join public.gambo_history_receipts r using(owner_id,wallet_id,transaction_hash)
  where e.owner_id=j.owner_id and e.wallet_id=j.wallet_id and r.status in ('canonical','linked_original') and public.gambo_history_original_for(e.owner_id,e.wallet_id,e.payload)=j.event_key);

-- Plain funding/conversion/withdrawal/transfer receipts have no OrderFilled or
-- PositionRedeemed. Keep their canonical custody movements without inventing a
-- trade, order signature, opening basis or payout allocation.
alter table public.gambo_history_receipts drop constraint gambo_history_receipts_status_check;
alter table public.gambo_history_receipts add constraint gambo_history_receipts_status_check check(status in ('discovered','canonical','canonical_transfer','unattributed','reorg','linked_original'));
create function public.gambo_balanced_transfer_postings(p jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p)='array' and jsonb_array_length(p) between 2 and 8192 and octet_length(p::text)<=2097152
  and not exists(select 1 from jsonb_array_elements(p) x where x->>'delta' is null or x->>'delta' !~ '^-?(0|[1-9][0-9]{0,77})$' or x->>'asset' is null or length(x->>'asset') not between 1 and 200 or x->>'account' is null or x->>'account' not in ('user_asset_available','user_position_units','external_recipient'))
  and not exists(select 1 from jsonb_array_elements(p) x group by x->>'asset' having sum((x->>'delta')::numeric)<>0),false)
$$;
create table public.gambo_history_transfer_receipts(
 owner_id uuid not null,wallet_id uuid not null,epoch integer not null,transaction_hash text not null,
 block_number numeric(78,0) not null,block_hash text not null,transfer_ids jsonb not null,postings jsonb not null,
 primary key(owner_id,wallet_id,epoch,transaction_hash),foreign key(owner_id,wallet_id,transaction_hash) references public.gambo_history_receipts(owner_id,wallet_id,transaction_hash),
 check(public.gambo_balanced_transfer_postings(postings))
);
create trigger gambo_history_transfer_immutable before update or delete on public.gambo_history_transfer_receipts for each row execute function public.gambo_freeze_execution_quote();
alter table public.gambo_history_transfer_receipts enable row level security;
revoke all on public.gambo_history_transfer_receipts from public,anon,authenticated,service_role;
grant select on public.gambo_history_transfer_receipts to service_role;
create function public.gambo_confirm_history_transfer(p_owner uuid,p_wallet uuid,p_hash text,p_lease uuid,p_block text,p_block_hash text,p_ids jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.gambo_history_receipts;s public.gambo_canonical_inventory;v jsonb;ids jsonb;postings jsonb:='[]';prior public.gambo_history_transfer_receipts;delta numeric;account text;
begin
 select * into r from public.gambo_history_receipts where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash for update;
 if not found or r.lease is distinct from p_lease or r.lease_until<clock_timestamp() then raise exception 'Original history transfer lease required';end if;
 select * into s from public.gambo_canonical_inventory where owner_id=p_owner and wallet_id=p_wallet;
 if s.state is null or p_block !~ '^(0|[1-9][0-9]*)$' or p_block_hash !~ '^0x[0-9a-f]{64}$' or jsonb_typeof(p_ids)<>'array' or jsonb_array_length(p_ids)<1 or jsonb_array_length(p_ids)>4096 then raise exception 'Canonical transfer identity required';end if;
 select jsonb_agg(x.payload->>'id' order by x.payload->>'id') into ids from public.gambo_canonical_inventory_transfers x
  where x.owner_id=p_owner and x.wallet_id=p_wallet and x.epoch=(s.state->>'epoch')::integer and x.payload->>'transactionHash'=p_hash;
 if ids is null or ids is distinct from (select jsonb_agg(z.value order by z.value) from jsonb_array_elements_text(p_ids) z(value)) then raise exception 'Complete current-epoch receipt transfers required';end if;
 for v in select x.payload from public.gambo_canonical_inventory_transfers x where x.owner_id=p_owner and x.wallet_id=p_wallet and x.epoch=(s.state->>'epoch')::integer and x.payload->>'transactionHash'=p_hash order by x.event_id loop
  if v->>'blockHash' is distinct from p_block_hash or v->>'blockNumber' is distinct from p_block then raise exception 'Canonical transfer block changed';end if;
  delta:=(v->>'delta')::numeric;account:=case when v->>'tokenId' is null then 'user_asset_available' else 'user_position_units' end;
  postings:=postings||jsonb_build_array(public.gambo_posting(account,v->>'asset',delta),public.gambo_posting('external_recipient',v->>'asset',-delta));
 end loop;
 select * into prior from public.gambo_history_transfer_receipts where owner_id=p_owner and wallet_id=p_wallet and epoch=(s.state->>'epoch')::integer and transaction_hash=p_hash;
 if found and (prior.block_hash<>p_block_hash or prior.transfer_ids is distinct from ids or prior.postings is distinct from postings) then raise exception 'Original transfer observation changed';end if;
 insert into public.gambo_history_transfer_receipts values(p_owner,p_wallet,(s.state->>'epoch')::integer,p_hash,p_block::numeric,p_block_hash,ids,postings) on conflict do nothing;
 update public.gambo_history_receipts set status='canonical_transfer',reason='canonical_custody_movements_not_trade_basis',block_number=p_block::numeric,block_hash=p_block_hash,checked_at=clock_timestamp(),lease=null,lease_until=null where owner_id=p_owner and wallet_id=p_wallet and transaction_hash=p_hash;
 return true;
end $$;
revoke all on function public.gambo_confirm_history_transfer(uuid,uuid,text,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.gambo_confirm_history_transfer(uuid,uuid,text,uuid,text,text,jsonb) to service_role;

alter table public.gambo_history_receipt_batches enable row level security;
alter table public.gambo_history_cycles enable row level security;
alter table public.gambo_history_cycle_pages enable row level security;
revoke all on public.gambo_history_cycle_pages from public,anon,authenticated,service_role;
grant select on public.gambo_history_cycle_pages to service_role;
alter table public.gambo_history_targets enable row level security;
revoke all on public.gambo_history_targets from public,anon,authenticated,service_role;
grant select on public.gambo_history_targets to service_role;
revoke all on public.gambo_history_receipt_batches,public.gambo_history_cycles,public.gambo_unified_history from public,anon,authenticated,service_role;
grant select on public.gambo_history_receipt_batches,public.gambo_history_cycles,public.gambo_unified_history to service_role;
revoke all on function public.gambo_history_original_for(uuid,uuid,jsonb),public.gambo_apply_history_receipt_events(uuid,uuid,text,uuid,jsonb,text),public.gambo_enroll_canonical_history(uuid,uuid),public.gambo_claim_complete_history_page(uuid,uuid,jsonb,jsonb),public.gambo_apply_history_page(uuid,uuid,text,uuid,text,text,boolean,boolean,jsonb),public.gambo_apply_history_receipt(uuid,uuid,text,uuid,jsonb,text) from public,anon,authenticated;
revoke all on function public.gambo_apply_history_page_before32(uuid,uuid,text,uuid,text,text,boolean,boolean,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.gambo_history_original_for(uuid,uuid,jsonb),public.gambo_apply_history_receipt_events(uuid,uuid,text,uuid,jsonb,text),public.gambo_enroll_canonical_history(uuid,uuid),public.gambo_claim_complete_history_page(uuid,uuid,jsonb,jsonb),public.gambo_apply_history_page(uuid,uuid,text,uuid,text,text,boolean,boolean,jsonb),public.gambo_apply_history_receipt(uuid,uuid,text,uuid,jsonb,text) to service_role;

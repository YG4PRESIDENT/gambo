-- Atomic operation accounting, reservations and tracked-position lots. Never a
-- substitute for a fresh chain balance or complete external-wallet provenance.
create table public.ledger_entries(
 event_key text primary key,owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),
 source_kind text not null check(source_kind in ('BUY','SELL','WALLET')),source_operation uuid not null,source_item text not null,
 phase text not null,purpose text not null,postings jsonb not null,evidence jsonb not null default '{}',created_at timestamptz not null default now(),
 check(octet_length(postings::text)<65536),check(octet_length(evidence::text)<65536)
);
create function public.gambo_balanced_postings(p jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p)='array' and jsonb_array_length(p) between 0 and 256
 and not exists(select 1 from jsonb_array_elements(p) v where v->>'delta' is null or v->>'delta' !~ '^-?(0|[1-9][0-9]*)$' or length(v->>'delta')>79 or v->>'asset' is null or length(v->>'asset') not between 1 and 200 or v->>'account' is null or v->>'account' not in
 ('user_pusd_available','user_asset_available','user_pusd_reserved','user_asset_reserved','user_position_units','user_position_reserved','user_position_cost_basis','realized_proceeds','unattributed_proceeds','unattributed_basis','builder_fee_telemetry','fee_telemetry_contra','platform_fee_telemetry','venue_positions','external_recipient','vault','burn','treasury','fuel_credits','fuel_issuer'))
 and not exists(select 1 from jsonb_array_elements(p) v group by v->>'asset' having sum((v->>'delta')::numeric)<>0),false)
$$;
alter table public.ledger_entries add constraint ledger_entries_balanced check(public.gambo_balanced_postings(postings));
create trigger ledger_entries_immutable before update or delete on public.ledger_entries for each row execute function public.gambo_freeze_execution_quote();
create table public.gambo_accounting_sources(source_kind text not null,id uuid not null,owner_id uuid not null,wallet_id uuid not null,state text not null,payload jsonb not null,result jsonb,receipt_key text,transaction_hash text,primary key(source_kind,id));
create trigger gambo_accounting_source_immutable before update or delete on public.gambo_accounting_sources for each row execute function public.gambo_freeze_execution_quote();
create table public.gambo_operation_reservations(source_kind text not null,operation_id uuid not null,owner_id uuid not null,wallet_id uuid not null,asset text not null,available_account text not null,reserved_account text not null,units numeric(78,0) not null check(units>0),consumed numeric(78,0) not null default 0 check(consumed>=0),released boolean not null default false,primary key(source_kind,operation_id),check(consumed<=units));
create table public.gambo_position_lots(
 id text primary key,sequence bigint generated always as identity,owner_id uuid not null,wallet_id uuid not null,asset text not null,buy_operation uuid not null references public.gambo_signing_challenges(id),
 quantity_units numeric(78,0) not null check(quantity_units>0),cost_basis_units numeric(78,0) not null check(cost_basis_units>=0),remaining_units numeric(78,0) not null check(remaining_units>=0),remaining_basis_units numeric(78,0) not null check(remaining_basis_units>=0),
 check(remaining_units<=quantity_units),check(remaining_basis_units<=cost_basis_units),foreign key(wallet_id,owner_id) references public.gambo_wallets(id,owner_id)
);
create index gambo_position_lot_scope on public.gambo_position_lots(owner_id,wallet_id,asset,sequence);
create table public.gambo_lot_disposals(event_key text not null,lot_id text not null references public.gambo_position_lots(id),source_operation uuid not null,kind text not null check(kind in ('SELL','REDEEM','COLLATERAL_RETURN')),quantity_units numeric(78,0) not null check(quantity_units>0),cost_basis_units numeric(78,0) not null check(cost_basis_units>=0),net_units numeric(78,0),primary key(event_key,lot_id));
create trigger gambo_lot_disposal_immutable before update or delete on public.gambo_lot_disposals for each row execute function public.gambo_freeze_execution_quote();
create table public.gambo_wallet_receipt_accounting(operation_id uuid primary key references public.gambo_wallet_actions(id),owner_id uuid not null,wallet_id uuid not null,transaction_hash text not null,evidence jsonb not null,created_at timestamptz not null default now());
create trigger gambo_wallet_receipt_accounting_immutable before update or delete on public.gambo_wallet_receipt_accounting for each row execute function public.gambo_freeze_execution_quote();

alter table public.squad_members add column position_status text not null default 'DRAFT' check(position_status in ('DRAFT','ACTIVE','PARTIALLY_EXITED','EXITED','SETTLED'));
alter table public.squad_receipts add column position_status text not null default 'ACTIVE' check(position_status in ('ACTIVE','PARTIALLY_EXITED','EXITED','SETTLED'));
alter table public.squad_receipts add column realized_exit_units numeric(78,0) not null default 0;
create table public.squad_marks(receipt_id uuid primary key references public.squad_receipts(id),remaining_units numeric(78,0) not null,cost_basis_units numeric(78,0) not null,mark_units numeric(78,0) not null,bid_ppm integer not null check(bid_ppm between 0 and 1000000),ask_ppm integer not null check(ask_ppm between 0 and 1000000),book_hash text not null,observed_at timestamptz not null,check(bid_ppm<=ask_ppm));
-- 'marked' is an invalidation/valuation event, not a financial receipt.
alter table public.squad_events drop constraint squad_events_kind_check;
alter table public.squad_events add constraint squad_events_kind_check check(kind in ('joined','edited','locked','buy','sell','redeem','marked'));

create function public.gambo_post_accounting(p_key text,p_owner uuid,p_wallet uuid,p_kind text,p_op uuid,p_item text,p_phase text,p_purpose text,p_postings jsonb,p_evidence jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare old public.ledger_entries;
begin
 if not public.gambo_balanced_postings(p_postings) or not exists(select 1 from public.gambo_wallets where id=p_wallet and owner_id=p_owner) then raise exception 'Owned balanced accounting required'; end if;
 select * into old from public.ledger_entries where event_key=p_key;
 if found then
  if old.owner_id<>p_owner or old.wallet_id<>p_wallet or old.source_operation<>p_op or old.postings is distinct from p_postings or old.evidence is distinct from p_evidence then raise exception 'Original immutable accounting event changed'; end if;return false;
 end if;
 insert into public.ledger_entries(event_key,owner_id,wallet_id,source_kind,source_operation,source_item,phase,purpose,postings,evidence) values(p_key,p_owner,p_wallet,p_kind,p_op,p_item,p_phase,p_purpose,p_postings,p_evidence);return true;
end $$;
create function public.gambo_posting(p_account text,p_asset text,p_delta numeric) returns jsonb language sql immutable set search_path='' as $$select jsonb_build_object('account',p_account,'asset',p_asset,'delta',p_delta::text)$$;

-- Personal tracked-lot attribution. Full external history is not inferred. If a
-- sale exceeds tracked units its residual proceeds/basis remain UNATTRIBUTED.
create function public.gambo_dispose_lots(p_owner uuid,p_wallet uuid,p_asset text,p_units numeric,p_net numeric,p_event text,p_op uuid,p_kind text) returns jsonb language plpgsql security definer set search_path='' as $$
declare lot public.gambo_position_lots; needed numeric:=p_units; take numeric; basis numeric; net numeric; known numeric; known_net numeric; allocated_net numeric:=0; total_basis numeric:=0;
begin
 if p_units<=0 or (p_net is not null and p_net<0) then raise exception 'Positive exact disposition required'; end if;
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

-- One member's canonical disposition changes ONLY that member's receipt/scope.
create function public.gambo_sync_squad_position(p_buy uuid,p_exit uuid default null,p_kind text default 'SELL') returns boolean language plpgsql security definer set search_path='' as $$
declare c public.squad_claims;r public.squad_receipts;m public.squad_members;remaining numeric;initial numeric;returned numeric;operation_returned numeric;unknown boolean;next text;state text;card jsonb;
begin
 select * into c from public.squad_claims where operation_id=p_buy;if not found then return false;end if;
 perform 1 from public.squad_rooms where id=c.room_id for update;
 select * into r from public.squad_receipts where id=p_buy and owner_id=c.owner_id for update;if not found then return false;end if;
 select coalesce(sum(remaining_units),0),coalesce(sum(quantity_units),0) into remaining,initial from public.gambo_position_lots where buy_operation=p_buy and owner_id=c.owner_id;
 if initial=0 then return false;end if;
 select coalesce(sum(d.net_units),0),coalesce(bool_or(d.net_units is null),false) into returned,unknown from public.gambo_lot_disposals d join public.gambo_position_lots l on l.id=d.lot_id where l.buy_operation=p_buy and l.owner_id=c.owner_id;
 select s.state into state from public.gambo_signing_challenges s where s.id=p_buy and s.owner_id=c.owner_id;
 next:=case when remaining=0 and state='filled' then case when p_kind='REDEEM' then 'SETTLED' else 'EXITED' end when remaining<initial then 'PARTIALLY_EXITED' else 'ACTIVE' end;
 if next='ACTIVE' then update public.squad_members set position_status='ACTIVE' where room_id=c.room_id and owner_id=c.owner_id;end if;
 if r.position_status=next and r.realized_exit_units=returned then return false;end if;
 update public.squad_receipts set position_status=next,realized_exit_units=returned,updated_at=clock_timestamp() where id=p_buy and owner_id=c.owner_id;
 update public.squad_members set position_status=case when exists(select 1 from public.squad_receipts where room_id=c.room_id and owner_id=c.owner_id and position_status='ACTIVE') then 'ACTIVE' when exists(select 1 from public.squad_receipts where room_id=c.room_id and owner_id=c.owner_id and position_status='PARTIALLY_EXITED') then 'PARTIALLY_EXITED' else next end where room_id=c.room_id and owner_id=c.owner_id;
 if p_exit is not null then
  select * into m from public.squad_members where room_id=c.room_id and owner_id=c.owner_id;
  select coalesce(sum(d.net_units),0) into operation_returned from public.gambo_lot_disposals d join public.gambo_position_lots l on l.id=d.lot_id where l.buy_operation=p_buy and l.owner_id=c.owner_id and d.source_operation=p_exit;
  card:=r.body||jsonb_build_object('receiptId',p_exit,'parentReceiptId',p_buy,'stakeUnits','0','payoutUnits',operation_returned::text,'positionStatus',next,'proceedsAttributed',not unknown,'memberId',m.public_id,'displayName',m.display_name);
  update public.squad_events e set body=card where e.room_id=c.room_id and e.body->>'receiptId'=p_exit::text and e.body->>'parentReceiptId'=p_buy::text and e.kind in ('sell','redeem');
  if not found then insert into public.squad_events(room_id,kind,revision,body) values(c.room_id,case when p_kind='REDEEM' then 'redeem' else 'sell' end,c.revision,card);end if;
 end if;
 delete from public.squad_marks where receipt_id=p_buy;
 update public.squad_rooms set version=version+1 where id=c.room_id;return true;
end $$;
-- Keep the original immutable purchase binding/receipt validation, then expose tracked status.
alter function public.gambo_publish_squad_receipt(uuid) rename to gambo_publish_squad_receipt_v18;
create function public.gambo_publish_squad_receipt(p_operation uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare changed boolean;
begin
 changed:=public.gambo_publish_squad_receipt_v18(p_operation);
 perform public.gambo_sync_squad_position(p_operation);return changed;
end $$;

create function public.gambo_account_operation() returns trigger language plpgsql security definer set search_path='' as $$
declare kind text;prefix text;cash text:='erc20:137:0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb';asset text;purpose text;cap numeric:=0;available text;reserved text;reservation public.gambo_operation_reservations;f jsonb;key text;quantity numeric;principal numeric;fee numeric;builder numeric;total numeric;net numeric;allocation jsonb;postings jsonb;terms jsonb;proof jsonb;balance jsonb;buy uuid;receipt text;
begin
 if tg_table_name='gambo_accounting_sources' then kind:=new.source_kind;else kind:=case tg_table_name when 'gambo_signing_challenges' then 'BUY' when 'gambo_sell_operations' then 'SELL' else 'WALLET' end;end if;prefix:=kind||':'||new.id::text;
 -- Serialize canonical lot materialization/disposal for one personal wallet,
 -- including backfill, without acquiring a reverse wallet/room row lock.
 if new.state in ('filled','partially_filled','confirmed') then perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text||':'||new.wallet_id::text,22));end if;
 if kind='BUY' then asset:=cash;available:='user_pusd_available';reserved:='user_pusd_reserved';cap:=coalesce((new.payload->'challenge'->'review'->>'totalDebitUnits')::numeric,0);purpose:='BUY';
 elsif kind='SELL' then
  asset:='polymarket:137:'||coalesce(new.payload->'challenge'->'quote'->'asset'->>'kind','clob')||':'||coalesce(new.payload->'challenge'->'quote'->'asset'->>'tokenId',new.payload->'challenge'->'quote'->'asset'->>'positionId');
  cap:=coalesce((new.payload->'challenge'->'quote'->>'sizeUnits')::numeric,0);available:='user_position_units';reserved:='user_position_reserved';purpose:='SELL';
 else
  terms:=new.payload->'review'->'terms';asset:='erc20:137:'||lower(terms->>'asset');cap:=coalesce((terms->>'amountUnits')::numeric,0);
  available:=case when asset=cash then 'user_pusd_available' else 'user_asset_available' end;reserved:=case when asset=cash then 'user_pusd_reserved' else 'user_asset_reserved' end;
  purpose:=case terms->>'kind' when 'fuel_purchase' then 'FUEL_PURCHASE' when 'unwrap_collateral_to_usdce' then 'UNWRAP_WITHDRAW' when 'redeem_positions' then 'REDEEM' else 'OWNER_TRANSFER' end;
 end if;
 if tg_op='INSERT' or new.state is distinct from old.state then
  perform public.gambo_post_accounting(prefix||':state:'||new.state,new.owner_id,new.wallet_id,kind,new.id,new.state,case when new.state in ('filled','confirmed') then 'CONFIRMED' when new.state in ('failed','canceled','revoked') then 'TERMINAL_FAILED' when new.state in ('submitting','submitted','unknown','partially_filled') then 'SUBMITTED' else 'REVIEW' end,purpose,'[]',jsonb_build_object('operationState',new.state,'moneyEffect','none','submissionAcknowledgementIsNotAFill',true));
 end if;
 if new.state in ('submitting','submitted','unknown','partially_filled') and cap>0 and asset is not null then
  insert into public.gambo_operation_reservations(source_kind,operation_id,owner_id,wallet_id,asset,available_account,reserved_account,units) values(kind,new.id,new.owner_id,new.wallet_id,asset,available,reserved,cap) on conflict do nothing;
  if found then perform public.gambo_post_accounting(prefix||':reserve',new.owner_id,new.wallet_id,kind,new.id,'reserve','RESERVED',purpose,jsonb_build_array(public.gambo_posting(available,asset,-cap),public.gambo_posting(reserved,asset,cap)),jsonb_build_object('scope','offchain-original-operation-reservation','notSpendableBalance',true));end if;
 end if;
 select * into reservation from public.gambo_operation_reservations where source_kind=kind and operation_id=new.id for update;
 if kind in ('BUY','SELL') and new.state in ('partially_filled','filled') then
  for f in select value from jsonb_array_elements(coalesce(new.result->'fills','[]')) loop
   key:=prefix||':fill:'||(f->>'id');if exists(select 1 from public.ledger_entries where event_key=key) then continue;end if;
   quantity:=(f->>'quantityUnits')::numeric;fee:=(f->>'platformFeeUnits')::numeric;builder:=(f->>'builderFeeUnits')::numeric;
   if quantity<=0 or fee<0 or builder<0 then raise exception 'Positive canonical exact fill required';end if;
   if kind='BUY' then
    principal:=(f->>'principalUnits')::numeric;total:=principal+fee+builder;
    asset:='polymarket:137:'||case when new.payload->'challenge'->'review'->>'mode'='combo' then 'combo' else 'clob' end||':'||(f->>'positionId');
    if reservation.operation_id is not null then update public.gambo_operation_reservations set consumed=consumed+total where source_kind=kind and operation_id=new.id;end if;
    postings:=jsonb_build_array(public.gambo_posting(case when reservation.operation_id is null then 'user_pusd_available' else 'user_pusd_reserved' end,cash,-total),public.gambo_posting('user_position_cost_basis',cash,total),public.gambo_posting('user_position_units',asset,quantity),public.gambo_posting('venue_positions',asset,-quantity));
    insert into public.gambo_position_lots(id,owner_id,wallet_id,asset,buy_operation,quantity_units,cost_basis_units,remaining_units,remaining_basis_units) values(key,new.owner_id,new.wallet_id,asset,new.id,quantity,total,quantity,total);
    allocation:=jsonb_build_object('quantityUnits',quantity::text,'costBasisUnits',total::text,'basisScope','gambo-confirmed-lots');
   else
    total:=(f->>'grossReceiveUnits')::numeric;net:=(f->>'netReceiveUnits')::numeric;
    if total<>net+fee+builder or net<0 then raise exception 'Canonical SELL proceeds/fees do not reconcile';end if;
    allocation:=public.gambo_dispose_lots(new.owner_id,new.wallet_id,asset,quantity,net,key,new.id,'SELL');
    if reservation.operation_id is not null then update public.gambo_operation_reservations set consumed=consumed+quantity where source_kind=kind and operation_id=new.id;end if;
    postings:=jsonb_build_array(public.gambo_posting(case when reservation.operation_id is null then 'user_position_units' else 'user_position_reserved' end,asset,-quantity),public.gambo_posting('venue_positions',asset,quantity),public.gambo_posting('user_pusd_available',cash,net),public.gambo_posting('realized_proceeds',cash,-(allocation->>'knownNetUnits')::numeric),public.gambo_posting('unattributed_proceeds',cash,-(allocation->>'unattributedNetUnits')::numeric),public.gambo_posting('user_position_cost_basis',cash,-(allocation->>'knownBasisUnits')::numeric),public.gambo_posting('realized_proceeds',cash,(allocation->>'knownBasisUnits')::numeric));
   end if;
   postings:=postings||jsonb_build_array(public.gambo_posting('builder_fee_telemetry',cash,builder),public.gambo_posting('fee_telemetry_contra',cash,-builder),public.gambo_posting('platform_fee_telemetry',cash,fee),public.gambo_posting('fee_telemetry_contra',cash,-fee));
   perform public.gambo_post_accounting(key,new.owner_id,new.wallet_id,kind,new.id,f->>'id','CONFIRMED',purpose,postings,allocation||jsonb_build_object('transactionHash',f->>'transactionHash','verifiedFill',true,'notSpendableBalance',true));
  end loop;
 elsif kind='WALLET' and new.state='confirmed' then
  key:=prefix||':receipt:'||new.receipt_key;
  if not exists(select 1 from public.ledger_entries where event_key=key) then
   select evidence into proof from public.gambo_wallet_receipt_accounting where operation_id=new.id and owner_id=new.owner_id and wallet_id=new.wallet_id and transaction_hash=new.transaction_hash;
   if purpose='REDEEM' then
    -- Historical multi-position payouts without per-position receipt evidence are
    -- explicit unattributed income, NEVER invented per-leg/room proceeds.
    postings:='[]';net:=coalesce((proof->>'receivedUnits')::numeric,0);
    postings:=postings||jsonb_build_array(public.gambo_posting('user_pusd_available',cash,net),public.gambo_posting('unattributed_proceeds',cash,-net));
    for balance in select value from jsonb_array_elements(terms->'balances') loop
     asset:='polymarket:137:'||(balance->>'positionKey');quantity:=(balance->>'units')::numeric;
     allocation:=public.gambo_dispose_lots(new.owner_id,new.wallet_id,asset,quantity,case when jsonb_array_length(terms->'balances')=1 and proof is not null then net else null end,key,new.id,'REDEEM');
     postings:=postings||jsonb_build_array(public.gambo_posting('user_position_units',asset,-quantity),public.gambo_posting('burn',asset,quantity),public.gambo_posting('user_position_cost_basis',cash,-(allocation->>'knownBasisUnits')::numeric),public.gambo_posting(case when allocation->>'knownNetUnits' is null then 'unattributed_basis' else 'realized_proceeds' end,cash,(allocation->>'knownBasisUnits')::numeric));
     if allocation->>'knownNetUnits' is not null then postings:=postings||jsonb_build_array(public.gambo_posting('unattributed_proceeds',cash,(allocation->>'knownNetUnits')::numeric),public.gambo_posting('realized_proceeds',cash,-(allocation->>'knownNetUnits')::numeric));end if;
    end loop;
   else
    if reservation.operation_id is not null then update public.gambo_operation_reservations set consumed=consumed+cap where source_kind=kind and operation_id=new.id;end if;
    postings:=jsonb_build_array(public.gambo_posting(case when reservation.operation_id is null then available else reserved end,asset,-cap),public.gambo_posting(case when purpose='FUEL_PURCHASE' then 'treasury' when purpose='UNWRAP_WITHDRAW' then 'burn' else 'external_recipient' end,asset,cap));
    if purpose='UNWRAP_WITHDRAW' then postings:=postings||jsonb_build_array(public.gambo_posting('external_recipient','erc20:137:0x2791bca1f2de4661ed88a30c99a7a9449aa84174',cap),public.gambo_posting('vault','erc20:137:0x2791bca1f2de4661ed88a30c99a7a9449aa84174',-cap));end if;
    if purpose='FUEL_PURCHASE' then postings:=postings||jsonb_build_array(public.gambo_posting('fuel_credits','gambo:fuel:credits',20),public.gambo_posting('fuel_issuer','gambo:fuel:credits',-20));end if;
   end if;
   perform public.gambo_post_accounting(key,new.owner_id,new.wallet_id,kind,new.id,new.receipt_key,'CONFIRMED',purpose,postings,jsonb_build_object('transactionHash',new.transaction_hash,'canonicalReceiptKey',new.receipt_key,'receiptAccountingEvidence',proof,'externalHistoryComplete',false,'notSpendableBalance',true));
  end if;
 end if;
 if new.state in ('filled','confirmed','failed','canceled','revoked') then
  select * into reservation from public.gambo_operation_reservations where source_kind=kind and operation_id=new.id for update;
  if found and not reservation.released then
   total:=reservation.units-reservation.consumed;
   perform public.gambo_post_accounting(prefix||':release',new.owner_id,new.wallet_id,kind,new.id,'release','RELEASED',purpose,jsonb_build_array(public.gambo_posting(reservation.reserved_account,reservation.asset,-total),public.gambo_posting(reservation.available_account,reservation.asset,total)),jsonb_build_object('unfilledReservationOnly',true));
   update public.gambo_operation_reservations set released=true where source_kind=kind and operation_id=new.id;
  end if;
 end if;
 if kind='BUY' and new.state in ('partially_filled','filled') then perform public.gambo_publish_squad_receipt(new.id);
 elsif kind in ('SELL','WALLET') then
  for buy in select distinct l.buy_operation from public.gambo_lot_disposals d join public.gambo_position_lots l on l.id=d.lot_id where d.source_operation=new.id and l.owner_id=new.owner_id and l.wallet_id=new.wallet_id loop perform public.gambo_sync_squad_position(buy,new.id,case when purpose='REDEEM' then 'REDEEM' else 'SELL' end);end loop;
 end if;
 return new;
end $$;
create trigger gambo_historical_accounting after insert on public.gambo_accounting_sources for each row execute function public.gambo_account_operation();
create trigger gambo_buy_accounting after insert or update on public.gambo_signing_challenges for each row execute function public.gambo_account_operation();
create trigger gambo_sell_accounting after insert or update on public.gambo_sell_operations for each row execute function public.gambo_account_operation();
create trigger gambo_wallet_accounting after insert or update on public.gambo_wallet_actions for each row execute function public.gambo_account_operation();

-- Verified redemption payout evidence must be present before the same transaction
-- transitions CONFIRMED. Other actions have exact fixed amounts in original reviews.
create function public.gambo_finish_wallet_action_accounted(p_id uuid,p_owner uuid,p_state text,p_provider text,p_hash text,p_receipt text,p_evidence jsonb) returns void language plpgsql security definer set search_path='' as $$
declare op public.gambo_wallet_actions;old jsonb;
begin
 select * into op from public.gambo_wallet_actions where id=p_id and owner_id=p_owner for update;if not found then raise exception 'Original owned action required';end if;
 if p_state='confirmed' and op.payload->'review'->'terms'->>'kind'='redeem_positions' then
  if p_evidence is null or coalesce(p_evidence->>'receivedUnits','') !~ '^(0|[1-9][0-9]*)$' or p_evidence->>'transactionHash' is distinct from p_hash or p_evidence->>'receiptKey' is distinct from p_receipt then raise exception 'Canonical redemption accounting evidence required';end if;
  select evidence into old from public.gambo_wallet_receipt_accounting where operation_id=p_id;
  if found and old is distinct from p_evidence then raise exception 'Original receipt accounting changed';end if;
  insert into public.gambo_wallet_receipt_accounting(operation_id,owner_id,wallet_id,transaction_hash,evidence) values(p_id,p_owner,op.wallet_id,p_hash,p_evidence) on conflict do nothing;
 end if;
 perform public.gambo_finish_wallet_action(p_id,p_owner,p_state,p_provider,p_hash,p_receipt);
end $$;
revoke execute on function public.gambo_finish_wallet_action(uuid,uuid,text,text,text,text) from service_role;

create function public.gambo_store_squad_mark(p_receipt uuid,p_units text,p_basis text,p_bid integer,p_ask integer,p_observed timestamptz,p_hash text) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.squad_receipts;remaining numeric;basis numeric;value numeric;old public.squad_marks;
begin
 select * into r from public.squad_receipts where id=p_receipt;if not found then return false;end if;
 perform 1 from public.squad_rooms where id=r.room_id for update;
 select coalesce(sum(remaining_units),0),coalesce(sum(remaining_basis_units),0) into remaining,basis from public.gambo_position_lots where buy_operation=p_receipt and owner_id=r.owner_id;
 if remaining<=0 or remaining::text<>p_units or basis::text<>p_basis or p_bid<0 or p_ask>1000000 or p_bid>p_ask or p_observed<clock_timestamp()-interval '15 seconds' or p_observed>clock_timestamp()+interval '5 seconds' or p_hash !~ '^[a-f0-9]{64}$' then return false;end if;
 value:=trunc(remaining*(p_bid::numeric+p_ask::numeric)/2000000);
 select * into old from public.squad_marks where receipt_id=p_receipt;
 if found and old.observed_at>=p_observed then return false;end if;
 insert into public.squad_marks values(p_receipt,remaining,basis,value,p_bid,p_ask,p_hash,p_observed) on conflict(receipt_id) do update set remaining_units=excluded.remaining_units,cost_basis_units=excluded.cost_basis_units,mark_units=excluded.mark_units,bid_ppm=excluded.bid_ppm,ask_ppm=excluded.ask_ppm,book_hash=excluded.book_hash,observed_at=excluded.observed_at;
 update public.squad_rooms set version=version+1 where id=r.room_id;
 return true;
end $$;
create function public.gambo_accounting_invariants() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('balanced',not exists(select 1 from public.ledger_entries where not public.gambo_balanced_postings(postings)),
 'reservationViolations',(select count(*) from public.gambo_operation_reservations where consumed<0 or consumed>units),
 'lotViolations',(select count(*) from public.gambo_position_lots where remaining_units<0 or remaining_units>quantity_units or remaining_basis_units<0 or remaining_basis_units>cost_basis_units),
 'entries',(select count(*) from public.ledger_entries),'scope','gambo-operations-not-complete-external-wallet-history','spendableBalanceAuthority',false)
$$;
-- Durable invalidation outbox: a confirmed exit's version change cannot be lost
-- just because the publishing Node crashes. Payload is only the room identifier.
create table public.squad_broadcast_outbox(room_id uuid primary key references public.squad_rooms(id),version bigint not null,delivered_version bigint not null default 0);
alter table public.squad_broadcast_outbox enable row level security;
revoke all on public.squad_broadcast_outbox from public,anon,authenticated,service_role;
grant select on public.squad_broadcast_outbox to service_role;
create function public.gambo_squad_invalidate() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.squad_broadcast_outbox(room_id,version) values(new.id,new.version) on conflict(room_id) do update set version=excluded.version;return new;
end $$;
create trigger gambo_squad_durable_invalidation after insert or update of version on public.squad_rooms for each row execute function public.gambo_squad_invalidate();
create function public.gambo_ack_squad_broadcast(p_room uuid,p_version bigint) returns boolean language plpgsql security definer set search_path='' as $$
begin update public.squad_broadcast_outbox set delivered_version=greatest(delivered_version,p_version) where room_id=p_room and version>=p_version;return found;end $$;
create function public.gambo_pending_squad_broadcasts() returns table(room_id uuid,version text) language sql stable security definer set search_path='' as $$ select room_id,version::text from public.squad_broadcast_outbox where version>delivered_version order by room_id limit 24 $$;
revoke all on function public.gambo_pending_squad_broadcasts() from public,anon,authenticated;
grant execute on function public.gambo_pending_squad_broadcasts() to service_role;
revoke all on function public.gambo_squad_invalidate(),public.gambo_ack_squad_broadcast(uuid,bigint) from public,anon,authenticated;
grant execute on function public.gambo_ack_squad_broadcast(uuid,bigint) to service_role;

create function public.gambo_accounting_backfill_candidates(p_limit integer) returns table(source_kind text,operation_id uuid,owner_id uuid,wallet_id uuid,state text) language plpgsql stable security definer set search_path='' as $$
begin
 if p_limit is null or p_limit not between 1 and 5 then raise exception 'Bounded accounting backfill required';end if;
 return query select x.kind,x.id,x.owner_id,x.wallet_id,x.state from (
 select 'BUY'::text kind,id,owner_id,wallet_id,created_at,state from public.gambo_signing_challenges
 union all select 'SELL',id,owner_id,wallet_id,created_at,state from public.gambo_sell_operations
 union all select 'WALLET',id,owner_id,wallet_id,created_at,state from public.gambo_wallet_actions
 ) x where not exists(select 1 from public.ledger_entries e where e.source_kind=x.kind and e.source_operation=x.id) order by case x.kind when 'BUY' then 0 when 'SELL' then 1 else 2 end,x.created_at,x.id limit p_limit;
end $$;
revoke all on function public.gambo_accounting_backfill_candidates(integer) from public,anon,authenticated;
grant execute on function public.gambo_accounting_backfill_candidates(integer) to service_role;

-- Backfill copies the ORIGINAL current journal into an immutable materialization
-- source. Never updates/resets a money operation, read lease, nonce or provider ID.
create function public.gambo_backfill_operation(p_kind text,p_id uuid,p_evidence jsonb default null) returns boolean language plpgsql security definer set search_path='' as $$
declare s jsonb;
begin
 if exists(select 1 from public.ledger_entries where source_kind=p_kind and source_operation=p_id) then return false;end if;
 if p_kind='BUY' then select to_jsonb(t) into s from public.gambo_signing_challenges t where id=p_id;
 elsif p_kind='SELL' then select to_jsonb(t) into s from public.gambo_sell_operations t where id=p_id;
 elsif p_kind='WALLET' then select to_jsonb(t) into s from public.gambo_wallet_actions t where id=p_id;else raise exception 'Original source kind required';end if;
 if s is null then return false;end if;
 if p_kind='WALLET' and s->>'state'='confirmed' and s->'payload'->'review'->'terms'->>'kind'='redeem_positions' then
  if p_evidence is null or coalesce(p_evidence->>'receivedUnits','') !~ '^(0|[1-9][0-9]*)$' or p_evidence->>'transactionHash' is distinct from s->>'transaction_hash' or p_evidence->>'receiptKey' is distinct from s->>'receipt_key' then raise exception 'Original canonical payout evidence required';end if;
  insert into public.gambo_wallet_receipt_accounting(operation_id,owner_id,wallet_id,transaction_hash,evidence) values(p_id,(s->>'owner_id')::uuid,(s->>'wallet_id')::uuid,s->>'transaction_hash',p_evidence) on conflict do nothing;
 end if;
 insert into public.gambo_accounting_sources values(p_kind,p_id,(s->>'owner_id')::uuid,(s->>'wallet_id')::uuid,s->>'state',s->'payload',s->'result',s->>'receipt_key',s->>'transaction_hash') on conflict do nothing;return found;
end $$;
alter table public.gambo_accounting_sources enable row level security;
revoke all on public.gambo_accounting_sources from public,anon,authenticated,service_role;
grant select on public.gambo_accounting_sources to service_role;
revoke all on function public.gambo_backfill_operation(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.gambo_backfill_operation(text,uuid,jsonb) to service_role;

-- All numeric money crosses PostgREST as TEXT, never IEEE-754 JSON numbers.
create function public.gambo_squad_mark_candidates(p_limit integer) returns table(receipt_id uuid,room_id uuid,asset text,remaining_units text,cost_basis_units text) language plpgsql stable security definer set search_path='' as $$
begin
 if p_limit is null or p_limit not between 1 and 24 then raise exception 'Bounded mark candidates required';end if;
 return query select r.id,r.room_id,min(l.asset),sum(l.remaining_units)::text,sum(l.remaining_basis_units)::text
 from public.squad_receipts r join public.gambo_position_lots l on l.buy_operation=r.id and l.owner_id=r.owner_id left join public.squad_marks m on m.receipt_id=r.id
 group by r.id,r.room_id,m.observed_at having sum(l.remaining_units)>0 and count(distinct l.asset)=1 order by coalesce(m.observed_at,'epoch'::timestamptz),r.id limit p_limit;
end $$;
create function public.gambo_squad_exposure(p_room uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(scope)),'[]'::jsonb) from (
 select r.id as receipt_id,r.owner_id,r.position_status,
 coalesce(l.remaining,0)::text as remaining_units,coalesce(l.basis,0)::text as cost_basis_units,
 case when coalesce(l.remaining,0)=0 then '0' when m.observed_at>=clock_timestamp()-interval '45 seconds' and m.remaining_units=l.remaining and m.cost_basis_units=l.basis then m.mark_units::text else null end as mark_units,
 case when coalesce(d.unknown,false) then null else coalesce(d.net,0)::text end as returned_units,
 case when coalesce(d.unknown,false) then null else (coalesce(d.net,0)-coalesce(d.basis,0))::text end as realized_pnl_units,
 case when coalesce(l.remaining,0)=0 then '0' when m.observed_at>=clock_timestamp()-interval '45 seconds' and m.remaining_units=l.remaining and m.cost_basis_units=l.basis then (m.mark_units-l.basis)::text else null end as unrealized_pnl_units,
 case when m.observed_at>=clock_timestamp()-interval '45 seconds' and m.remaining_units=l.remaining and m.cost_basis_units=l.basis then m.observed_at else null end as mark_observed_at,
 coalesce(l.initial,0)>0 as tracked_scope
 from public.squad_receipts r
 left join lateral(select sum(remaining_units) remaining,sum(remaining_basis_units) basis,sum(quantity_units) initial from public.gambo_position_lots where buy_operation=r.id and owner_id=r.owner_id) l on true
 left join lateral(select sum(x.net_units) net,sum(x.cost_basis_units) basis,bool_or(x.net_units is null) unknown from public.gambo_lot_disposals x join public.gambo_position_lots y on y.id=x.lot_id where y.buy_operation=r.id and y.owner_id=r.owner_id) d on true
 left join public.squad_marks m on m.receipt_id=r.id where r.room_id=p_room
 ) scope
$$;
revoke all on function public.gambo_squad_mark_candidates(integer),public.gambo_squad_exposure(uuid) from public,anon,authenticated;
grant execute on function public.gambo_squad_mark_candidates(integer),public.gambo_squad_exposure(uuid) to service_role;

-- All mutation helpers are private trigger/definer implementation. Clients cannot
-- manufacture receipts, lots, reserve releases, marks or accounting entries.
alter table public.ledger_entries enable row level security;
alter table public.gambo_operation_reservations enable row level security;
alter table public.gambo_position_lots enable row level security;
alter table public.gambo_lot_disposals enable row level security;
alter table public.gambo_wallet_receipt_accounting enable row level security;
alter table public.squad_marks enable row level security;
revoke all on public.ledger_entries,public.gambo_operation_reservations,public.gambo_position_lots,public.gambo_lot_disposals,public.gambo_wallet_receipt_accounting,public.squad_marks from public,anon,authenticated,service_role;
grant select on public.ledger_entries,public.gambo_operation_reservations,public.gambo_position_lots,public.gambo_lot_disposals,public.gambo_wallet_receipt_accounting,public.squad_marks to service_role;
revoke all on function public.gambo_balanced_postings(jsonb),public.gambo_post_accounting(text,uuid,uuid,text,uuid,text,text,text,jsonb,jsonb),public.gambo_posting(text,text,numeric),public.gambo_dispose_lots(uuid,uuid,text,numeric,numeric,text,uuid,text),public.gambo_sync_squad_position(uuid,uuid,text),public.gambo_publish_squad_receipt_v18(uuid),public.gambo_publish_squad_receipt(uuid),public.gambo_account_operation(),public.gambo_finish_wallet_action_accounted(uuid,uuid,text,text,text,text,jsonb),public.gambo_store_squad_mark(uuid,text,text,integer,integer,timestamptz,text),public.gambo_accounting_invariants() from public,anon,authenticated,service_role;
grant execute on function public.gambo_balanced_postings(jsonb),public.gambo_publish_squad_receipt(uuid),public.gambo_finish_wallet_action_accounted(uuid,uuid,text,text,text,text,jsonb),public.gambo_store_squad_mark(uuid,text,text,integer,integer,timestamptz,text),public.gambo_accounting_invariants() to service_role;

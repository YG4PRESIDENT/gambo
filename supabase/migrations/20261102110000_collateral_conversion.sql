-- 27: Purpose-specific owner-reviewed native Polygon USDC OR USDC.e -> pUSD.
-- Distinct sources; no inferred provider/deployment permission, FX, wager
-- authorization or external opening basis. Not applied/pushed yet.
alter table public.gambo_wallet_actions drop constraint gambo_wallet_actions_supported_kind;
alter table public.gambo_wallet_actions add constraint gambo_wallet_actions_supported_kind check
 ((payload->'review'->'terms'->>'kind' in ('transfer_collateral_to_owner','redeem_positions','unwrap_collateral_to_usdce','fuel_purchase','wrap_collateral_to_pusd')) is true);
create table public.gambo_conversion_refresh(
 operation_id uuid primary key references public.gambo_wallet_actions(id),owner_id uuid not null,
 receipt_key text not null,refreshed_at timestamptz
);
alter table public.gambo_conversion_refresh enable row level security;
revoke all on public.gambo_conversion_refresh from public,anon,authenticated,service_role;
grant select on public.gambo_conversion_refresh to service_role;

-- Preserve the prior redemption evidence protocol unchanged.
alter function public.gambo_finish_wallet_action_accounted(uuid,uuid,text,text,text,text,jsonb) rename to gambo_finish_wallet_action_accounted_before_conversion27;
revoke all on function public.gambo_finish_wallet_action_accounted_before_conversion27(uuid,uuid,text,text,text,text,jsonb) from public,anon,authenticated,service_role;
create function public.gambo_finish_wallet_action_accounted(p_id uuid,p_owner uuid,p_state text,p_provider text,p_hash text,p_receipt text,p_evidence jsonb) returns void language plpgsql security definer set search_path='' as $$
declare op public.gambo_wallet_actions;t jsonb;e jsonb;prior jsonb;
begin
 select * into op from public.gambo_wallet_actions where id=p_id and owner_id=p_owner for update;
 if not found then raise exception 'Original owned action required';end if;
 t:=op.payload->'review'->'terms';e:=p_evidence->'conversion';
 if t->>'kind'='wrap_collateral_to_pusd' and p_state='confirmed' then
  if p_evidence is null or e is null or p_hash is null or p_receipt is null
   or p_evidence->>'transactionHash' is distinct from p_hash or p_evidence->>'receiptKey' is distinct from p_receipt
   or coalesce(p_evidence->>'blockNumber','') !~ '^[1-9][0-9]*$' or coalesce(p_evidence->>'blockHash','') !~ '^0x[0-9a-fA-F]{64}$'
   or p_receipt is distinct from ('137:'||lower(p_hash)||':'||op.wallet_id::text)
   or e->>'sourceAsset' is distinct from t->>'asset' or e->>'outputAsset' is distinct from t->>'outputAsset'
   or e->>'sourceDebitUnits' is distinct from t->>'amountUnits' or e->>'deliveredUnits' is distinct from t->>'amountUnits'
   or e->>'clearedAllowance' is distinct from '0' or (e->>'consumedNonce') is distinct from (((op.payload->'review'->>'nonce')::numeric+1)::text)
   then raise exception 'Canonical exact conversion accounting evidence required';end if;
  select evidence into prior from public.gambo_wallet_receipt_accounting where operation_id=p_id;
  if found and prior is distinct from p_evidence then raise exception 'Original conversion receipt changed';end if;
  insert into public.gambo_wallet_receipt_accounting(operation_id,owner_id,wallet_id,transaction_hash,evidence)
   values(p_id,p_owner,op.wallet_id,p_hash,p_evidence) on conflict do nothing;
 end if;
 perform public.gambo_finish_wallet_action_accounted_before_conversion27(p_id,p_owner,p_state,p_provider,p_hash,p_receipt,p_evidence);
end $$;
revoke all on function public.gambo_finish_wallet_action_accounted(uuid,uuid,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.gambo_finish_wallet_action_accounted(uuid,uuid,text,text,text,text,jsonb) to service_role;

create function public.gambo_account_conversion27() returns trigger language plpgsql security definer set search_path='' as $$
declare t jsonb:=new.payload->'review'->'terms';a text;cash text:='erc20:137:0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb';n numeric;r public.gambo_operation_reservations;k text:='WALLET:'||new.id::text;proof jsonb;
begin
 if t->>'kind' is distinct from 'wrap_collateral_to_pusd' then return new;end if;
 n:=(t->>'amountUnits')::numeric;a:='erc20:137:'||lower(t->>'asset');
 if (t->>'asset' in ('0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174','0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359')) is not true or t->>'outputAsset' is distinct from '0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB'
  or t->>'onramp'<>'0x93070a847efEf7F70739046A929D47a521F5B8ee' or lower(t->>'recipient') is distinct from lower(new.payload->'review'->>'depositWallet')
  or n<=0 or n>=power(2::numeric,256) then raise exception 'Exact bounded personal source-specific collateral conversion required';end if;
 if tg_op='INSERT' or new.state is distinct from old.state then
  perform public.gambo_post_accounting(k||':state:'||new.state,new.owner_id,new.wallet_id,'WALLET',new.id,new.state,'STATE','COLLATERAL_CONVERSION','[]',jsonb_build_object('operationState',new.state,'notSpendableBalance',true));
 end if;
 if new.state in ('submitting','submitted','unknown') then
  insert into public.gambo_operation_reservations(source_kind,operation_id,owner_id,wallet_id,asset,available_account,reserved_account,units)
   values('WALLET',new.id,new.owner_id,new.wallet_id,a,'user_asset_available','user_asset_reserved',n) on conflict do nothing;
  if found then perform public.gambo_post_accounting(k||':reserve',new.owner_id,new.wallet_id,'WALLET',new.id,'reserve','RESERVED','COLLATERAL_CONVERSION',
   jsonb_build_array(public.gambo_posting('user_asset_available',a,-n),public.gambo_posting('user_asset_reserved',a,n)),jsonb_build_object('notSpendableBalance',true));end if;
 end if;
 select * into r from public.gambo_operation_reservations where source_kind='WALLET' and operation_id=new.id for update;
 if new.state='confirmed' and not exists(select 1 from public.ledger_entries where event_key=k||':receipt:'||new.receipt_key) then
  select evidence into proof from public.gambo_wallet_receipt_accounting where operation_id=new.id and owner_id=new.owner_id and transaction_hash=new.transaction_hash;
  if proof is null or proof->'conversion' is null or proof->>'receiptKey' is distinct from new.receipt_key
   or proof->'conversion'->>'sourceDebitUnits' is distinct from t->>'amountUnits'
   or proof->'conversion'->>'deliveredUnits' is distinct from t->>'amountUnits'
   then raise exception 'Canonical conversion receipt required before confirmation';end if;
  perform public.gambo_post_accounting(k||':receipt:'||new.receipt_key,new.owner_id,new.wallet_id,'WALLET',new.id,new.receipt_key,'CONFIRMED','COLLATERAL_CONVERSION',
   jsonb_build_array(public.gambo_posting(case when r.operation_id is null then 'user_asset_available' else 'user_asset_reserved' end,a,-n),public.gambo_posting('vault',a,n),
    public.gambo_posting('user_pusd_available',cash,n),public.gambo_posting('vault',cash,-n)),proof||jsonb_build_object('notSpendableBalance',true,'externalHistoryComplete',false));
  update public.gambo_operation_reservations set consumed=n,released=true where source_kind='WALLET' and operation_id=new.id;
  insert into public.gambo_conversion_refresh(operation_id,owner_id,receipt_key) values(new.id,new.owner_id,new.receipt_key) on conflict do nothing;
 elsif new.state in ('failed','revoked') and r.operation_id is not null and not r.released then
  perform public.gambo_post_accounting(k||':release',new.owner_id,new.wallet_id,'WALLET',new.id,'release','RELEASED','COLLATERAL_CONVERSION',
   jsonb_build_array(public.gambo_posting('user_asset_reserved',a,-(r.units-r.consumed)),public.gambo_posting('user_asset_available',a,r.units-r.consumed)),jsonb_build_object('notSpendableBalance',true));
  update public.gambo_operation_reservations set released=true where source_kind='WALLET' and operation_id=new.id;
 end if;
 return new;
end $$;
-- Exclude conversions from the old OWNER_TRANSFER fallback, including durable backfill.
drop trigger gambo_wallet_accounting on public.gambo_wallet_actions;
create trigger gambo_wallet_accounting after insert or update on public.gambo_wallet_actions for each row
 when (new.payload->'review'->'terms'->>'kind' is distinct from 'wrap_collateral_to_pusd') execute function public.gambo_account_operation();
create trigger gambo_wallet_conversion27 after insert or update on public.gambo_wallet_actions for each row
 when (new.payload->'review'->'terms'->>'kind'='wrap_collateral_to_pusd') execute function public.gambo_account_conversion27();
drop trigger gambo_historical_accounting on public.gambo_accounting_sources;
create trigger gambo_historical_accounting after insert on public.gambo_accounting_sources for each row
 when (new.payload->'review'->'terms'->>'kind' is distinct from 'wrap_collateral_to_pusd') execute function public.gambo_account_operation();
create trigger gambo_historical_conversion27 after insert on public.gambo_accounting_sources for each row
 when (new.payload->'review'->'terms'->>'kind'='wrap_collateral_to_pusd') execute function public.gambo_account_conversion27();
create function public.gambo_mark_conversion_refreshed(p_id uuid,p_owner uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 update public.gambo_conversion_refresh c set refreshed_at=clock_timestamp() where c.operation_id=p_id and c.owner_id=p_owner
  and exists(select 1 from public.gambo_wallet_actions w where w.id=p_id and w.owner_id=p_owner and w.state='confirmed' and w.receipt_key=c.receipt_key);
 if not found then raise exception 'Original confirmed conversion required';end if;
end $$;
revoke all on function public.gambo_account_conversion27(),public.gambo_mark_conversion_refreshed(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.gambo_mark_conversion_refreshed(uuid,uuid) to service_role;

-- Receipt-derived legacy ledger uses the same canonical conversion, never its
-- previous redemption/owner-transfer fallback. Preserve all other validation.
alter table public.gambo_financial_ledger drop constraint gambo_financial_ledger_purpose_check;
alter table public.gambo_financial_ledger add constraint gambo_financial_ledger_purpose_check check
 (purpose in ('BUY','SELL','REDEEM','UNWRAP_WITHDRAW','FUEL_PURCHASE','OWNER_TRANSFER','COLLATERAL_CONVERSION'));
alter function public.gambo_append_ledger(jsonb) rename to gambo_append_ledger_before_conversion27;
revoke all on function public.gambo_append_ledger_before_conversion27(jsonb) from public,anon,authenticated,service_role;
create function public.gambo_append_ledger(p_entry jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare op public.gambo_wallet_actions;t jsonb;old jsonb;n numeric;expected jsonb;source text;output text;
begin
 if p_entry->>'purpose' is distinct from 'COLLATERAL_CONVERSION' then return public.gambo_append_ledger_before_conversion27(p_entry);end if;
 select * into op from public.gambo_wallet_actions where id=(p_entry->>'sourceOperation')::uuid
  and owner_id=(p_entry->>'ownerId')::uuid and wallet_id=(p_entry->>'walletId')::uuid and state='confirmed';
 if not found or op.payload->'review'->'terms'->>'kind' is distinct from 'wrap_collateral_to_pusd'
  or p_entry->>'sourceItem' is distinct from op.receipt_key or p_entry->>'transactionHash' is distinct from lower(op.transaction_hash)
  or p_entry->>'chainId' is distinct from '137' or p_entry->>'verified' is distinct from 'true'
  or p_entry->>'evidenceScope' is distinct from 'canonical-confirmed-original-journal'
  or length(coalesce(p_entry->>'eventKey','')) not between 1 and 1024 or octet_length(p_entry::text)>65536
  or not exists(select 1 from public.gambo_wallet_receipt_accounting where operation_id=op.id and evidence->'conversion' is not null)
  then raise exception 'Original canonical conversion ledger source required';end if;
 t:=op.payload->'review'->'terms';n:=(t->>'amountUnits')::numeric;source:='erc20:137:'||lower(t->>'asset');output:='erc20:137:'||lower(t->>'outputAsset');
 expected:=jsonb_build_array(public.gambo_posting('wallet',source,-n),public.gambo_posting('vault',source,n),public.gambo_posting('wallet',output,n),public.gambo_posting('vault',output,-n));
 if p_entry->'postings' is distinct from expected then raise exception 'Exact balanced per-asset conversion postings required';end if;
 select payload into old from public.gambo_financial_ledger where event_key=p_entry->>'eventKey';
 if found then if old is distinct from p_entry then raise exception 'Original ledger event changed';end if;return true;end if;
 insert into public.gambo_financial_ledger(event_key,owner_id,wallet_id,purpose,source_operation,source_item,transaction_hash,payload)
  values(p_entry->>'eventKey',op.owner_id,op.wallet_id,'COLLATERAL_CONVERSION',op.id,op.receipt_key,lower(op.transaction_hash),p_entry);
 return true;
end $$;
revoke all on function public.gambo_append_ledger(jsonb) from public,anon,authenticated;
grant execute on function public.gambo_append_ledger(jsonb) to service_role;

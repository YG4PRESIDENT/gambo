-- Explicit loopback Sandbox only. Never part of hosted/customer migration apply.
create table if not exists public.gambo_sandbox_ledger_entries(
 owner_eoa text not null,id uuid not null,kind text not null,postings jsonb not null,
 primary key(owner_eoa,id),foreign key(owner_eoa,id) references public.gambo_sandbox_operations(owner_eoa,id),
 check(public.gambo_balanced_postings(postings))
);
alter table public.gambo_sandbox_ledger_entries enable row level security;
revoke all on public.gambo_sandbox_ledger_entries from public,anon,authenticated,service_role;
grant select on public.gambo_sandbox_ledger_entries to service_role;
drop trigger if exists gambo_sandbox_ledger_immutable on public.gambo_sandbox_ledger_entries;
create trigger gambo_sandbox_ledger_immutable before update or delete on public.gambo_sandbox_ledger_entries for each row execute function public.gambo_freeze_execution_quote();
create or replace function public.gambo_sandbox_record_ledger() returns trigger language plpgsql security definer set search_path='' as $$
declare r jsonb:=new.result;p jsonb:='[]';amount numeric:=(r->>'amountUnits')::numeric;returned numeric:=(r->>'resultUnits')::numeric;fee numeric:=coalesce((r->>'builderFeeUnits')::numeric,0);asset text:='gambo:sandbox:virtual-usd';
begin
 if r->>'kind'='buy' then p:=jsonb_build_array(public.gambo_posting('user_asset_available',asset,-amount),public.gambo_posting('user_position_cost_basis',asset,amount),public.gambo_posting('builder_fee_telemetry',asset,fee),public.gambo_posting('fee_telemetry_contra',asset,-fee));
 elsif r->>'kind' in ('sell','redeem') then p:=jsonb_build_array(public.gambo_posting('user_asset_available',asset,returned),public.gambo_posting('realized_proceeds',asset,-returned));
 elsif r->>'kind'='add_funds' then p:=jsonb_build_array(public.gambo_posting('user_asset_available',asset,amount),public.gambo_posting('vault',asset,-amount));
 elsif r->>'kind'='withdraw' then p:=jsonb_build_array(public.gambo_posting('user_asset_available',asset,-amount),public.gambo_posting('external_recipient',asset,amount));
 elsif r->>'kind'='fuel_topup' then p:=jsonb_build_array(public.gambo_posting('user_asset_available',asset,-amount),public.gambo_posting('treasury',asset,amount),public.gambo_posting('fuel_credits','gambo:sandbox:fuel',(r->>'fuelCredits')::numeric),public.gambo_posting('fuel_issuer','gambo:sandbox:fuel',-(r->>'fuelCredits')::numeric));
 else raise exception 'Unsupported practice receipt';end if;
 insert into public.gambo_sandbox_ledger_entries values(new.owner_eoa,new.id,r->>'kind',p);return new;
end $$;
drop trigger if exists gambo_sandbox_operation_ledger on public.gambo_sandbox_operations;
create trigger gambo_sandbox_operation_ledger after insert on public.gambo_sandbox_operations for each row execute function public.gambo_sandbox_record_ledger();
revoke all on function public.gambo_sandbox_record_ledger() from public,anon,authenticated,service_role;
create or replace function public.gambo_sandbox_chat_receipt() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind not in ('buy','sell','redeem') then return new;end if;
 insert into public.gambo_chat_messages(conversation_id,dedupe_key,direction,kind,payload,state)
 select l.conversation_id,'sandbox:'||l.conversation_id::text||':'||new.id::text,'out','receipt',jsonb_build_object('text',new.body->>'displayName'||case new.kind when 'buy' then case when new.body->>'stance'='fade' then ' faded a friend' else ' locked in' end when 'sell' then ' exited early' else ' settled' end,'stakeUnits',new.body->>'stakeUnits','payoutUnits',new.body->>'payoutUnits','receiptKind',new.kind,'roomId',new.room_id,'effect',case when new.kind='buy' or (new.kind='redeem' and coalesce((new.body->>'payoutUnits')::numeric,0)>0) then 'confetti' else null end),'simulated'
 from public.gambo_chat_links l join public.gambo_chat_conversations c on c.id=l.conversation_id
 where l.room_id=new.room_id and l.realm='sandbox' and l.owner_scope=new.owner_eoa and l.share_own_receipts and c.realm='sandbox' and c.delivery_mode='local' on conflict do nothing;return new;
end $$;
drop trigger if exists gambo_sandbox_chat_receipt on public.gambo_sandbox_room_events;
create trigger gambo_sandbox_chat_receipt after insert on public.gambo_sandbox_room_events for each row execute function public.gambo_sandbox_chat_receipt();
revoke all on function public.gambo_sandbox_chat_receipt() from public,anon,authenticated,service_role;

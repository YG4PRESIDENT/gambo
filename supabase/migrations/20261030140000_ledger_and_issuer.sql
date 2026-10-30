-- Immutable double-entry observations. These are NOT spendable balances or custody accounts.
create table public.gambo_financial_ledger(event_key text primary key,owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),purpose text not null check(purpose in ('BUY','SELL','REDEEM','UNWRAP_WITHDRAW','FUEL_PURCHASE','OWNER_TRANSFER')),source_operation uuid not null,source_item text not null,transaction_hash text not null,payload jsonb not null,created_at timestamptz not null default now(),unique(owner_id,purpose,transaction_hash,source_item),check(octet_length(payload::text)<65536));
create trigger gambo_ledger_immutable before update or delete on public.gambo_financial_ledger for each row execute function public.gambo_freeze_execution_quote();
alter table public.gambo_financial_ledger enable row level security;
revoke all on public.gambo_financial_ledger from public,anon,authenticated,service_role;
grant select on public.gambo_financial_ledger to service_role;
create function public.gambo_append_ledger(p_entry jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare owner uuid:=(p_entry->>'ownerId')::uuid; wallet uuid:=(p_entry->>'walletId')::uuid; op uuid:=(p_entry->>'sourceOperation')::uuid; purpose text:=p_entry->>'purpose'; item text:=p_entry->>'sourceItem'; key text:=p_entry->>'eventKey'; old jsonb; allowed boolean:=false;
begin
 if octet_length(p_entry::text)>65536 or p_entry->>'chainId' is distinct from '137' or p_entry->>'verified' is distinct from 'true' or p_entry->>'transactionHash' !~ '^0x[0-9a-f]{64}$' then raise exception 'Canonical verified ledger entry required'; end if;
 perform 1 from public.gambo_wallets where id=wallet and owner_id=owner for no key update;
 if not found then raise exception 'Owned wallet required'; end if;
 select payload into old from public.gambo_financial_ledger where event_key=key;
 if found then if old is distinct from p_entry then raise exception 'Original ledger event changed'; end if; return true; end if;
 if purpose='BUY' then
  select exists(select 1 from public.gambo_signing_challenges s,jsonb_array_elements(s.result->'fills') f where s.id=op and s.owner_id=owner and s.wallet_id=wallet and s.state in ('partially_filled','filled') and f->>'id'=item and lower(f->>'transactionHash')=p_entry->>'transactionHash') into allowed;
 elsif purpose='SELL' then
  select exists(select 1 from public.gambo_sell_operations s,jsonb_array_elements(s.result->'fills') f where s.id=op and s.owner_id=owner and s.wallet_id=wallet and s.state in ('partially_filled','filled') and f->>'id'=item and lower(f->>'transactionHash')=p_entry->>'transactionHash') into allowed;
 else
  select exists(select 1 from public.gambo_wallet_actions s where s.id=op and s.owner_id=owner and s.wallet_id=wallet and s.state='confirmed' and s.receipt_key=item and lower(s.transaction_hash)=p_entry->>'transactionHash'
   and case s.payload->'review'->'terms'->>'kind' when 'redeem_positions' then 'REDEEM' when 'unwrap_collateral_to_usdce' then 'UNWRAP_WITHDRAW' when 'fuel_purchase' then 'FUEL_PURCHASE' when 'transfer_collateral_to_owner' then 'OWNER_TRANSFER' else '' end=purpose) into allowed;
 end if;
 if not allowed then raise exception 'Original confirmed operation required'; end if;
 if jsonb_typeof(p_entry->'postings') is distinct from 'array' or jsonb_array_length(p_entry->'postings') not between 2 and 32
  or exists(select 1 from jsonb_array_elements(p_entry->'postings') p where p->>'delta' is null or p->>'delta' !~ '^-?(0|[1-9][0-9]*)$' or p->>'asset' is null or p->>'account' is null)
  or exists(select 1 from jsonb_array_elements(p_entry->'postings') p group by p->>'asset' having sum((p->>'delta')::numeric)<>0) then raise exception 'Balanced exact fixed-point postings required'; end if;
 insert into public.gambo_financial_ledger values(key,owner,wallet,purpose,op,item,p_entry->>'transactionHash',p_entry,now());return true;
end $$;
revoke all on function public.gambo_append_ledger(jsonb) from public,anon,authenticated;
grant execute on function public.gambo_append_ledger(jsonb) to service_role;
-- Provider-issued route quotes, not an onramp acceptance flag. App cannot author these.
create table public.gambo_funding_assessments(id uuid primary key,owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),purpose text not null check(purpose in ('wagering','fuel')),platform text not null check(platform in ('web','native')),amount_units text not null,payload jsonb not null,checked_at timestamptz not null,expires_at timestamptz not null,check(octet_length(payload::text)<65536));
alter table public.gambo_funding_assessments enable row level security;
revoke all on public.gambo_funding_assessments from public,anon,authenticated,service_role;
grant select on public.gambo_funding_assessments to service_role;
create table public.gambo_funding_invocations(plan_id uuid primary key references public.gambo_money_plans(id),owner_id uuid not null references public.gambo_users(id),platform text not null check(platform in ('web','native')),claimed_at timestamptz not null default now());
alter table public.gambo_funding_invocations enable row level security;
revoke all on public.gambo_funding_invocations from public,anon,authenticated,service_role;
grant select on public.gambo_funding_invocations to service_role;
create function public.gambo_claim_funding_invocation(p_owner uuid,p_plan uuid,p_platform text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.gambo_money_plans where id=p_plan and owner_id=p_owner and expires_at>clock_timestamp() for update;
 if not found or p_platform not in ('web','native') then return false; end if;
 insert into public.gambo_funding_invocations(plan_id,owner_id,platform) values(p_plan,p_owner,p_platform) on conflict do nothing;return found;
end $$;
revoke all on function public.gambo_claim_funding_invocation(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.gambo_claim_funding_invocation(uuid,uuid,text) to service_role;
-- Deliberately separate NOLOGIN issuer role; never granted to PostgREST/application roles.
do $$ begin if not exists(select 1 from pg_roles where rolname='gambo_policy_issuer') then create role gambo_policy_issuer nologin; end if; end $$;
grant usage on schema public to gambo_policy_issuer;
grant insert,select on public.gambo_financial_assessments,public.gambo_commerce_assessments,public.gambo_funding_assessments to gambo_policy_issuer;
create policy gambo_independent_financial_issuer on public.gambo_financial_assessments for insert to gambo_policy_issuer with check(true);
create policy gambo_independent_commerce_issuer on public.gambo_commerce_assessments for insert to gambo_policy_issuer with check(true);
create policy gambo_independent_funding_issuer on public.gambo_funding_assessments for insert to gambo_policy_issuer with check(true);
create policy gambo_independent_financial_issuer_read on public.gambo_financial_assessments for select to gambo_policy_issuer using(true);
create policy gambo_independent_commerce_issuer_read on public.gambo_commerce_assessments for select to gambo_policy_issuer using(true);
create policy gambo_independent_funding_issuer_read on public.gambo_funding_assessments for select to gambo_policy_issuer using(true);
create unique index gambo_financial_assessment_clock on public.gambo_financial_assessments(owner_id,action,checked_at);
create unique index gambo_commerce_assessment_clock on public.gambo_commerce_assessments(owner_id,wallet_id,platform,asset,checked_at);
create unique index gambo_funding_assessment_clock on public.gambo_funding_assessments(owner_id,purpose,platform,checked_at);
create trigger gambo_financial_assessment_immutable before update or delete on public.gambo_financial_assessments for each row execute function public.gambo_freeze_execution_quote();
create trigger gambo_commerce_assessment_immutable before update or delete on public.gambo_commerce_assessments for each row execute function public.gambo_freeze_execution_quote();
create trigger gambo_funding_assessment_immutable before update or delete on public.gambo_funding_assessments for each row execute function public.gambo_freeze_execution_quote();
-- Read-only ledger reconciliation queue. Never replays a financial submission.
create table public.gambo_ledger_work(source_kind text not null check(source_kind in ('BUY','SELL','WALLET')),operation_id uuid not null,owner_id uuid not null,wallet_id uuid not null,version integer not null default 1,done boolean not null default false,attempts integer not null default 0,lease uuid,next_at timestamptz not null default now(),primary key(source_kind,operation_id));
alter table public.gambo_ledger_work enable row level security;
revoke all on public.gambo_ledger_work from public,anon,authenticated,service_role;
grant select on public.gambo_ledger_work to service_role;
create function public.gambo_enqueue_ledger() returns trigger language plpgsql security definer set search_path='' as $$
declare kind text;
begin
 if tg_table_name='gambo_wallet_actions' then if new.state<>'confirmed' then return new; end if; kind:='WALLET';
 else if new.state not in ('partially_filled','filled') then return new; end if; kind:=case when tg_table_name='gambo_sell_operations' then 'SELL' else 'BUY' end; end if;
 insert into public.gambo_ledger_work(source_kind,operation_id,owner_id,wallet_id) values(kind,new.id,new.owner_id,new.wallet_id)
 on conflict(source_kind,operation_id) do update set version=public.gambo_ledger_work.version+1,done=false,attempts=0,lease=null,next_at=now();return new;
end $$;
create trigger gambo_buy_ledger_queue after insert or update on public.gambo_signing_challenges for each row execute function public.gambo_enqueue_ledger();
create trigger gambo_sell_ledger_queue after insert or update on public.gambo_sell_operations for each row execute function public.gambo_enqueue_ledger();
create trigger gambo_wallet_ledger_queue after insert or update on public.gambo_wallet_actions for each row execute function public.gambo_enqueue_ledger();
insert into public.gambo_ledger_work(source_kind,operation_id,owner_id,wallet_id) select 'BUY',id,owner_id,wallet_id from public.gambo_signing_challenges where state in ('partially_filled','filled');
insert into public.gambo_ledger_work(source_kind,operation_id,owner_id,wallet_id) select 'SELL',id,owner_id,wallet_id from public.gambo_sell_operations where state in ('partially_filled','filled');
insert into public.gambo_ledger_work(source_kind,operation_id,owner_id,wallet_id) select 'WALLET',id,owner_id,wallet_id from public.gambo_wallet_actions where state='confirmed';
create function public.gambo_lease_ledger(p_limit integer) returns setof public.gambo_ledger_work language plpgsql security definer set search_path='' as $$
begin
 if p_limit is null or p_limit not between 1 and 5 then raise exception 'Bounded ledger work required'; end if;
 return query with due as(select source_kind,operation_id from public.gambo_ledger_work where not done and attempts<8 and next_at<=clock_timestamp() order by next_at,operation_id limit p_limit for update skip locked)
 update public.gambo_ledger_work w set lease=gen_random_uuid(),attempts=w.attempts+1,next_at=clock_timestamp()+interval '2 minutes' from due d where w.source_kind=d.source_kind and w.operation_id=d.operation_id returning w.*;
end $$;
create function public.gambo_finish_ledger(p_kind text,p_id uuid,p_lease uuid,p_version integer,p_success boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 update public.gambo_ledger_work set done=p_success,lease=null,next_at=clock_timestamp()+interval '30 seconds'*power(2,attempts) where source_kind=p_kind and operation_id=p_id and lease=p_lease and version=p_version;return found;
end $$;
revoke all on function public.gambo_enqueue_ledger(),public.gambo_lease_ledger(integer),public.gambo_finish_ledger(text,uuid,uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.gambo_lease_ledger(integer),public.gambo_finish_ledger(text,uuid,uuid,integer,boolean) to service_role;

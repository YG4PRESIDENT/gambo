-- Billing acceptance is independently issued, SELECT-only for the application.
create table public.gambo_commerce_assessments(id uuid primary key,owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),platform text not null check(platform in ('web','ios','android')),asset text not null,payload jsonb not null,checked_at timestamptz not null,expires_at timestamptz not null,check(octet_length(payload::text)<16384));
alter table public.gambo_commerce_assessments enable row level security;
revoke all on public.gambo_commerce_assessments from public,anon,authenticated,service_role;
grant select on public.gambo_commerce_assessments to service_role;
alter table public.gambo_wallet_actions drop constraint gambo_wallet_actions_supported_kind;
alter table public.gambo_wallet_actions add constraint gambo_wallet_actions_supported_kind check((payload->'review'->'terms'->>'kind' in ('transfer_collateral_to_owner','redeem_positions','unwrap_collateral_to_usdce','fuel_purchase')) is true);
create table public.gambo_fuel_wallet_receipts(operation_id uuid primary key references public.gambo_wallet_actions(id),owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),chain_id integer not null check(chain_id=137),transaction_hash text not null,asset text not null,credits integer not null check(credits=20),created_at timestamptz not null default now(),unique(chain_id,transaction_hash,wallet_id,asset));
alter table public.gambo_fuel_wallet_receipts enable row level security;
revoke all on public.gambo_fuel_wallet_receipts from public,anon,authenticated,service_role;
grant select on public.gambo_fuel_wallet_receipts to service_role;
create function public.gambo_credit_fuel_wallet() returns trigger language plpgsql security definer set search_path='' as $$
declare terms jsonb:=new.payload->'review'->'terms';
begin
 if new.state<>'confirmed' or old.state='confirmed' or terms->>'kind'<>'fuel_purchase' then return new; end if;
 if terms->>'amountUnits' is distinct from '4990000' or terms->>'credits' is distinct from '20'
  or (terms->>'asset' in ('0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB','0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359')) is not true
  or new.receipt_key is null or new.transaction_hash is null
  or not exists(select 1 from public.gambo_commerce_assessments f where f.id=(terms->>'commerceAssessmentId')::uuid and f.owner_id=new.owner_id and f.wallet_id=new.wallet_id
   and f.payload->>'recipient'=terms->>'recipient' and f.asset=terms->>'asset' and f.platform=terms->>'platform') then raise exception 'Exact independently verified Fuel receipt required'; end if;
 perform 1 from public.gambo_users where id=new.owner_id for update;
 insert into public.gambo_fuel_wallet_receipts(operation_id,owner_id,wallet_id,chain_id,transaction_hash,asset,credits) values(new.id,new.owner_id,new.wallet_id,137,lower(new.transaction_hash),terms->>'asset',20);
 update public.gambo_users set fuel_balance=fuel_balance+20 where id=new.owner_id;
 return new;
end $$;
create trigger gambo_fuel_wallet_credit after update on public.gambo_wallet_actions for each row when(new.state='confirmed') execute function public.gambo_credit_fuel_wallet();
revoke all on function public.gambo_credit_fuel_wallet() from public,anon,authenticated,service_role;

-- Personal wallet evidence only. Not a pooled balance or take-level payout ledger.
-- No provider call or remote application is authorized by this migration.
create table public.gambo_portfolio_snapshots (
  wallet_id uuid primary key,
  owner_id uuid not null,
  observed_at timestamptz not null,
  payload jsonb not null,
  foreign key (wallet_id, owner_id) references public.gambo_wallets(id, owner_id),
  check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 2097152),
  check (coalesce(payload->>'ownerId' = owner_id::text and payload->>'walletId' = wallet_id::text, false)),
  check (coalesce((payload->>'observedAt')::timestamptz = observed_at, false)),
  check (coalesce(jsonb_typeof(payload->'complete') = 'boolean', false)),
  check (coalesce(jsonb_typeof(payload->'positions') = 'array' and jsonb_array_length(payload->'positions') <= 500, false))
);
create function public.gambo_guard_portfolio_snapshot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.owner_id <> old.owner_id or new.wallet_id <> old.wallet_id or new.observed_at <= old.observed_at then
      raise exception 'Snapshot ownership is immutable; evidence must advance' using errcode = '40001';
    end if;
  end if;
  if not exists (select 1 from public.gambo_wallets w where w.id = new.wallet_id and w.owner_id = new.owner_id
    and w.deposit_address = lower(new.payload->>'depositWallet') and w.signature_type = 3 and w.chain_id = 137) then
    raise exception 'Snapshot wallet mismatch' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger gambo_portfolio_snapshot_guard before insert or update on public.gambo_portfolio_snapshots
  for each row execute function public.gambo_guard_portfolio_snapshot();

create table public.gambo_redemption_receipts (
  owner_id uuid not null,
  wallet_id uuid not null,
  chain_id integer not null check (chain_id = 137),
  transaction_hash text not null check (transaction_hash ~ '^0x[0-9a-f]{64}$'),
  log_index bigint not null check (log_index >= 0 and log_index <= 9007199254740991),
  confirmed_at timestamptz not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 8192),
  foreign key (wallet_id, owner_id) references public.gambo_wallets(id, owner_id),
  primary key (wallet_id, chain_id, transaction_hash, log_index),
  -- No take ID: a single collateral event cannot be allocated as multiple payouts.
  check (payload->>'ownerId' = owner_id::text and payload->>'walletId' = wallet_id::text),
  check ((payload->>'receivedUnits') ~ '^(0|[1-9][0-9]{0,77})$'),
  check ((payload->>'receivedUnits')::numeric <= 115792089237316195423570985008687907853269984665640564039457584007913129639935)
);
create index gambo_redemption_receipts_owner on public.gambo_redemption_receipts(owner_id, wallet_id, confirmed_at desc);

-- Narrow service-only receipt insertion. Inputs must already be chain-finality /
-- recipient / event / collateral verified by a server adapter. This RPC verifies
-- ownership and idempotence; it cannot itself establish blockchain finality.
create function public.gambo_record_redemption_receipt(p_owner_id uuid, p_wallet_id uuid, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  wallet public.gambo_wallets;
  prior public.gambo_redemption_receipts;
  canonical jsonb;
  tx text;
  idx bigint;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192
    or exists (select 1 from jsonb_object_keys(p_payload) k where k not in
      ('ownerId','walletId','depositWallet','chainId','transactionHash','logIndex','target','collateralAsset','receivedUnits','confirmedAt','blockHash')) then
    raise exception 'Invalid receipt' using errcode = '22023';
  end if;
  select * into wallet from public.gambo_wallets where id = p_wallet_id and owner_id = p_owner_id for update;
  if not found then raise exception 'Personal wallet not found' using errcode = '42501'; end if;
  if not coalesce(p_payload->>'ownerId' = p_owner_id::text and p_payload->>'walletId' = p_wallet_id::text
    and lower(p_payload->>'depositWallet') = wallet.deposit_address and p_payload->>'chainId' = '137'
    and jsonb_typeof(p_payload->'chainId') = 'number' and jsonb_typeof(p_payload->'logIndex') = 'number'
    and jsonb_typeof(p_payload->'receivedUnits') = 'string'
    and lower(p_payload->>'transactionHash') ~ '^0x[0-9a-f]{64}$'
    and lower(p_payload->>'blockHash') ~ '^0x[0-9a-f]{64}$'
    and (p_payload->>'logIndex') ~ '^(0|[1-9][0-9]{0,15})$'
    and (p_payload->>'logIndex')::numeric <= 9007199254740991
    and lower(p_payload->>'collateralAsset') ~ '^0x[0-9a-f]{40}$'
    and lower(p_payload->>'collateralAsset') <> '0x0000000000000000000000000000000000000000'
    and (p_payload->>'receivedUnits') ~ '^(0|[1-9][0-9]{0,77})$'
    and (p_payload->>'receivedUnits')::numeric <= 115792089237316195423570985008687907853269984665640564039457584007913129639935
    and jsonb_typeof(p_payload->'target') = 'object' and jsonb_typeof(p_payload->'confirmedAt') = 'string', false) then
    raise exception 'Receipt ownership or event invalid' using errcode = '22023';
  end if;
  if not coalesce(((p_payload->'target'->>'kind') = 'condition' and (p_payload->'target'->>'conditionId') ~ '^0x[0-9a-fA-F]{64}$'
      and ((p_payload->'target') - 'kind' - 'conditionId') = '{}'::jsonb)
    or ((p_payload->'target'->>'kind') = 'combo' and jsonb_typeof(p_payload->'target'->'positionId') = 'string'
      and (p_payload->'target'->>'positionId') ~ '^[1-9][0-9]{0,77}$'
      and (p_payload->'target'->>'positionId')::numeric <= 115792089237316195423570985008687907853269984665640564039457584007913129639935
      and ((p_payload->'target') - 'kind' - 'positionId') = '{}'::jsonb), false) then
    raise exception 'Invalid redemption target' using errcode = '22023';
  end if;
  tx := lower(p_payload->>'transactionHash');
  idx := (p_payload->>'logIndex')::bigint;
  canonical := p_payload || jsonb_build_object('depositWallet', wallet.deposit_address, 'transactionHash', tx,
    'blockHash', lower(p_payload->>'blockHash'), 'collateralAsset', lower(p_payload->>'collateralAsset'));
  if canonical->'target'->>'kind' = 'condition' then
    canonical := jsonb_set(canonical, '{target,conditionId}', to_jsonb(lower(canonical->'target'->>'conditionId')));
  end if;
  insert into public.gambo_redemption_receipts(owner_id, wallet_id, chain_id, transaction_hash, log_index, confirmed_at, payload)
    values (p_owner_id, p_wallet_id, 137, tx, idx, (canonical->>'confirmedAt')::timestamptz, canonical)
    on conflict (wallet_id, chain_id, transaction_hash, log_index) do nothing;
  select * into strict prior from public.gambo_redemption_receipts
    where wallet_id = p_wallet_id and chain_id = 137 and transaction_hash = tx and log_index = idx;
  -- Confirmation observation time may differ on retry, economics and block may not.
  if prior.owner_id <> p_owner_id or (prior.payload - 'confirmedAt') <> (canonical - 'confirmedAt') then
    raise exception 'Conflicting redemption receipt requires reconciliation' using errcode = '40001';
  end if;
end;
$$;

alter table public.gambo_portfolio_snapshots enable row level security;
alter table public.gambo_redemption_receipts enable row level security;
revoke all on public.gambo_portfolio_snapshots, public.gambo_redemption_receipts from public, anon, authenticated;
grant select, insert, update on public.gambo_portfolio_snapshots to service_role;
grant select on public.gambo_redemption_receipts to service_role;
revoke all on function public.gambo_guard_portfolio_snapshot() from public, anon, authenticated;
revoke all on function public.gambo_record_redemption_receipt(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.gambo_record_redemption_receipt(uuid, uuid, jsonb) to service_role;

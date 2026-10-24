-- Storage/journal only. No provider integration, wallet signer or balance ledger.
create table public.gambo_money_plans (
  id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  wallet_id uuid not null,
  kind text not null check (kind in ('funding', 'crypto_transfer', 'fiat_payout')),
  expires_at timestamptz not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 65536),
  created_at timestamptz not null default now(),
  foreign key (wallet_id, owner_id) references public.gambo_wallets(id, owner_id),
  unique (id, owner_id, wallet_id),
  check (payload->>'id' is not distinct from id::text and payload->>'ownerId' is not distinct from owner_id::text
    and payload->>'walletId' is not distinct from wallet_id::text and payload->>'kind' is not distinct from kind),
  check (coalesce(jsonb_typeof(payload->'legs') = 'array' and jsonb_array_length(payload->'legs') between 1 and 6, false))
);
create function public.gambo_immutable_money_plan() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Money plans are immutable; issue new reviewed terms' using errcode = '55000';
end;
$$;
create trigger gambo_money_plan_no_update before update on public.gambo_money_plans
  for each row execute function public.gambo_immutable_money_plan();

create table public.gambo_money_operations (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null unique,
  owner_id uuid not null,
  wallet_id uuid not null,
  version integer not null default 0 check (version >= 0),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 32768),
  foreign key (plan_id, owner_id, wallet_id) references public.gambo_money_plans(id, owner_id, wallet_id),
  check (payload->>'id' is not distinct from id::text and payload->>'planId' is not distinct from plan_id::text
    and payload->>'ownerId' is not distinct from owner_id::text and payload->>'walletId' is not distinct from wallet_id::text
    and payload->>'version' is not distinct from version::text)
);
create table public.gambo_money_receipts (
  receipt_key text primary key check (length(receipt_key) between 1 and 600),
  operation_id uuid not null references public.gambo_money_operations(id),
  created_at timestamptz not null default now()
);

create function public.gambo_begin_money_operation(p_plan uuid, p_owner uuid, p_now timestamptz) returns jsonb
language plpgsql set search_path = '' as $$
declare
  plan public.gambo_money_plans;
  existing public.gambo_money_operations;
  operation_id uuid := gen_random_uuid();
  legs jsonb;
  result jsonb;
begin
  select * into plan from public.gambo_money_plans where id = p_plan and owner_id = p_owner for update;
  if not found then raise exception 'Plan not found' using errcode = 'P0002'; end if;
  select * into existing from public.gambo_money_operations where plan_id = p_plan;
  if found then return existing.payload; end if;
  if plan.expires_at <= statement_timestamp() then raise exception 'Plan expired' using errcode = '22023'; end if;
  select jsonb_agg(jsonb_build_object('legId', leg->>'id', 'state', 'awaiting_provider',
    'providerRef', null, 'receiptId', null, 'receivedUnits', null) order by n)
    into legs from jsonb_array_elements(plan.payload->'legs') with ordinality as t(leg, n);
  result := jsonb_build_object('id', operation_id, 'planId', plan.id, 'ownerId', plan.owner_id,
    'walletId', plan.wallet_id, 'version', 0, 'updatedAt', to_char(statement_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'legs', legs);
  insert into public.gambo_money_operations(id, plan_id, owner_id, wallet_id, payload)
    values (operation_id, plan.id, plan.owner_id, plan.wallet_id, result);
  return result;
end;
$$;

-- Trusted reconciler only. Optimistic concurrency + global receipt deduplication.
-- A local timeout is unknown, not proof of failure and never a new operation.
create function public.gambo_save_money_operation(p_id uuid, p_owner uuid, p_expected_version integer,
  p_payload jsonb, p_receipt_key text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  old public.gambo_money_operations;
  before_leg jsonb;
  after_leg jsonb;
  i integer;
  changed integer := 0;
  confirmations integer := 0;
begin
  select * into old from public.gambo_money_operations where id = p_id and owner_id = p_owner for update;
  if not found then raise exception 'Operation not found' using errcode = 'P0002'; end if;
  if old.version <> p_expected_version then raise exception 'Operation version conflict' using errcode = '40001'; end if;
  if (p_payload - 'legs' - 'version' - 'updatedAt') is distinct from (old.payload - 'legs' - 'version' - 'updatedAt')
    or p_payload->>'version' is distinct from (old.version + 1)::text
    or jsonb_typeof(p_payload->'legs') is distinct from 'array'
    or jsonb_array_length(p_payload->'legs') <> jsonb_array_length(old.payload->'legs') then
    raise exception 'Operation identity changed' using errcode = '22023';
  end if;
  for i in 0..jsonb_array_length(old.payload->'legs') - 1 loop
    before_leg := old.payload->'legs'->i;
    after_leg := p_payload->'legs'->i;
    if after_leg is not distinct from before_leg then continue; end if;
    changed := changed + 1;
    if before_leg->>'state' in ('confirmed', 'failed')
      or after_leg->>'legId' is distinct from before_leg->>'legId'
      or not coalesce(after_leg->>'state' in ('pending', 'confirmed', 'failed', 'unknown'), false)
      or (before_leg->>'providerRef' is not null and after_leg->>'providerRef' is distinct from before_leg->>'providerRef') then
      raise exception 'Invalid operation transition' using errcode = '22023';
    end if;
    if after_leg->>'state' = 'confirmed' then
      confirmations := confirmations + 1;
      if nullif(after_leg->>'receiptId', '') is null or p_receipt_key is distinct from after_leg->>'receiptId'
        or nullif(after_leg->>'providerRef', '') is null
        or not coalesce((after_leg->>'receivedUnits') ~ '^[1-9][0-9]{0,77}$', false) then
        raise exception 'Verified receipt required' using errcode = '22023';
      end if;
    elsif after_leg->>'receiptId' is not null or after_leg->>'receivedUnits' is not null then
      raise exception 'Unconfirmed delivery cannot carry a receipt credit' using errcode = '22023';
    end if;
  end loop;
  if changed <> 1 or (confirmations = 1) is distinct from (p_receipt_key is not null) then
    raise exception 'One observed leg and matching receipt key required' using errcode = '22023';
  end if;
  if p_receipt_key is not null then
    insert into public.gambo_money_receipts(receipt_key, operation_id) values (p_receipt_key, p_id);
  end if;
  update public.gambo_money_operations set payload = p_payload, version = version + 1 where id = p_id;
  return p_payload;
end;
$$;

alter table public.gambo_money_plans enable row level security;
alter table public.gambo_money_operations enable row level security;
alter table public.gambo_money_receipts enable row level security;
revoke all on public.gambo_money_plans, public.gambo_money_operations, public.gambo_money_receipts from public, anon, authenticated;
grant select, insert on public.gambo_money_plans, public.gambo_money_operations, public.gambo_money_receipts to service_role;
grant update (payload, version) on public.gambo_money_operations to service_role;
revoke all on function public.gambo_immutable_money_plan() from public, anon, authenticated;
revoke all on function public.gambo_begin_money_operation(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.gambo_save_money_operation(uuid, uuid, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.gambo_begin_money_operation(uuid, uuid, timestamptz) to service_role;
grant execute on function public.gambo_save_money_operation(uuid, uuid, integer, jsonb, text) to service_role;

-- Personal accounts and immutable drafts only. No group wallet, pool or custody ledger.
-- No client role can access these tables/RPCs. Verified Privy-to-user authorization
-- must be implemented on the server before any HTTP mutation endpoint is enabled.

create table public.gambo_users (
  id uuid primary key default gen_random_uuid(),
  privy_did text not null unique check (privy_did like 'did:privy:_%'),
  created_at timestamptz not null default now()
);

create table public.gambo_wallets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.gambo_users(id),
  chain_id integer not null check (chain_id = 137),
  owner_eoa text not null check (owner_eoa ~ '^0x[0-9a-f]{40}$' and owner_eoa <> '0x0000000000000000000000000000000000000000'),
  deposit_address text not null check (deposit_address ~ '^0x[0-9a-f]{40}$' and deposit_address <> '0x0000000000000000000000000000000000000000'),
  signature_type smallint not null default 3 check (signature_type = 3),
  provisioning_status text not null default 'pending' check (provisioning_status in ('pending', 'deployed', 'ready', 'failed')),
  created_at timestamptz not null default now(),
  unique (chain_id, deposit_address),
  unique (owner_id, chain_id, owner_eoa),
  unique (id, owner_id)
);

create table public.gambo_drafts (
  id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  current_revision integer not null default 0 check (current_revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);

create function public.gambo_valid_draft_payload(p jsonb) returns boolean
language plpgsql immutable strict set search_path = '' as $$
declare
  n integer;
  leg jsonb;
  weight jsonb;
  markets text[] := '{}';
  weights_total integer := 0;
begin
  if jsonb_typeof(p) <> 'object' or octet_length(p::text) > 65536
    or exists (select 1 from jsonb_object_keys(p) k where k not in ('mode', 'text', 'budgetUnits', 'legs', 'weightsBps')) then return false; end if;
  if not coalesce(jsonb_typeof(p->'text') = 'string' and length(btrim(p->>'text')) between 1 and 4000
    and jsonb_typeof(p->'budgetUnits') = 'string' and (p->>'budgetUnits') ~ '^[1-9][0-9]{0,77}$'
    and (p->>'budgetUnits')::numeric <= 115792089237316195423570985008687907853269984665640564039457584007913129639935
    and jsonb_typeof(p->'legs') = 'array', false) then return false; end if;
  n := jsonb_array_length(p->'legs');
  if not coalesce((p->>'mode' = 'single' and n = 1) or (p->>'mode' in ('combo', 'basket') and n between 2 and 10), false) then return false; end if;
  for leg in select value from jsonb_array_elements(p->'legs') loop
    if jsonb_typeof(leg) <> 'object' or exists (select 1 from jsonb_object_keys(leg) k where k not in ('eventId', 'marketId', 'outcomeIndex')) then return false; end if;
    if not coalesce(jsonb_typeof(leg->'eventId') = 'string' and (leg->>'eventId') ~ '^[1-9][0-9]{0,23}$'
      and jsonb_typeof(leg->'marketId') = 'string' and (leg->>'marketId') ~ '^[1-9][0-9]{0,23}$'
      and jsonb_typeof(leg->'outcomeIndex') = 'number' and (leg->>'outcomeIndex') ~ '^(0|[1-9][0-9]*)$', false) then return false; end if;
    if (leg->>'marketId') = any(markets) then return false; end if;
    markets := array_append(markets, leg->>'marketId');
  end loop;
  if p->>'mode' = 'basket' then
    if jsonb_typeof(p->'weightsBps') is distinct from 'array' then return false; end if;
    if jsonb_array_length(p->'weightsBps') <> n then return false; end if;
    for weight in select value from jsonb_array_elements(p->'weightsBps') loop
      if jsonb_typeof(weight) <> 'number' or weight::text !~ '^[1-9][0-9]{0,4}$' then return false; end if;
      if weight::text::integer > 10000 then return false; end if;
      weights_total := weights_total + weight::text::integer;
    end loop;
    if weights_total <> 10000 then return false; end if;
  elsif p ? 'weightsBps' then return false;
  end if;
  return true;
exception when others then
  return false;
end;
$$;

create table public.gambo_draft_revisions (
  id uuid primary key,
  draft_id uuid not null,
  owner_id uuid not null,
  revision integer not null check (revision > 0),
  payload jsonb not null check (public.gambo_valid_draft_payload(payload)),
  created_at timestamptz not null default now(),
  foreign key (draft_id, owner_id) references public.gambo_drafts(id, owner_id),
  unique (draft_id, revision),
  unique (id, owner_id)
);

create function public.gambo_immutable_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Draft revisions are immutable' using errcode = '55000';
end;
$$;
create trigger gambo_no_revision_update before update on public.gambo_draft_revisions
  for each row execute function public.gambo_immutable_revision();

-- Optimistic concurrency + row lock; an identical revision-ID retry is idempotent.
-- SECURITY INVOKER, not a public security-definer privilege escalation.
create function public.gambo_append_draft_revision(
  p_owner_id uuid, p_draft_id uuid, p_expected_revision integer, p_revision_id uuid, p_payload jsonb
) returns public.gambo_draft_revisions
language plpgsql set search_path = '' as $$
declare
  parent public.gambo_drafts;
  existing public.gambo_draft_revisions;
  result public.gambo_draft_revisions;
begin
  if p_expected_revision is null or p_expected_revision < 0 then raise exception 'Invalid expected revision' using errcode = '22023'; end if;
  if p_expected_revision = 0 then
    insert into public.gambo_drafts(id, owner_id) values (p_draft_id, p_owner_id) on conflict (id) do nothing;
  end if;
  select * into parent from public.gambo_drafts where id = p_draft_id for update;
  if not found then raise exception 'Draft not found' using errcode = 'P0002'; end if;
  if parent.owner_id <> p_owner_id then raise exception 'Draft owner mismatch' using errcode = '42501'; end if;
  select * into existing from public.gambo_draft_revisions where id = p_revision_id;
  if found then
    if existing.owner_id = p_owner_id and existing.draft_id = p_draft_id and existing.revision = p_expected_revision + 1 and existing.payload = p_payload then return existing; end if;
    raise exception 'Revision ID reused with different terms' using errcode = '40001';
  end if;
  if parent.current_revision <> p_expected_revision then raise exception 'Draft revision conflict' using errcode = '40001'; end if;
  insert into public.gambo_draft_revisions(id, draft_id, owner_id, revision, payload)
    values (p_revision_id, p_draft_id, p_owner_id, p_expected_revision + 1, p_payload) returning * into result;
  update public.gambo_drafts set current_revision = result.revision, updated_at = now() where id = p_draft_id;
  return result;
end;
$$;

alter table public.gambo_users enable row level security;
alter table public.gambo_wallets enable row level security;
alter table public.gambo_drafts enable row level security;
alter table public.gambo_draft_revisions enable row level security;
-- No anon/authenticated policies: deny by default until the verified identity bridge exists.
revoke all on public.gambo_users, public.gambo_wallets, public.gambo_drafts, public.gambo_draft_revisions from public, anon, authenticated;
grant select, insert on public.gambo_users, public.gambo_wallets, public.gambo_drafts, public.gambo_draft_revisions to service_role;
grant update (provisioning_status) on public.gambo_wallets to service_role;
grant update (current_revision, updated_at) on public.gambo_drafts to service_role;
revoke all on function public.gambo_valid_draft_payload(jsonb) from public, anon, authenticated;
revoke all on function public.gambo_immutable_revision() from public, anon, authenticated;
revoke all on function public.gambo_append_draft_revision(uuid, uuid, integer, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.gambo_valid_draft_payload(jsonb) to service_role;
grant execute on function public.gambo_append_draft_revision(uuid, uuid, integer, uuid, jsonb) to service_role;

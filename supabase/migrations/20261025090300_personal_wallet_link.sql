-- Ownership linking is not deployment, approval, a credential grant or trading readiness.
create table public.gambo_wallet_setup_challenges (
  id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  owner_eoa text not null check (owner_eoa ~ '^0x[0-9a-f]{40}$' and owner_eoa <> '0x0000000000000000000000000000000000000000'),
  idempotency_key uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4096),
  state text not null default 'prepared' check (state in ('prepared', 'linked')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique(owner_id, idempotency_key),
  check (expires_at > created_at and expires_at <= created_at + interval '5 minutes 10 seconds')
);
create index gambo_wallet_setup_recent on public.gambo_wallet_setup_challenges(owner_id, created_at desc);
create table public.gambo_wallet_owner_links (
  owner_id uuid primary key references public.gambo_users(id),
  owner_eoa text not null unique check (owner_eoa ~ '^0x[0-9a-f]{40}$'),
  chain_id integer not null default 137 check (chain_id = 137),
  challenge_id uuid not null unique references public.gambo_wallet_setup_challenges(id),
  verified_at timestamptz not null default now()
);
-- Server verifies EIP-712 ownership before calling this service-role-only RPC.
-- All client roles are denied. Atomic state + link insertion makes signed retries idempotent.
create function public.gambo_complete_wallet_link(p_id uuid, p_owner uuid, p_did text) returns boolean
language plpgsql set search_path = '' as $$
declare
  challenge public.gambo_wallet_setup_challenges;
  existing public.gambo_wallet_owner_links;
begin
  select * into challenge from public.gambo_wallet_setup_challenges where id = p_id and owner_id = p_owner for update;
  if not found then raise exception 'Challenge not found' using errcode = '42501'; end if;
  if not exists(select 1 from public.gambo_users where id = p_owner and privy_did = p_did) then
    raise exception 'Owner mismatch' using errcode = '42501';
  end if;
  if (challenge.payload #>> '{review,challengeId}') is distinct from p_id::text
    or (challenge.payload #>> '{review,ownerId}') is distinct from p_owner::text
    or (challenge.payload #>> '{review,ownerDid}') is distinct from p_did
    or (challenge.payload #>> '{review,ownerEoa}') is distinct from challenge.owner_eoa
    or (challenge.payload #>> '{review,purpose}') is distinct from 'link-personal-wallet'
    or (challenge.payload #>> '{review,chainId}') is distinct from '137'
    or (challenge.payload #>> '{review,expiresAt}')::timestamptz is distinct from challenge.expires_at then
    raise exception 'Challenge terms mismatch' using errcode = '42501';
  end if;
  select * into existing from public.gambo_wallet_owner_links where owner_id = p_owner;
  if challenge.state = 'linked' then
    return existing.owner_eoa = challenge.owner_eoa;
  end if;
  if challenge.expires_at <= clock_timestamp() then raise exception 'Challenge expired' using errcode = '22023'; end if;
  if existing.owner_id is not null and existing.owner_eoa <> challenge.owner_eoa then
    raise exception 'Recover the existing signing wallet' using errcode = '23505';
  end if;
  insert into public.gambo_wallet_owner_links(owner_id, owner_eoa, challenge_id)
    values(p_owner, challenge.owner_eoa, p_id) on conflict(owner_id) do nothing;
  -- A concurrent challenge must not replace an existing personal signer.
  select * into existing from public.gambo_wallet_owner_links where owner_id = p_owner;
  if existing.owner_eoa <> challenge.owner_eoa then raise exception 'Signer conflict' using errcode = '23505'; end if;
  update public.gambo_wallet_setup_challenges set state = 'linked' where id = p_id;
  return true;
end;
$$;
alter table public.gambo_wallet_setup_challenges enable row level security;
alter table public.gambo_wallet_owner_links enable row level security;
revoke all on public.gambo_wallet_setup_challenges, public.gambo_wallet_owner_links from public, anon, authenticated;
grant select, insert on public.gambo_wallet_setup_challenges to service_role;
grant update(state) on public.gambo_wallet_setup_challenges to service_role;
grant select, insert on public.gambo_wallet_owner_links to service_role;
revoke all on function public.gambo_complete_wallet_link(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.gambo_complete_wallet_link(uuid,uuid,text) to service_role;

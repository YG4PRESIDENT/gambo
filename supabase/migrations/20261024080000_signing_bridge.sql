-- A user-owned, durable signing handoff. No user private keys or pooled positions.
-- Quotes are inserted only by the future trusted venue quote service, never the client.
alter table public.gambo_wallets add column venue_credentials_ciphertext text;

create table public.gambo_execution_quotes (
  id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  wallet_id uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (wallet_id, owner_id) references public.gambo_wallets(id, owner_id),
  unique (id, owner_id)
);
create table public.gambo_signing_challenges (
  id uuid primary key,
  quote_id uuid not null,
  owner_id uuid not null references public.gambo_users(id),
  wallet_id uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  state text not null default 'awaiting_signature' check (state in ('awaiting_signature', 'submitting', 'submitted', 'unknown')),
  result jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (quote_id, owner_id) references public.gambo_execution_quotes(id, owner_id),
  foreign key (wallet_id, owner_id) references public.gambo_wallets(id, owner_id),
  unique (owner_id, quote_id)
);

create function public.gambo_freeze_signing_payload() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.payload is distinct from old.payload or new.owner_id <> old.owner_id or new.wallet_id <> old.wallet_id
    or new.quote_id <> old.quote_id or new.expires_at <> old.expires_at then
    raise exception 'Signing payload and ownership are immutable' using errcode = '55000';
  end if;
  if not ((old.state = 'awaiting_signature' and new.state = 'submitting') or
    (old.state = 'submitting' and new.state in ('submitted','unknown'))) then
    raise exception 'Invalid signing state transition' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger gambo_signing_payload_guard before update on public.gambo_signing_challenges
  for each row execute function public.gambo_freeze_signing_payload();

-- Claim occurs after signature verification; a crashed/uncertain submit is never reset for a new buy.
create function public.gambo_claim_signature(p_id uuid, p_owner uuid) returns boolean
language plpgsql set search_path = '' as $$
declare claimed uuid;
begin
  update public.gambo_signing_challenges set state = 'submitting'
    where id = p_id and owner_id = p_owner and state = 'awaiting_signature' and expires_at > now()
    returning id into claimed;
  return claimed is not null;
end;
$$;
create function public.gambo_finish_signature(p_id uuid, p_owner uuid, p_state text, p_result jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  if p_state not in ('submitted','unknown') then raise exception 'Invalid submission result'; end if;
  update public.gambo_signing_challenges set state = p_state, result = p_result
    where id = p_id and owner_id = p_owner and state = 'submitting';
  if not found then raise exception 'Submission is not claimed'; end if;
end;
$$;

alter table public.gambo_execution_quotes enable row level security;
alter table public.gambo_signing_challenges enable row level security;
revoke all on public.gambo_execution_quotes, public.gambo_signing_challenges from public, anon, authenticated;
grant select, insert on public.gambo_execution_quotes, public.gambo_signing_challenges to service_role;
grant update (state, result) on public.gambo_signing_challenges to service_role;
revoke all on function public.gambo_claim_signature(uuid,uuid), public.gambo_finish_signature(uuid,uuid,text,jsonb), public.gambo_freeze_signing_payload() from public, anon, authenticated;
grant execute on function public.gambo_claim_signature(uuid,uuid), public.gambo_finish_signature(uuid,uuid,text,jsonb) to service_role;

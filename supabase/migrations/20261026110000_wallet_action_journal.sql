-- Purpose-specific owner DepositWallet batches. No pooled funds or generic signer.
create table public.gambo_wallet_actions (
  id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  wallet_id uuid not null references public.gambo_wallets(id),
  idempotency_key uuid not null,
  request jsonb not null,
  payload jsonb not null,
  signing_digest text not null check (signing_digest ~ '^0x[0-9a-fA-F]{64}$'),
  state text not null default 'awaiting_signature' check (state in ('awaiting_signature','submitting','submitted','unknown','confirmed','failed','revoked')),
  provider_ref text,
  transaction_hash text,
  receipt_key text unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique(owner_id,idempotency_key),
  check ((payload->'review'->>'id')::uuid=id),
  check ((payload->'review'->>'ownerId')::uuid=owner_id),
  check ((payload->'review'->>'walletId')::uuid=wallet_id),
  check (payload->'review'->'terms'->>'kind' in ('transfer_collateral_to_owner','redeem_positions'))
);
create unique index gambo_wallet_action_claimed_digest on public.gambo_wallet_actions(wallet_id,signing_digest)
  where state not in ('awaiting_signature','revoked');
create index gambo_wallet_actions_recovery on public.gambo_wallet_actions(updated_at) where state in ('submitting','submitted','unknown');
alter table public.gambo_wallet_actions enable row level security;
revoke all on public.gambo_wallet_actions from public,anon,authenticated;
grant select,insert,update on public.gambo_wallet_actions to service_role;

create function public.gambo_store_wallet_action(p_id uuid,p_owner uuid,p_wallet uuid,p_key uuid,p_request jsonb,p_payload jsonb,p_digest text) returns jsonb
language plpgsql set search_path='' as $$
declare original public.gambo_wallet_actions; destination text; signer text;
begin
  select deposit_address,owner_eoa into destination,signer from public.gambo_wallets
    where id=p_wallet and owner_id=p_owner and chain_id=137 and signature_type=3 and provisioning_status='ready' for update;
  if not found or not exists(select 1 from public.gambo_wallet_owner_links where owner_id=p_owner and owner_eoa=signer) then
    raise exception 'Verified personal wallet required' using errcode='22023'; end if;
  select * into original from public.gambo_wallet_actions where owner_id=p_owner and idempotency_key=p_key;
  if found then
    if original.wallet_id<>p_wallet or original.request is distinct from p_request then raise exception 'Wallet action idempotency conflict' using errcode='22023'; end if;
    return to_jsonb(original);
  end if;
  if lower(p_payload->'review'->>'ownerEoa') is distinct from lower(signer)
    or lower(p_payload->'review'->>'depositWallet') is distinct from lower(destination)
    or lower(p_payload->'typedData'->'message'->>'wallet') is distinct from lower(destination)
    or lower(p_payload->'typedData'->'domain'->>'verifyingContract') is distinct from lower(destination)
    or p_payload->'typedData'->'domain'->>'chainId' is distinct from '137'
    or p_payload->'typedData'->>'primaryType' is distinct from 'Batch' then raise exception 'Wallet batch binding mismatch' using errcode='22023'; end if;
  insert into public.gambo_wallet_actions(id,owner_id,wallet_id,idempotency_key,request,payload,signing_digest,expires_at)
    values(p_id,p_owner,p_wallet,p_key,p_request,p_payload,p_digest,(p_payload->'review'->>'expiresAt')::timestamptz)
    returning * into original;
  return to_jsonb(original);
end;
$$;
create function public.gambo_claim_wallet_action(p_id uuid,p_owner uuid) returns boolean
language plpgsql set search_path='' as $$
declare wallet uuid; digest text; claimed uuid;
begin
  select wallet_id,signing_digest into wallet,digest from public.gambo_wallet_actions where id=p_id and owner_id=p_owner;
  if not found then return false; end if;
  -- Same wallet lock/order as BUY claims below. No buy/withdrawal overcommit race.
  perform 1 from public.gambo_wallets where id=wallet and owner_id=p_owner and chain_id=137 and signature_type=3 and provisioning_status='ready' for update;
  if not found or exists(select 1 from public.gambo_wallet_actions where wallet_id=wallet and state in ('submitting','submitted','unknown'))
    or exists(select 1 from public.gambo_wallet_actions where wallet_id=wallet and signing_digest=digest and state<>'awaiting_signature')
    or exists(select 1 from public.gambo_signing_challenges where wallet_id=wallet and state in ('submitting','submitted','unknown','partially_filled')) then return false; end if;
  update public.gambo_wallet_actions set state='submitting' where id=p_id and owner_id=p_owner
    and state='awaiting_signature' and expires_at>clock_timestamp() returning id into claimed;
  return claimed is not null;
exception when unique_violation then return false;
end;
$$;
create function public.gambo_revoke_wallet_action(p_id uuid,p_owner uuid) returns boolean
language plpgsql set search_path='' as $$
begin
  update public.gambo_wallet_actions set state='revoked' where id=p_id and owner_id=p_owner and state='awaiting_signature';
  return found or exists(select 1 from public.gambo_wallet_actions where id=p_id and owner_id=p_owner and state='revoked');
end;
$$;
create function public.gambo_finish_wallet_action(p_id uuid,p_owner uuid,p_state text,p_provider text,p_hash text,p_receipt text) returns void
language plpgsql set search_path='' as $$
begin
  update public.gambo_wallet_actions set state=p_state, provider_ref=coalesce(provider_ref,p_provider),
    transaction_hash=coalesce(transaction_hash,p_hash),receipt_key=coalesce(receipt_key,p_receipt)
    where id=p_id and owner_id=p_owner and state in ('submitting','submitted','unknown');
  if not found and not exists(select 1 from public.gambo_wallet_actions where id=p_id and owner_id=p_owner
    and state in ('confirmed','failed') and (p_provider is null or provider_ref=p_provider)
    and (p_hash is null or transaction_hash=p_hash) and (p_receipt is null or receipt_key=p_receipt)) then
    raise exception 'Wallet action requires reconciliation' using errcode='22023'; end if;
end;
$$;
create function public.gambo_freeze_wallet_action() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.id<>old.id or new.owner_id<>old.owner_id or new.wallet_id<>old.wallet_id or new.idempotency_key<>old.idempotency_key
    or new.request is distinct from old.request or new.payload is distinct from old.payload or new.signing_digest<>old.signing_digest
    or new.created_at<>old.created_at or new.expires_at<>old.expires_at then raise exception 'Wallet action terms are immutable' using errcode='55000'; end if;
  if (old.provider_ref is not null and new.provider_ref is distinct from old.provider_ref)
    or (old.transaction_hash is not null and new.transaction_hash is distinct from old.transaction_hash)
    or (old.receipt_key is not null and new.receipt_key is distinct from old.receipt_key) then raise exception 'Original provider/receipt identity is immutable' using errcode='55000'; end if;
  if not ((old.state='awaiting_signature' and new.state in ('submitting','revoked'))
    or (old.state in ('submitting','submitted','unknown') and new.state in ('submitted','unknown','confirmed','failed'))) then
    raise exception 'Invalid wallet action transition' using errcode='55000'; end if;
  if new.state='confirmed' and (new.provider_ref is null or new.transaction_hash is null or new.receipt_key is null) then
    raise exception 'Independent receipt evidence required' using errcode='55000'; end if;
  new.updated_at:=clock_timestamp();
  return new;
end;
$$;
create trigger gambo_wallet_action_immutable before update on public.gambo_wallet_actions for each row execute function public.gambo_freeze_wallet_action();

-- Extend existing draft-wide guard, without weakening current-revision or Basket restrictions.
create or replace function public.gambo_claim_signature(p_id uuid,p_owner uuid) returns boolean
language plpgsql set search_path='' as $$
declare draft_id uuid; revision_number integer; claimed uuid; wallet uuid;
begin
  select r.draft_id,r.revision,c.wallet_id into draft_id,revision_number,wallet from public.gambo_signing_challenges c
    join public.gambo_execution_quotes q on q.id=c.quote_id and q.owner_id=c.owner_id
    join public.gambo_buy_quotes b on b.id=q.review_quote_id and b.owner_id=q.owner_id
    join public.gambo_draft_revisions r on r.id=b.draft_revision_id and r.owner_id=b.owner_id
    where c.id=p_id and c.owner_id=p_owner and q.review_quote_id=q.id and b.payload->>'mode' in ('single','combo');
  if not found then return false; end if;
  perform 1 from public.gambo_wallets where id=wallet and owner_id=p_owner and chain_id=137 and signature_type=3 and provisioning_status='ready' for update;
  if not found or exists(select 1 from public.gambo_wallet_actions where wallet_id=wallet and state in ('submitting','submitted','unknown')) then return false; end if;
  perform 1 from public.gambo_drafts where id=draft_id and owner_id=p_owner and current_revision=revision_number for update;
  if not found or public.gambo_draft_purchase_state(p_owner,draft_id) is distinct from 'clear' then return false; end if;
  update public.gambo_signing_challenges set state='submitting'
    where id=p_id and owner_id=p_owner and state='awaiting_signature' and expires_at>clock_timestamp() returning id into claimed;
  return claimed is not null;
end;
$$;
revoke all on function public.gambo_store_wallet_action(uuid,uuid,uuid,uuid,jsonb,jsonb,text),
  public.gambo_claim_wallet_action(uuid,uuid),public.gambo_revoke_wallet_action(uuid,uuid),
  public.gambo_finish_wallet_action(uuid,uuid,text,text,text,text),public.gambo_freeze_wallet_action() from public,anon,authenticated;
grant execute on function public.gambo_store_wallet_action(uuid,uuid,uuid,uuid,jsonb,jsonb,text),
  public.gambo_claim_wallet_action(uuid,uuid),public.gambo_revoke_wallet_action(uuid,uuid),
  public.gambo_finish_wallet_action(uuid,uuid,text,text,text,text) to service_role;

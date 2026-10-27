-- Purpose-specific SELL journal. BUY reviews/signatures cannot authorize a sale.
create table public.gambo_sell_quotes (
  id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  wallet_id uuid not null references public.gambo_wallets(id),
  payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=131072),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  check(payload#>>'{quote,id}' is not distinct from id::text),
  check(payload#>>'{quote,ownerId}' is not distinct from owner_id::text),
  check(payload#>>'{quote,walletId}' is not distinct from wallet_id::text),
  check(payload#>>'{quote,purpose}' is not distinct from 'sell_owned_position'),
  check(payload#>>'{quote,maxDebitUnits}' is not distinct from '0'),
  check(payload#>>'{prepared,typedData,message,contents,side}' is not distinct from '1')
);
create trigger gambo_sell_quote_immutable before update or delete on public.gambo_sell_quotes
  for each row execute function public.gambo_freeze_execution_quote();
create table public.gambo_sell_operations (
  id uuid primary key,
  quote_id uuid not null unique references public.gambo_sell_quotes(id),
  owner_id uuid not null references public.gambo_users(id),
  wallet_id uuid not null references public.gambo_wallets(id),
  payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=131072),
  signing_digest text not null check(signing_digest~'^0x[0-9a-f]{64}$'),
  state text not null default 'awaiting_signature' check(state in ('awaiting_signature','submitting','submitted','unknown','partially_filled','filled','revoked')),
  result jsonb not null default '{}',
  recovery_attempts integer not null default 0 check(recovery_attempts between 0 and 8),
  recovery_lease uuid,
  next_reconcile_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check(payload#>>'{challenge,id}' is not distinct from id::text),
  check(payload#>>'{challenge,ownerId}' is not distinct from owner_id::text),
  check(payload#>>'{challenge,walletId}' is not distinct from wallet_id::text),
  check(payload#>>'{challenge,quote,id}' is not distinct from quote_id::text),
  check(payload#>>'{challenge,purpose}' is not distinct from 'sell_owned_position')
);
create unique index gambo_sell_claimed_digest on public.gambo_sell_operations(wallet_id,signing_digest) where state not in ('awaiting_signature','revoked');
create index gambo_sell_pending on public.gambo_sell_operations(wallet_id,next_reconcile_at) where state in ('submitting','submitted','unknown','partially_filled');
alter table public.gambo_sell_quotes enable row level security;
alter table public.gambo_sell_operations enable row level security;
revoke all on public.gambo_sell_quotes,public.gambo_sell_operations from public,anon,authenticated;
grant select,insert on public.gambo_sell_quotes to service_role;
grant select,insert,update on public.gambo_sell_operations to service_role;

create function public.gambo_freeze_sell_operation() returns trigger language plpgsql set search_path='' as $$
begin
  if new.id<>old.id or new.quote_id<>old.quote_id or new.owner_id<>old.owner_id or new.wallet_id<>old.wallet_id
    or new.payload is distinct from old.payload or new.signing_digest<>old.signing_digest
    or new.expires_at<>old.expires_at or new.created_at<>old.created_at then raise exception 'SELL terms are immutable' using errcode='55000'; end if;
  if not ((old.state='awaiting_signature' and new.state in ('submitting','revoked'))
    or (old.state in ('submitting','submitted','unknown','partially_filled') and new.state in ('submitting','submitted','unknown','partially_filled','filled'))) then
    raise exception 'Invalid SELL transition' using errcode='55000'; end if;
  if old.result->>'providerRef' is not null and (new.result->>'providerRef') is distinct from (old.result->>'providerRef') then
    raise exception 'Original SELL provider identity is immutable' using errcode='55000'; end if;
  new.updated_at:=clock_timestamp();return new;
end;
$$;
create trigger gambo_sell_operation_immutable before update on public.gambo_sell_operations
  for each row execute function public.gambo_freeze_sell_operation();

-- Call under the same owned wallet row lock in EVERY financial claim path.
create function public.gambo_wallet_has_pending(p_owner uuid,p_wallet uuid) returns boolean
language sql set search_path='' as $$
  select exists(select 1 from public.gambo_signing_challenges where owner_id=p_owner and wallet_id=p_wallet and state in ('submitting','submitted','unknown','partially_filled'))
    or exists(select 1 from public.gambo_wallet_actions where owner_id=p_owner and wallet_id=p_wallet and state in ('submitting','submitted','unknown'))
    or exists(select 1 from public.gambo_sell_operations where owner_id=p_owner and wallet_id=p_wallet and state in ('submitting','submitted','unknown','partially_filled'));
$$;
create function public.gambo_claim_sell(p_id uuid,p_owner uuid) returns boolean language plpgsql set search_path='' as $$
declare wallet uuid; digest text; claimed uuid;
begin
  select wallet_id,signing_digest into wallet,digest from public.gambo_sell_operations where id=p_id and owner_id=p_owner;
  if not found then return false; end if;
  perform 1 from public.gambo_wallets where id=wallet and owner_id=p_owner and chain_id=137 and signature_type=3 and provisioning_status='ready' for no key update;
  if not found or public.gambo_wallet_has_pending(p_owner,wallet)
    or exists(select 1 from public.gambo_sell_operations where wallet_id=wallet and signing_digest=digest and state<>'awaiting_signature') then return false; end if;
  update public.gambo_sell_operations set state='submitting',next_reconcile_at=clock_timestamp()+interval '30 seconds'
    where id=p_id and owner_id=p_owner and state='awaiting_signature' and expires_at>clock_timestamp() returning id into claimed;
  return claimed is not null;
exception when unique_violation then return false;
end;
$$;
create function public.gambo_finish_sell(p_id uuid,p_owner uuid,p_state text,p_result jsonb) returns void language plpgsql set search_path='' as $$
begin
  if p_state not in ('submitted','unknown') or p_result is null or jsonb_typeof(p_result)<>'object' or octet_length(p_result::text)>65536 then raise exception 'Invalid SELL result'; end if;
  update public.gambo_sell_operations set state=p_state,result=p_result,next_reconcile_at=clock_timestamp()+interval '30 seconds'
    where id=p_id and owner_id=p_owner and state='submitting' and recovery_lease is null;
  if not found then raise exception 'Original SELL requires reconciliation'; end if;
end;
$$;
create function public.gambo_revoke_sell(p_id uuid,p_owner uuid) returns boolean language plpgsql set search_path='' as $$
begin
  update public.gambo_sell_operations set state='revoked' where id=p_id and owner_id=p_owner and state='awaiting_signature';
  return found or exists(select 1 from public.gambo_sell_operations where id=p_id and owner_id=p_owner and state='revoked');
end;
$$;
create function public.gambo_lease_sell_recovery(p_limit integer) returns setof public.gambo_sell_operations language plpgsql set search_path='' as $$
begin
  if p_limit is null or p_limit<1 or p_limit>5 then raise exception 'Invalid SELL recovery bound'; end if;
  return query with due as (
    select id from public.gambo_sell_operations where state in ('submitting','submitted','unknown','partially_filled')
      and recovery_attempts<8 and next_reconcile_at<=clock_timestamp() and updated_at<=clock_timestamp()-interval '30 seconds'
      order by next_reconcile_at,id limit p_limit for update skip locked
  ) update public.gambo_sell_operations op set recovery_lease=gen_random_uuid(),recovery_attempts=op.recovery_attempts+1,next_reconcile_at=clock_timestamp()+interval '2 minutes'
    from due where op.id=due.id returning op.*;
end;
$$;
create function public.gambo_reconcile_sell(p_id uuid,p_owner uuid,p_lease uuid,p_state text,p_result jsonb) returns boolean language plpgsql set search_path='' as $$
begin
  if p_state not in ('submitted','unknown','partially_filled','filled') or p_result is null or jsonb_typeof(p_result)<>'object' or octet_length(p_result::text)>131072 then raise exception 'Invalid SELL recovery result'; end if;
  update public.gambo_sell_operations set state=p_state,result=p_result,recovery_lease=null,
    next_reconcile_at=clock_timestamp()+(interval '30 seconds'*power(2,recovery_attempts))
    where id=p_id and owner_id=p_owner and recovery_lease=p_lease and state in ('submitting','submitted','unknown','partially_filled');
  return found;
end;
$$;

-- Preserve draft/current-revision/standalone-BUY constraints, adding wallet-wide
-- exclusion across purposes and drafts, never replacing one unknown operation.
create or replace function public.gambo_claim_signature(p_id uuid,p_owner uuid) returns boolean language plpgsql set search_path='' as $$
declare draft_id uuid; revision_number integer; claimed uuid; wallet uuid;
begin
  select r.draft_id,r.revision,c.wallet_id into draft_id,revision_number,wallet from public.gambo_signing_challenges c
    join public.gambo_execution_quotes q on q.id=c.quote_id and q.owner_id=c.owner_id
    join public.gambo_buy_quotes b on b.id=q.review_quote_id and b.owner_id=q.owner_id
    join public.gambo_draft_revisions r on r.id=b.draft_revision_id and r.owner_id=b.owner_id
    where c.id=p_id and c.owner_id=p_owner and q.review_quote_id=q.id and b.payload->>'mode' in ('single','combo');
  if not found then return false; end if;
  perform 1 from public.gambo_wallets where id=wallet and owner_id=p_owner and chain_id=137 and signature_type=3 and provisioning_status='ready' for no key update;
  if not found or public.gambo_wallet_has_pending(p_owner,wallet) then return false; end if;
  perform 1 from public.gambo_drafts where id=draft_id and owner_id=p_owner and current_revision=revision_number for update;
  if not found or public.gambo_draft_purchase_state(p_owner,draft_id) is distinct from 'clear' then return false; end if;
  update public.gambo_signing_challenges set state='submitting' where id=p_id and owner_id=p_owner and state='awaiting_signature' and expires_at>clock_timestamp() returning id into claimed;
  return claimed is not null;
end;
$$;
create or replace function public.gambo_claim_wallet_action(p_id uuid,p_owner uuid) returns boolean language plpgsql set search_path='' as $$
declare wallet uuid; digest text; claimed uuid;
begin
  select wallet_id,signing_digest into wallet,digest from public.gambo_wallet_actions where id=p_id and owner_id=p_owner;
  if not found then return false; end if;
  perform 1 from public.gambo_wallets where id=wallet and owner_id=p_owner and chain_id=137 and signature_type=3 and provisioning_status='ready' for no key update;
  if not found or public.gambo_wallet_has_pending(p_owner,wallet)
    or exists(select 1 from public.gambo_wallet_actions where wallet_id=wallet and signing_digest=digest and state<>'awaiting_signature') then return false; end if;
  update public.gambo_wallet_actions set state='submitting' where id=p_id and owner_id=p_owner and state='awaiting_signature' and expires_at>clock_timestamp() returning id into claimed;
  return claimed is not null;
exception when unique_violation then return false;
end;
$$;
revoke all on function public.gambo_freeze_sell_operation(),public.gambo_wallet_has_pending(uuid,uuid),public.gambo_claim_sell(uuid,uuid),
  public.gambo_finish_sell(uuid,uuid,text,jsonb),public.gambo_revoke_sell(uuid,uuid),public.gambo_lease_sell_recovery(integer),
  public.gambo_reconcile_sell(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.gambo_wallet_has_pending(uuid,uuid),public.gambo_claim_sell(uuid,uuid),public.gambo_finish_sell(uuid,uuid,text,jsonb),
  public.gambo_revoke_sell(uuid,uuid),public.gambo_lease_sell_recovery(integer),public.gambo_reconcile_sell(uuid,uuid,uuid,text,jsonb) to service_role;

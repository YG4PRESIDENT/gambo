-- Personal, owner-reviewed, nonreplacement provisioning. No customer signer key.
create table public.gambo_wallet_provisioning(wallet_id uuid primary key references public.gambo_wallets(id),owner_id uuid not null references public.gambo_users(id),owner_did text not null,allowance_units text not null check(allowance_units~'^[1-9][0-9]*$'),state text not null default 'UNPROVISIONED' check(state in ('UNPROVISIONED','DEPLOYED','APPROVED','READY')),verified_at timestamptz);
create table public.gambo_wallet_provision_steps(id uuid primary key,owner_id uuid not null,wallet_id uuid not null references public.gambo_wallet_provisioning(wallet_id),phase text not null check(phase in ('DEPLOY','APPROVALS','CREDENTIALS')),idempotency_key uuid not null,payload jsonb not null,state text not null default 'awaiting_authorization' check(state in ('awaiting_authorization','submitting','submitted','unknown','verified','revoked')),recovery_attempts integer not null default 0 check(recovery_attempts between 0 and 8),recovery_lease uuid,next_reconcile_at timestamptz not null default now(),provider_ref text,transaction_hash text,auth_ciphertext text,evidence jsonb,expires_at timestamptz not null,created_at timestamptz not null default now(),unique(owner_id,idempotency_key),check(octet_length(payload::text)<65536));
create unique index gambo_one_provision_phase on public.gambo_wallet_provision_steps(wallet_id,phase) where state in ('awaiting_authorization','submitting','submitted','unknown');
create table public.gambo_wallet_setup_assessments(id uuid primary key,owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),payload jsonb not null,checked_at timestamptz not null,expires_at timestamptz not null,check(octet_length(payload::text)<32000));
create trigger gambo_wallet_setup_assessment_immutable before update or delete on public.gambo_wallet_setup_assessments for each row execute function public.gambo_freeze_execution_quote();
alter table public.gambo_wallet_provisioning enable row level security;
alter table public.gambo_wallet_provision_steps enable row level security;
alter table public.gambo_wallet_setup_assessments enable row level security;
revoke all on public.gambo_wallet_provisioning,public.gambo_wallet_provision_steps,public.gambo_wallet_setup_assessments from public,anon,authenticated,service_role;
grant select on public.gambo_wallet_provisioning,public.gambo_wallet_provision_steps,public.gambo_wallet_setup_assessments to service_role;
grant select,insert on public.gambo_wallet_setup_assessments to gambo_policy_issuer;
create policy gambo_setup_issuer_write on public.gambo_wallet_setup_assessments for insert to gambo_policy_issuer with check(true);
create policy gambo_setup_issuer_read on public.gambo_wallet_setup_assessments for select to gambo_policy_issuer using(true);

create function public.gambo_begin_wallet_provision(p_owner uuid,p_did text,p_eoa text,p_wallet uuid,p_deposit text,p_cap text,p_renew boolean default false) returns uuid language plpgsql security definer set search_path='' as $$
declare w public.gambo_wallets;p public.gambo_wallet_provisioning;
begin
 if not exists(select 1 from public.gambo_users where id=p_owner and privy_did=p_did) or not exists(select 1 from public.gambo_wallet_owner_links where owner_id=p_owner and owner_eoa=p_eoa) then raise exception 'Existing verified personal EOA ownership required';end if;
 if p_cap !~ '^[1-9][0-9]*$' or p_cap::numeric>=115792089237316195423570985008687907853269984665640564039457584007913129639935 then raise exception 'Finite bounded allowance required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text||':personal-wallet',0));
 select * into w from public.gambo_wallets where owner_id=p_owner and chain_id=137 and owner_eoa=p_eoa for no key update;
 if not found then
  if exists(select 1 from public.gambo_wallets where owner_id=p_owner and chain_id=137) then raise exception 'Recover original wallet; no replacement permitted';end if;
  insert into public.gambo_wallets(id,owner_id,chain_id,owner_eoa,deposit_address) values(p_wallet,p_owner,137,p_eoa,p_deposit) returning * into w;
 elsif w.deposit_address<>p_deposit then raise exception 'Original Deposit Wallet candidate changed';end if;
 select * into p from public.gambo_wallet_provisioning where wallet_id=w.id;
 if found then
  if p.owner_id<>p_owner or p.owner_did<>p_did then raise exception 'Original setup owner changed';end if;
  if p.state='READY' and not p_renew then return w.id;end if; -- Status only; no silent cap change.
  if p_renew and p.state='READY' then
   if public.gambo_wallet_has_pending(p_owner,w.id) then raise exception 'Reconcile original pending operations before a fresh bounded approval review';end if;
   update public.gambo_wallet_provisioning set state='DEPLOYED',allowance_units=p_cap,verified_at=null where wallet_id=w.id;
   update public.gambo_wallets set provisioning_status='deployed' where id=w.id;
  elsif p.allowance_units<>p_cap then
   if p.state='UNPROVISIONED' and not exists(select 1 from public.gambo_wallet_provision_steps where wallet_id=w.id) then update public.gambo_wallet_provisioning set allowance_units=p_cap where wallet_id=w.id;
   else raise exception 'Original setup allowance changed; use an explicit fresh renewal only after READY';end if;
  end if;return w.id;
 end if;
 insert into public.gambo_wallet_provisioning(wallet_id,owner_id,owner_did,allowance_units) values(w.id,p_owner,p_did,p_cap);return w.id;
end $$;
create function public.gambo_store_provision_step(p_owner uuid,p_id uuid,p_key uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb:=p_payload->'review';w uuid:=(r->>'walletId')::uuid;p public.gambo_wallet_provisioning;old public.gambo_wallet_provision_steps;expected text;
begin
 perform 1 from public.gambo_wallets where id=w and owner_id=p_owner for no key update;if not found then raise exception 'Owned original wallet required';end if;
 select * into p from public.gambo_wallet_provisioning where wallet_id=w and owner_id=p_owner;
 if not found or r->>'ownerId'<>p_owner::text or r->>'ownerDid'<>p.owner_did or r->>'id'<>p_id::text or r->>'allowanceUnits'<>p.allowance_units then raise exception 'Original setup identity changed';end if;
 select * into old from public.gambo_wallet_provision_steps where owner_id=p_owner and idempotency_key=p_key;
 if found then if old.wallet_id<>w or old.phase<>r->>'phase' then raise exception 'Original setup idempotency conflict';end if;return to_jsonb(old);end if;
 expected:=case p.state when 'UNPROVISIONED' then 'DEPLOY' when 'DEPLOYED' then 'APPROVALS' when 'APPROVED' then 'CREDENTIALS' else null end;
 if expected is null or r->>'phase'<>expected then raise exception 'Provisioning milestone changed';end if;
 select * into old from public.gambo_wallet_provision_steps where wallet_id=w and phase=expected and state in ('awaiting_authorization','submitting','submitted','unknown');if found then return to_jsonb(old);end if;
 if exists(select 1 from public.gambo_wallet_provision_steps where wallet_id=w and phase='APPROVALS' and state='revoked' and (payload->'typedData'->'message'->>'deadline')::numeric*1000>extract(epoch from clock_timestamp())*1000) then raise exception 'Original revoked signature deadline has not passed';end if;
 if public.gambo_wallet_has_pending(p_owner,w) then raise exception 'Original wallet has pending money operations';end if;
 insert into public.gambo_wallet_provision_steps(id,owner_id,wallet_id,phase,idempotency_key,payload,expires_at) values(p_id,p_owner,w,expected,p_key,p_payload,(r->>'expiresAt')::timestamptz) returning * into old;return to_jsonb(old);
end $$;
create function public.gambo_claim_provision_step(p_id uuid,p_owner uuid,p_auth_ciphertext text default null) returns boolean language plpgsql security definer set search_path='' as $$
declare s public.gambo_wallet_provision_steps;w uuid;
begin
 select wallet_id into w from public.gambo_wallet_provision_steps where id=p_id and owner_id=p_owner;if not found then return false;end if;
 perform 1 from public.gambo_wallets where id=w and owner_id=p_owner for no key update;
 select * into s from public.gambo_wallet_provision_steps where id=p_id and owner_id=p_owner for update;
 if s.state<>'awaiting_authorization' or s.expires_at<=clock_timestamp() or public.gambo_wallet_has_pending(p_owner,w) then return false;end if;
 if s.phase='CREDENTIALS' and coalesce(p_auth_ciphertext,'')!~ '^ps1\.' then raise exception 'Encrypted original credential-purpose signature required';end if;
 update public.gambo_wallet_provision_steps set state='submitting',auth_ciphertext=p_auth_ciphertext where id=p_id;return true;
end $$;
create function public.gambo_record_provision_submission(p_id uuid,p_owner uuid,p_provider text,p_hash text,p_unknown boolean) returns boolean language plpgsql security definer set search_path='' as $$
declare s public.gambo_wallet_provision_steps;
begin
 select * into s from public.gambo_wallet_provision_steps where id=p_id and owner_id=p_owner for update;if not found or s.state not in ('submitting','submitted','unknown') then return false;end if;
 if s.provider_ref is not null and p_provider is distinct from s.provider_ref then raise exception 'Original provisioning provider identity is immutable';end if;
 if s.transaction_hash is not null and p_hash is distinct from s.transaction_hash then raise exception 'Original provisioning transaction is immutable';end if;
 update public.gambo_wallet_provision_steps set state=case when p_unknown then 'unknown' else 'submitted' end,provider_ref=coalesce(provider_ref,p_provider),transaction_hash=coalesce(transaction_hash,p_hash) where id=p_id;return true;
end $$;
create function public.gambo_store_provision_credentials(p_id uuid,p_owner uuid,p_ciphertext text) returns text language plpgsql security definer set search_path='' as $$
declare s public.gambo_wallet_provision_steps;cipher text;
begin
 select * into s from public.gambo_wallet_provision_steps where id=p_id and owner_id=p_owner and phase='CREDENTIALS' and state in ('submitting','submitted','unknown');
 if not found or coalesce(p_ciphertext,'') !~ '^v2\.' then raise exception 'Original encrypted credential step required';end if;
 select venue_credentials_ciphertext into cipher from public.gambo_wallets where id=s.wallet_id and owner_id=p_owner for no key update;
 perform 1 from public.gambo_wallet_provision_steps where id=p_id and owner_id=p_owner for update;
 if cipher is null then update public.gambo_wallets set venue_credentials_ciphertext=p_ciphertext where id=s.wallet_id and owner_id=p_owner;cipher:=p_ciphertext;end if;
 return cipher;
end $$;
create function public.gambo_complete_provision_step(p_id uuid,p_owner uuid,p_evidence jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare s public.gambo_wallet_provision_steps;w public.gambo_wallets;next text;
begin
 select * into s from public.gambo_wallet_provision_steps where id=p_id and owner_id=p_owner;if not found then return false;end if;
 select * into w from public.gambo_wallets where id=s.wallet_id and owner_id=p_owner for no key update;
 select * into s from public.gambo_wallet_provision_steps where id=p_id and owner_id=p_owner for update;
 if s.state='verified' then return true;end if;
 if s.state not in ('submitting','submitted','unknown') then return false;end if;
 if p_evidence->>'chainId' is distinct from '137' or lower(p_evidence->>'wallet') is distinct from w.deposit_address or p_evidence->>'finalized' is distinct from 'true' or coalesce(p_evidence->>'codeHash','') !~ '^0x[0-9a-fA-F]{64}$' or coalesce(p_evidence->>'blockHash','') !~ '^0x[0-9a-fA-F]{64}$' or coalesce(p_evidence->>'blockNumber','') !~ '^[0-9]+$' then raise exception 'Canonical owned finalized setup proof required';end if;
 if s.phase='DEPLOY' then
  if p_evidence->>'deployed' is distinct from 'true' then raise exception 'Actual deployment proof required';end if;next:='DEPLOYED';
 elsif s.phase='APPROVALS' then
  if p_evidence->>'approvalsVerified' is distinct from 'true' or p_evidence->>'nonceConsumed' is distinct from 'true' or p_evidence->>'allowanceUnits' is distinct from s.payload->'review'->>'allowanceUnits' then raise exception 'Actual exact bounded approval and original nonce proof required';end if;next:='APPROVED';
 else
  if p_evidence->>'l2Authenticated' is distinct from 'true' or p_evidence->>'balanceAllowanceRefreshed' is distinct from 'true' or p_evidence->>'approvalsVerified' is distinct from 'true' or w.venue_credentials_ciphertext is null then raise exception 'Verified credentials, approvals and allowance refresh required';end if;next:='READY';
 end if;
 update public.gambo_wallet_provision_steps set state='verified',evidence=p_evidence where id=p_id;
 update public.gambo_wallet_provisioning set state=next,verified_at=clock_timestamp() where wallet_id=s.wallet_id and owner_id=p_owner;
 update public.gambo_wallets set provisioning_status=case when next='READY' then 'ready' else 'deployed' end where id=s.wallet_id and owner_id=p_owner;return true;
end $$;
create function public.gambo_revoke_provision_step(p_id uuid,p_owner uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin update public.gambo_wallet_provision_steps set state='revoked' where id=p_id and owner_id=p_owner and state='awaiting_authorization';return found;end $$;
create function public.gambo_lease_provision_recovery(p_limit integer) returns table(operation_id uuid,owner_id uuid,lease uuid) language plpgsql security definer set search_path='' as $$
begin
 if p_limit is null or p_limit not between 1 and 5 then raise exception 'Bounded original setup recovery required';end if;
 return query with due as(select s.id from public.gambo_wallet_provision_steps s where s.state in ('submitting','submitted','unknown') and s.recovery_attempts<8 and s.next_reconcile_at<=clock_timestamp() order by s.next_reconcile_at,s.id limit p_limit for update skip locked)
 update public.gambo_wallet_provision_steps s set recovery_attempts=s.recovery_attempts+1,recovery_lease=gen_random_uuid(),next_reconcile_at=clock_timestamp()+interval '2 minutes' from due d where s.id=d.id returning s.id,s.owner_id,s.recovery_lease;
end $$;
create function public.gambo_finish_provision_recovery(p_id uuid,p_owner uuid,p_lease uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin update public.gambo_wallet_provision_steps set recovery_lease=null,next_reconcile_at=clock_timestamp()+interval '30 seconds'*power(2,recovery_attempts) where id=p_id and owner_id=p_owner and recovery_lease=p_lease;return found;end $$;
revoke all on function public.gambo_lease_provision_recovery(integer),public.gambo_finish_provision_recovery(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.gambo_lease_provision_recovery(integer),public.gambo_finish_provision_recovery(uuid,uuid,uuid) to service_role;

-- Keep the existing function OID: every BUY/SELL/wallet claim retains the same
-- wallet-wide lock/exclusion and also observes an original provisioning attempt.
create or replace function public.gambo_wallet_has_pending(p_owner uuid,p_wallet uuid) returns boolean language sql set search_path='' as $$
 select exists(select 1 from public.gambo_signing_challenges where owner_id=p_owner and wallet_id=p_wallet and state in ('submitting','submitted','unknown','partially_filled'))
 or exists(select 1 from public.gambo_wallet_actions where owner_id=p_owner and wallet_id=p_wallet and state in ('submitting','submitted','unknown'))
 or exists(select 1 from public.gambo_sell_operations where owner_id=p_owner and wallet_id=p_wallet and state in ('submitting','submitted','unknown','partially_filled'))
 or exists(select 1 from public.gambo_wallet_provision_steps where owner_id=p_owner and wallet_id=p_wallet and state in ('submitting','submitted','unknown'));
$$;
revoke all on function public.gambo_begin_wallet_provision(uuid,text,text,uuid,text,text,boolean),public.gambo_store_provision_step(uuid,uuid,uuid,jsonb),public.gambo_claim_provision_step(uuid,uuid,text),public.gambo_record_provision_submission(uuid,uuid,text,text,boolean),public.gambo_store_provision_credentials(uuid,uuid,text),public.gambo_complete_provision_step(uuid,uuid,jsonb),public.gambo_revoke_provision_step(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gambo_begin_wallet_provision(uuid,text,text,uuid,text,text,boolean),public.gambo_store_provision_step(uuid,uuid,uuid,jsonb),public.gambo_claim_provision_step(uuid,uuid,text),public.gambo_record_provision_submission(uuid,uuid,text,text,boolean),public.gambo_store_provision_credentials(uuid,uuid,text),public.gambo_complete_provision_step(uuid,uuid,jsonb),public.gambo_revoke_provision_step(uuid,uuid) to service_role;

-- Independently issued provider/customer/operator/deployment facts, NOT env approval flags.
-- The application role reads but cannot issue or alter them. Provision a trusted
-- issuer separately, only after actual provider integration/acceptance. No seed allows.
create table public.gambo_financial_assessments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.gambo_users(id),
  action text not null check(action in ('read','open','close','withdraw')),
  payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=8192),
  checked_at timestamptz not null,
  expires_at timestamptz not null,
  check(payload->>'ownerId' is not distinct from owner_id::text),
  check(payload->>'action' is not distinct from action),
  check(expires_at>checked_at and expires_at<=checked_at+interval '5 minutes')
);
create index gambo_financial_assessments_owner on public.gambo_financial_assessments(owner_id,action,checked_at desc);
alter table public.gambo_financial_assessments enable row level security;
revoke all on public.gambo_financial_assessments from public,anon,authenticated,service_role;
grant select on public.gambo_financial_assessments to service_role;

-- Canonical Combo source/RFQ evidence is kept server-side before public review.
create table public.gambo_combo_quote_evidence (
  quote_id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  wallet_id uuid not null references public.gambo_wallets(id),
  payload jsonb not null check(jsonb_typeof(payload)='object' and octet_length(payload::text)<=262144),
  created_at timestamptz not null default clock_timestamp(),
  check(payload->>'quoteId' is not distinct from quote_id::text),
  check(payload->>'ownerId' is not distinct from owner_id::text),
  check(payload->>'walletId' is not distinct from wallet_id::text)
);
alter table public.gambo_combo_quote_evidence enable row level security;
revoke all on public.gambo_combo_quote_evidence from public,anon,authenticated;
grant select,insert on public.gambo_combo_quote_evidence to service_role;
create trigger gambo_combo_evidence_immutable before update or delete on public.gambo_combo_quote_evidence
  for each row execute function public.gambo_freeze_execution_quote();

-- Separate lease metadata: acquiring a READ lease never changes the signed wallet
-- batch, financial state or permission to submit it. Crashes permit another READ.
create table public.gambo_wallet_recovery_jobs (
  operation_id uuid primary key references public.gambo_wallet_actions(id),
  owner_id uuid not null references public.gambo_users(id),
  attempts integer not null default 0 check(attempts between 0 and 8),
  lease uuid,
  next_at timestamptz not null default clock_timestamp()
);
alter table public.gambo_wallet_recovery_jobs enable row level security;
revoke all on public.gambo_wallet_recovery_jobs from public,anon,authenticated;
grant select,insert,update on public.gambo_wallet_recovery_jobs to service_role;
create function public.gambo_queue_wallet_recovery() returns trigger language plpgsql set search_path='' as $$
begin
  insert into public.gambo_wallet_recovery_jobs(operation_id,owner_id) values(new.id,new.owner_id);
  return new;
end;
$$;
create trigger gambo_queue_wallet_recovery after insert on public.gambo_wallet_actions
  for each row execute function public.gambo_queue_wallet_recovery();
insert into public.gambo_wallet_recovery_jobs(operation_id,owner_id) select id,owner_id from public.gambo_wallet_actions;
create function public.gambo_lease_wallet_recovery(p_limit integer) returns setof public.gambo_wallet_recovery_jobs
language plpgsql set search_path='' as $$
begin
  if p_limit is null or p_limit<1 or p_limit>5 then raise exception 'Invalid recovery bound'; end if;
  return query with due as (
    select j.operation_id from public.gambo_wallet_recovery_jobs j
      join public.gambo_wallet_actions a on a.id=j.operation_id and a.owner_id=j.owner_id
      where a.state in ('submitting','submitted','unknown') and j.attempts<8 and j.next_at<=clock_timestamp()
        and a.updated_at<=clock_timestamp()-interval '30 seconds'
      order by j.next_at,j.operation_id limit p_limit for update of j skip locked
  ) update public.gambo_wallet_recovery_jobs j set lease=gen_random_uuid(),attempts=j.attempts+1,next_at=clock_timestamp()+interval '2 minutes'
    from due where j.operation_id=due.operation_id returning j.*;
end;
$$;
create function public.gambo_finish_wallet_recovery(p_id uuid,p_owner uuid,p_lease uuid) returns boolean
language plpgsql set search_path='' as $$
begin
  update public.gambo_wallet_recovery_jobs set lease=null,next_at=clock_timestamp()+(interval '30 seconds'*power(2,attempts))
    where operation_id=p_id and owner_id=p_owner and lease=p_lease;
  return found;
end;
$$;
revoke all on function public.gambo_queue_wallet_recovery(),public.gambo_lease_wallet_recovery(integer),
  public.gambo_finish_wallet_recovery(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.gambo_queue_wallet_recovery(),public.gambo_lease_wallet_recovery(integer),
  public.gambo_finish_wallet_recovery(uuid,uuid,uuid) to service_role;

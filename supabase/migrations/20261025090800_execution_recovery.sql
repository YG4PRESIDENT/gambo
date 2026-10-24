-- Personal BUY challenge is also the durable execution operation. No second claim or fresh nonce.
alter table public.gambo_signing_challenges drop constraint gambo_signing_challenges_state_check;
alter table public.gambo_signing_challenges add constraint gambo_signing_challenges_state_check
  check (state in ('awaiting_signature','submitting','submitted','unknown','partially_filled','filled','failed','canceled'));
alter table public.gambo_signing_challenges
  add column updated_at timestamptz not null default now(),
  add column recovery_attempts integer not null default 0 check (recovery_attempts between 0 and 8),
  add column recovery_lease uuid,
  add column next_reconcile_at timestamptz not null default now();
create index gambo_execution_recovery_due on public.gambo_signing_challenges(next_reconcile_at)
  where state in ('submitting','submitted','unknown','partially_filled') and recovery_attempts < 8;

-- Auditable state/result history, not a balance or a separate source of financial ownership.
create table public.gambo_execution_events (
  sequence bigint generated always as identity primary key,
  operation_id uuid not null references public.gambo_signing_challenges(id),
  owner_id uuid not null references public.gambo_users(id),
  state text not null,
  result jsonb,
  created_at timestamptz not null default now()
);
alter table public.gambo_execution_events enable row level security;
revoke all on public.gambo_execution_events from public, anon, authenticated;
grant select, insert on public.gambo_execution_events to service_role;
grant usage on sequence public.gambo_execution_events_sequence_seq to service_role;

create or replace function public.gambo_freeze_signing_payload() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.payload is distinct from old.payload or new.owner_id <> old.owner_id or new.wallet_id <> old.wallet_id
    or new.id <> old.id or new.quote_id <> old.quote_id or new.expires_at <> old.expires_at or new.created_at <> old.created_at then
    raise exception 'Signing payload and ownership are immutable' using errcode = '55000';
  end if;
  if not (
    (old.state = 'awaiting_signature' and new.state = 'submitting') or
    (old.state = 'submitting' and new.state in ('submitting','submitted','unknown','partially_filled','filled','failed','canceled')) or
    (old.state in ('submitted','unknown') and new.state in ('submitted','unknown','partially_filled','filled','failed','canceled')) or
    (old.state = 'partially_filled' and new.state in ('partially_filled','filled','canceled'))
  ) then raise exception 'Invalid signing state transition' using errcode = '55000'; end if;
  new.updated_at := now();
  if old.state = 'awaiting_signature' then new.next_reconcile_at := now() + interval '1 minute'; end if;
  return new;
end;
$$;

create function public.gambo_append_execution_event() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.gambo_execution_events(operation_id,owner_id,state,result) values (new.id,new.owner_id,new.state,new.result);
  elsif new.state is distinct from old.state or new.result is distinct from old.result then
    insert into public.gambo_execution_events(operation_id,owner_id,state,result) values (new.id,new.owner_id,new.state,new.result);
  end if;
  return new;
end;
$$;
create trigger gambo_execution_journal after insert or update on public.gambo_signing_challenges
  for each row execute function public.gambo_append_execution_event();
-- Preserve the latest durable state of pre-migration operations without inventing historical events.
insert into public.gambo_execution_events(operation_id,owner_id,state,result)
  select id,owner_id,state,result from public.gambo_signing_challenges;

-- Quote bytes are signing-sensitive and cannot be edited under an existing quote ID.
create function public.gambo_freeze_execution_quote() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'Executable quotes are immutable' using errcode = '55000'; end;
$$;
create trigger gambo_execution_quote_guard before update or delete on public.gambo_execution_quotes
  for each row execute function public.gambo_freeze_execution_quote();

create or replace function public.gambo_finish_signature(p_id uuid,p_owner uuid,p_state text,p_result jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  if p_state is null or p_state not in ('submitted','unknown','failed') or p_result is null or jsonb_typeof(p_result) <> 'object'
    or octet_length(p_result::text) > 524288 then raise exception 'Invalid submission result'; end if;
  update public.gambo_signing_challenges set state=p_state,result=p_result,next_reconcile_at=now()+interval '30 seconds'
    where id=p_id and owner_id=p_owner and state='submitting' and recovery_lease is null;
  if not found then raise exception 'Submission is not claimed or requires reconciliation'; end if;
end;
$$;

-- Invoker/service-only bounded scheduler lease. SKIP LOCKED prevents concurrent recovery jobs
-- from observing a lease as permission to buy; a crashed lease is eligible only for another READ.
create function public.gambo_lease_execution_recovery(p_limit integer) returns setof public.gambo_signing_challenges
language plpgsql set search_path = '' as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 5 then raise exception 'Invalid recovery bound'; end if;
  return query
    with due as (
      select id from public.gambo_signing_challenges
      where state in ('submitting','submitted','unknown','partially_filled') and recovery_attempts < 8
        and next_reconcile_at <= now() and updated_at <= now()-interval '30 seconds'
      order by next_reconcile_at,id limit p_limit for update skip locked
    )
    update public.gambo_signing_challenges c
      set recovery_lease=gen_random_uuid(),recovery_attempts=c.recovery_attempts+1,next_reconcile_at=now()+interval '2 minutes'
      from due where c.id=due.id returning c.*;
end;
$$;
create function public.gambo_reconcile_execution(p_id uuid,p_owner uuid,p_lease uuid,p_state text,p_result jsonb) returns boolean
language plpgsql set search_path = '' as $$
begin
  if p_state is null or p_state not in ('submitted','unknown','partially_filled','filled','failed','canceled')
    or p_result is null or jsonb_typeof(p_result) <> 'object' or octet_length(p_result::text) > 524288 then raise exception 'Invalid recovery result'; end if;
  update public.gambo_signing_challenges
    set state=p_state,result=p_result,recovery_lease=null,
      next_reconcile_at=now()+(interval '30 seconds' * power(2, recovery_attempts))
    where id=p_id and owner_id=p_owner and recovery_lease=p_lease
      and state in ('submitting','submitted','unknown','partially_filled');
  return found;
end;
$$;

grant update(updated_at,recovery_attempts,recovery_lease,next_reconcile_at) on public.gambo_signing_challenges to service_role;
revoke all on function public.gambo_append_execution_event(),public.gambo_freeze_execution_quote(),
  public.gambo_lease_execution_recovery(integer),public.gambo_reconcile_execution(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.gambo_append_execution_event(),public.gambo_lease_execution_recovery(integer),
  public.gambo_reconcile_execution(uuid,uuid,uuid,text,jsonb) to service_role;

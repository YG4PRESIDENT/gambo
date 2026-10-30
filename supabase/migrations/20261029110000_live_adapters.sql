-- Live compute credits are separate from wagering collateral and every Sandbox table.
alter table public.gambo_users add column fuel_balance integer not null default 5 check(fuel_balance between 0 and 1000000);
revoke insert on public.gambo_users from service_role;
grant insert(id,privy_did) on public.gambo_users to service_role;
create table public.gambo_fuel_purchases (
  id uuid primary key, owner_id uuid not null references public.gambo_users(id), review jsonb not null,
  state text not null default 'prepared' check(state in ('prepared','wallet_pending','confirmed','failed','revoked')),
  transaction_hash text unique check(transaction_hash ~ '^0x[0-9a-f]{64}$'), created_at timestamptz not null default now(),
  check(review->>'id'=id::text and review->>'ownerId'=owner_id::text and octet_length(review::text)<8192)
);
create unique index gambo_fuel_one_pending on public.gambo_fuel_purchases(owner_id) where state in ('prepared','wallet_pending');
create unique index gambo_fuel_nonce on public.gambo_fuel_purchases((lower(review->>'ownerEoa')),(review->>'nonce')) where state in ('prepared','wallet_pending');
create table public.gambo_fuel_receipts (
  purchase_id uuid primary key references public.gambo_fuel_purchases(id), owner_id uuid not null references public.gambo_users(id),
  chain_id integer not null check(chain_id=137), transaction_hash text not null, log_index integer not null check(log_index>=0),
  evidence jsonb not null, created_at timestamptz not null default now(), unique(chain_id,transaction_hash,log_index)
);
create table public.gambo_fuel_actions (
  id uuid primary key, owner_id uuid not null references public.gambo_users(id), kind text not null check(kind in ('deep_scan','hedge')),
  fingerprint text not null, result jsonb not null check(octet_length(result::text)<8192), created_at timestamptz not null default now()
);
create table public.gambo_ai_reservations (id uuid primary key, created_at timestamptz not null default now());
create index gambo_ai_reservations_time on public.gambo_ai_reservations(created_at);
alter table public.gambo_fuel_purchases enable row level security;
alter table public.gambo_fuel_receipts enable row level security;
alter table public.gambo_fuel_actions enable row level security;
alter table public.gambo_ai_reservations enable row level security;
revoke all on public.gambo_fuel_purchases,public.gambo_fuel_receipts,public.gambo_fuel_actions,public.gambo_ai_reservations from public,anon,authenticated,service_role;
grant select on public.gambo_fuel_purchases,public.gambo_fuel_receipts,public.gambo_fuel_actions to service_role;
create function public.gambo_prepare_fuel(p_owner uuid,p_review jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.gambo_users; old public.gambo_fuel_purchases; payer text:=lower(p_review->>'ownerEoa');
begin
  select * into u from public.gambo_users where id=p_owner for update;
  if not found then raise exception 'Unknown owner'; end if;
  select * into old from public.gambo_fuel_purchases where id=(p_review->>'id')::uuid;
  if found then
    if old.owner_id<>p_owner or old.review is distinct from p_review then raise exception 'Original Fuel terms changed'; end if;
    return to_jsonb(old);
  end if;
  if p_review->>'ownerId' is distinct from p_owner::text or p_review->>'ownerDid' is distinct from u.privy_did
    or p_review->>'asset' is distinct from '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'
    or p_review->>'amountUnits' is distinct from '4990000' or p_review->>'credits' is distinct from '20'
    or p_review->>'chainId' is distinct from '137' or lower(p_review->>'merchant')=payer
    or not exists(select 1 from public.gambo_wallet_owner_links where owner_id=p_owner and owner_eoa=payer)
    or (p_review->>'expiresAt')::timestamptz<=clock_timestamp() then raise exception 'Invalid owned Fuel review'; end if;
  insert into public.gambo_fuel_purchases(id,owner_id,review) values((p_review->>'id')::uuid,p_owner,p_review) returning * into old;
  return to_jsonb(old);
end $$;
create function public.gambo_claim_fuel(p_owner uuid,p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.gambo_users where id=p_owner for update;
  update public.gambo_fuel_purchases set state='wallet_pending' where id=p_id and owner_id=p_owner and state='prepared'
    and (review->>'expiresAt')::timestamptz>clock_timestamp();
  return found; -- only the first caller may invoke the wallet; replay is NOT another permission.
end $$;
create function public.gambo_revoke_fuel(p_owner uuid,p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.gambo_users where id=p_owner for update;
  update public.gambo_fuel_purchases set state='revoked' where id=p_id and owner_id=p_owner and state='prepared';
  return found;
end $$;
create function public.gambo_attach_fuel_hash(p_owner uuid,p_id uuid,p_hash text) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.gambo_fuel_purchases;
begin
  perform 1 from public.gambo_users where id=p_owner for update;
  select * into r from public.gambo_fuel_purchases where id=p_id and owner_id=p_owner for update;
  if not found or r.state<>'wallet_pending' or p_hash !~ '^0x[0-9a-f]{64}$' then return false; end if;
  if r.transaction_hash is not null and r.transaction_hash<>p_hash then raise exception 'Original transaction changed'; end if;
  update public.gambo_fuel_purchases set transaction_hash=p_hash where id=p_id;
  return true;
end $$;
create function public.gambo_confirm_fuel(p_owner uuid,p_id uuid,p_evidence jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.gambo_fuel_purchases;
begin
  perform 1 from public.gambo_users where id=p_owner for update;
  select * into r from public.gambo_fuel_purchases where id=p_id and owner_id=p_owner for update;
  if not found then return false; end if;
  if r.state='confirmed' then return true; end if;
  if r.state<>'wallet_pending' or r.transaction_hash is distinct from p_evidence->>'transactionHash'
    or p_evidence->>'chainId' is distinct from '137' or p_evidence->>'finalized' is distinct from 'true'
    or lower(p_evidence->>'payer') is distinct from lower(r.review->>'ownerEoa')
    or lower(p_evidence->>'merchant') is distinct from lower(r.review->>'merchant')
    or p_evidence->>'amountUnits' is distinct from '4990000' or (p_evidence->>'logIndex')::integer<0 then raise exception 'Verified original receipt required'; end if;
  insert into public.gambo_fuel_receipts(purchase_id,owner_id,chain_id,transaction_hash,log_index,evidence)
    values(p_id,p_owner,137,r.transaction_hash,(p_evidence->>'logIndex')::integer,p_evidence);
  update public.gambo_users set fuel_balance=fuel_balance+20 where id=p_owner;
  update public.gambo_fuel_purchases set state='confirmed' where id=p_id;
  return true;
end $$;
create function public.gambo_consume_fuel(p_owner uuid,p_id uuid,p_kind text,p_fingerprint text,p_result jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare balance integer; prior public.gambo_fuel_actions;
begin
  select fuel_balance into balance from public.gambo_users where id=p_owner for update;
  if not found then raise exception 'Unknown owner'; end if;
  select * into prior from public.gambo_fuel_actions where id=p_id;
  if found then
    if prior.owner_id<>p_owner or prior.kind<>p_kind or prior.fingerprint<>p_fingerprint then raise exception 'Original analysis changed'; end if;
    return jsonb_build_object('balance',balance,'action',prior.result);
  end if;
  if balance<1 then raise exception 'Fuel empty'; end if;
  if not coalesce(p_result->>'engine' in ('openai','gemini'),false) then raise exception 'Completed live compute result required'; end if;
  insert into public.gambo_fuel_actions(id,owner_id,kind,fingerprint,result) values(p_id,p_owner,p_kind,p_fingerprint,p_result);
  update public.gambo_users set fuel_balance=fuel_balance-1 where id=p_owner returning fuel_balance into balance;
  return jsonb_build_object('balance',balance,'action',p_result);
end $$;
create function public.gambo_reserve_ai(p_id uuid,p_daily integer,p_minute integer) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_daily not between 1 and 2000 or p_minute not between 1 and 30 then raise exception 'Bounded AI limits required'; end if;
  perform pg_advisory_xact_lock(7190719);
  if exists(select 1 from public.gambo_ai_reservations where id=p_id) then return false; end if;
  if (select count(*) from public.gambo_ai_reservations where created_at>=date_trunc('day',now()))>=p_daily
    or (select count(*) from public.gambo_ai_reservations where created_at>now()-interval '1 minute')>=p_minute then return false; end if;
  insert into public.gambo_ai_reservations(id) values(p_id); return true;
  -- Unknown provider outcomes retain the reservation. No automatic retry/refund.
end $$;
-- Read-only attestation of the deployer's immutable history; missing history is NOT verified SQL.
create function public.gambo_schema_status() returns jsonb language plpgsql security definer set search_path='' as $$
declare rows jsonb;
begin
  if to_regclass('public.gambo_schema_migrations') is not null then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''name'',name,''sha256'',sha256) order by name),''[]''::jsonb) from public.gambo_schema_migrations' into rows;
    return jsonb_build_object('scope','deployed','migrations',rows);
  elsif to_regclass('public.gambo_local_migrations') is not null then
    execute 'select coalesce(jsonb_agg(jsonb_build_object(''name'',name,''sha256'',sha256) order by name),''[]''::jsonb) from public.gambo_local_migrations' into rows;
    return jsonb_build_object('scope','local','migrations',rows);
  end if;
  return jsonb_build_object('scope','unverified','migrations','[]'::jsonb);
end $$;
revoke all on function public.gambo_prepare_fuel(uuid,jsonb),public.gambo_claim_fuel(uuid,uuid),public.gambo_revoke_fuel(uuid,uuid),public.gambo_attach_fuel_hash(uuid,uuid,text),public.gambo_confirm_fuel(uuid,uuid,jsonb),public.gambo_consume_fuel(uuid,uuid,text,text,jsonb),public.gambo_reserve_ai(uuid,integer,integer),public.gambo_schema_status() from public,anon,authenticated;
grant execute on function public.gambo_prepare_fuel(uuid,jsonb),public.gambo_claim_fuel(uuid,uuid),public.gambo_revoke_fuel(uuid,uuid),public.gambo_attach_fuel_hash(uuid,uuid,text),public.gambo_confirm_fuel(uuid,uuid,jsonb),public.gambo_consume_fuel(uuid,uuid,text,text,jsonb),public.gambo_reserve_ai(uuid,integer,integer),public.gambo_schema_status() to service_role;

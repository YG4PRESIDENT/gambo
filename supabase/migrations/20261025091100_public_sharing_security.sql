-- Public content is served ONLY through the server's strict allowlist projection.
-- Public UUID links are bearer-readable; no private draft or owner field is returned.
create table public.gambo_public_slips (
  id uuid primary key,
  owner_id uuid not null references public.gambo_users(id),
  draft_revision_id uuid not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (draft_revision_id, owner_id) references public.gambo_draft_revisions(id, owner_id),
  check (jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 320000),
  check (snapshot->>'id' = id::text and snapshot->>'version' = '1' and snapshot->>'priceKind' = 'none'),
  check (snapshot->>'mode' in ('single', 'combo', 'basket'))
);
create index gambo_public_slips_owner on public.gambo_public_slips(owner_id);
create function public.gambo_check_public_snapshot() returns trigger
language plpgsql set search_path = '' as $$
declare leg jsonb;
begin
  if exists (select 1 from jsonb_object_keys(new.snapshot) k where k not in ('id','version','capturedAt','mode','legs','weightsBps','priceKind'))
    or jsonb_typeof(new.snapshot->'legs') is distinct from 'array' then
    raise exception 'Invalid public snapshot' using errcode = '22023';
  end if;
  if jsonb_array_length(new.snapshot->'legs') not between 1 and 10 then
    raise exception 'Invalid public leg count' using errcode = '22023';
  end if;
  for leg in select value from jsonb_array_elements(new.snapshot->'legs') loop
    if jsonb_typeof(leg) <> 'object' or exists (select 1 from jsonb_object_keys(leg) k where k not in
      ('eventId','marketId','outcomeIndex','competition','eventTitle','startsAt','question','outcomeLabel','marketType','groupTitle','line','rules'))
      or not coalesce(leg->>'competition' in ('nfl','cfb','nba') and length(leg->>'rules') > 0, false) then
      raise exception 'Invalid public leg context' using errcode = '22023';
    end if;
  end loop;
  return new;
end;
$$;
create trigger gambo_validate_public_snapshot before insert on public.gambo_public_slips
  for each row execute function public.gambo_check_public_snapshot();
alter table public.gambo_public_slips enable row level security;
revoke all on public.gambo_public_slips from public, anon, authenticated;
grant select, insert, delete on public.gambo_public_slips to service_role;
revoke all on function public.gambo_check_public_snapshot() from public, anon, authenticated;

-- Redacted operational events only. Do not add arbitrary JSON/provider/request blobs.
create table public.gambo_security_audit (
  id bigint generated always as identity primary key,
  request_id text not null check (request_id ~ '^[0-9a-fA-F-]{36}$' or request_id = 'redacted'),
  action text not null check (action in ('share_publish', 'share_read', 'policy_check')),
  outcome text not null check (outcome in ('allowed', 'denied', 'unavailable')),
  created_at timestamptz not null default now()
);
create index gambo_security_audit_retention on public.gambo_security_audit(created_at);
alter table public.gambo_security_audit enable row level security;
revoke all on public.gambo_security_audit from public, anon, authenticated;
grant select, insert, delete on public.gambo_security_audit to service_role;
grant usage, select on sequence public.gambo_security_audit_id_seq to service_role;

-- Fixed 60-second budget; DB clock and row lock, safe across serverless instances.
create table public.gambo_security_budgets (
  key_hash text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
  window_start timestamptz not null,
  requests integer not null check (requests > 0)
);
create index gambo_security_budgets_expiry on public.gambo_security_budgets(window_start);
alter table public.gambo_security_budgets enable row level security;
revoke all on public.gambo_security_budgets from public, anon, authenticated;
grant select, insert, update, delete on public.gambo_security_budgets to service_role;
create function public.gambo_consume_security_budget(p_key text, p_limit integer) returns boolean
language plpgsql set search_path = '' as $$
declare n integer; t timestamptz := clock_timestamp();
begin
  if p_key !~ '^[0-9a-f]{64}$' or p_limit not between 1 and 1000 then
    raise exception 'Invalid security budget' using errcode = '22023';
  end if;
  -- Bounded expiry cleanup; no raw user/IP data is stored.
  delete from public.gambo_security_budgets where key_hash in
    (select key_hash from public.gambo_security_budgets where window_start < t - interval '1 day' limit 100);
  insert into public.gambo_security_budgets(key_hash, window_start, requests) values (p_key, t, 1)
    on conflict (key_hash) do update set
      window_start = case when gambo_security_budgets.window_start <= t - interval '60 seconds' then t else gambo_security_budgets.window_start end,
      requests = case when gambo_security_budgets.window_start <= t - interval '60 seconds' then 1 else least(gambo_security_budgets.requests + 1, 1001) end
    returning requests into n;
  return n <= p_limit;
end;
$$;
revoke all on function public.gambo_consume_security_budget(text, integer) from public, anon, authenticated;
grant execute on function public.gambo_consume_security_budget(text, integer) to service_role;

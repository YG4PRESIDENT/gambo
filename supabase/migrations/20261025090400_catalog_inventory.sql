-- Read-only venue ingestion only. No wallet, quote, signing or order authority.
-- This migration is source code; it has not been applied to a hosted database.
create table public.catalog_refresh_jobs (
  competition text primary key check (competition in ('nfl', 'cfb', 'nba')),
  series_id text not null check (series_id ~ '^[1-9][0-9]{0,23}$'),
  generation uuid not null default gen_random_uuid(),
  event_end_date_min timestamptz not null default (now() - interval '24 hours'),
  next_offset integer not null default 0 check (next_offset between 0 and 100000),
  page_size integer not null default 2 check (page_size between 1 and 10),
  status text not null default 'ready' check (status in ('ready', 'running', 'complete', 'failed')),
  lease_token uuid,
  lease_expires_at timestamptz,
  last_completed_at timestamptz,
  updated_at timestamptz not null default now()
);
create table public.catalog_inventory (
  competition text not null references public.catalog_refresh_jobs(competition),
  event_id text not null check (event_id ~ '^[1-9][0-9]{0,23}$'),
  market_id text not null check (market_id ~ '^[1-9][0-9]{0,23}$'),
  generation uuid not null,
  observed_at timestamptz not null default now(),
  event_payload jsonb not null check (jsonb_typeof(event_payload) = 'object'),
  market_payload jsonb not null check (jsonb_typeof(market_payload) = 'object'),
  search_text text not null,
  primary key (competition, event_id, market_id),
  check (event_payload->>'id' = event_id and event_payload->>'competition' = competition),
  check (market_payload->>'id' = market_id and market_payload->>'eventId' = event_id)
);
create index catalog_inventory_fresh on public.catalog_inventory (competition, observed_at desc, event_id, market_id);
create index catalog_inventory_all_fresh on public.catalog_inventory (observed_at desc, competition, event_id, market_id);
create index catalog_inventory_search on public.catalog_inventory using gin (to_tsvector('simple'::regconfig, search_text));
alter table public.catalog_refresh_jobs enable row level security;
alter table public.catalog_inventory enable row level security;
revoke all on public.catalog_refresh_jobs, public.catalog_inventory from public, anon, authenticated;
grant select on public.catalog_refresh_jobs, public.catalog_inventory to service_role;

create function public.claim_catalog_refresh(p_competition text, p_series_id text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare j public.catalog_refresh_jobs%rowtype;
begin
  if p_competition is null or p_competition not in ('nfl', 'cfb', 'nba') or p_series_id is null or p_series_id !~ '^[1-9][0-9]{0,23}$' then
    raise exception 'Invalid catalog mapping';
  end if;
  insert into public.catalog_refresh_jobs(competition, series_id) values (p_competition, p_series_id)
    on conflict (competition) do nothing;
  select * into j from public.catalog_refresh_jobs where competition = p_competition for update;
  if j.lease_expires_at > now() then return null; end if;
  if j.series_id <> p_series_id or j.status = 'complete' then
    if j.series_id <> p_series_id then delete from public.catalog_inventory where competition = p_competition; end if;
    j.next_offset := 0;
    j.generation := gen_random_uuid();
    j.event_end_date_min := now() - interval '24 hours';
  end if;
  if j.next_offset > 99990 then raise exception 'Catalog sweep offset budget exhausted'; end if;
  update public.catalog_refresh_jobs set series_id = p_series_id, generation = j.generation,
    event_end_date_min = j.event_end_date_min, next_offset = j.next_offset,
    status = 'running', lease_token = gen_random_uuid(), lease_expires_at = now() + interval '60 seconds', updated_at = now()
    where competition = p_competition returning * into j;
  return to_jsonb(j);
end;
$$;

create function public.commit_catalog_refresh(p_competition text, p_lease_token uuid, p_offset integer, p_events jsonb, p_raw_count integer)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare j public.catalog_refresh_jobs%rowtype; e jsonb; m jsonb; done boolean;
begin
  select * into j from public.catalog_refresh_jobs where competition = p_competition for update;
  if not found or j.lease_token is distinct from p_lease_token or j.lease_token is null
    or j.lease_expires_at is null or j.lease_expires_at <= now() or j.next_offset is distinct from p_offset or j.status <> 'running' then
    raise exception 'Catalog refresh lease lost';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' or pg_column_size(p_events) > 8388608
    or p_raw_count is null or p_raw_count < 0 or p_raw_count > j.page_size
    or jsonb_array_length(p_events) > p_raw_count then raise exception 'Invalid catalog page'; end if;
  for e in select value from jsonb_array_elements(p_events) loop
    if e->>'competition' is distinct from p_competition or coalesce(e->>'id', '') !~ '^[1-9][0-9]{0,23}$'
      or jsonb_typeof(e->'markets') is distinct from 'array' then raise exception 'Invalid catalog event'; end if;
    -- Replace the complete observed event: removed/paused provider outcomes cannot linger as open inventory.
    delete from public.catalog_inventory where competition = p_competition and event_id = e->>'id';
    for m in select value from jsonb_array_elements(e->'markets') loop
      if m->>'eventId' is distinct from e->>'id' or coalesce(m->>'id', '') !~ '^[1-9][0-9]{0,23}$'
        or jsonb_typeof(m->'outcomes') is distinct from 'array' then raise exception 'Invalid catalog market'; end if;
      insert into public.catalog_inventory(competition, event_id, market_id, generation, observed_at, event_payload, market_payload, search_text)
      values (p_competition, e->>'id', m->>'id', j.generation, now(), e - 'markets', m,
        concat_ws(' ', p_competition, e->>'title', m->>'question', m->>'marketType', m->>'groupTitle', (m->'outcomes')::text));
    end loop;
  end loop;
  done := p_raw_count < j.page_size;
  if done then
    -- Only a completed sweep may prune records not encountered in this generation.
    delete from public.catalog_inventory where competition = p_competition and generation <> j.generation;
  end if;
  update public.catalog_refresh_jobs set next_offset = p_offset + p_raw_count,
    status = case when done then 'complete' else 'ready' end,
    last_completed_at = case when done then now() else last_completed_at end,
    lease_token = null, lease_expires_at = null, updated_at = now()
    where competition = p_competition;
end;
$$;

create function public.fail_catalog_refresh(p_competition text, p_lease_token uuid)
returns void language sql security definer set search_path = pg_catalog as $$
  update public.catalog_refresh_jobs set status = 'failed', lease_token = null, lease_expires_at = null, updated_at = now()
  where competition = p_competition and lease_token = p_lease_token;
$$;

create function public.search_catalog_candidates(p_competition text, p_text text, p_event_id text, p_limit integer, p_offset integer, p_max_age_ms integer)
returns table(event_payload jsonb, market_payload jsonb, observed_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  if (p_competition is not null and p_competition not in ('nfl', 'cfb', 'nba'))
    or (p_event_id is not null and p_event_id !~ '^[1-9][0-9]{0,23}$')
    or p_text is null or length(p_text) > 160 or p_limit is null or p_limit not between 1 and 51
    or p_offset is null or p_offset not between 0 and 10000
    or p_max_age_ms is null or p_max_age_ms not between 1 and 300000 then raise exception 'Invalid catalog query'; end if;
  return query select i.event_payload, i.market_payload, i.observed_at from public.catalog_inventory i
    where (p_competition is null or i.competition = p_competition)
      and (p_event_id is null or i.event_id = p_event_id)
      and i.observed_at between now() - p_max_age_ms * interval '1 millisecond' and now()
      and (btrim(p_text) = '' or to_tsvector('simple'::regconfig, i.search_text) @@ plainto_tsquery('simple'::regconfig, p_text))
    order by i.observed_at desc, i.competition, i.event_id, i.market_id limit p_limit offset p_offset;
end;
$$;

revoke all on function public.claim_catalog_refresh(text, text) from public, anon, authenticated;
revoke all on function public.commit_catalog_refresh(text, uuid, integer, jsonb, integer) from public, anon, authenticated;
revoke all on function public.fail_catalog_refresh(text, uuid) from public, anon, authenticated;
revoke all on function public.search_catalog_candidates(text, text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_catalog_refresh(text, text) to service_role;
grant execute on function public.commit_catalog_refresh(text, uuid, integer, jsonb, integer) to service_role;
grant execute on function public.fail_catalog_refresh(text, uuid) to service_role;
grant execute on function public.search_catalog_candidates(text, text, text, integer, integer, integer) to service_role;

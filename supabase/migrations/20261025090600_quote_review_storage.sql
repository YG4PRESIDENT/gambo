-- Private immutable review terms + existing signing-bridge execution records.
-- No client access, remote application or order submission is authorized here.
create table public.gambo_buy_quotes (
  id uuid primary key,
  owner_id uuid not null,
  wallet_id uuid not null,
  draft_revision_id uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (wallet_id, owner_id) references public.gambo_wallets(id, owner_id),
  foreign key (draft_revision_id, owner_id) references public.gambo_draft_revisions(id, owner_id),
  unique (id, owner_id)
);
alter table public.gambo_execution_quotes add column review_quote_id uuid;
alter table public.gambo_execution_quotes add constraint gambo_execution_review_owner_fk
  foreign key (review_quote_id, owner_id) references public.gambo_buy_quotes(id, owner_id);

create function public.gambo_persist_buy_quote(p_quote jsonb, p_executions jsonb, p_draft_id uuid) returns uuid
language plpgsql set search_path = '' as $$
<<quote_write>>
declare
  quote_id uuid := (p_quote->>'id')::uuid;
  owner_id uuid := (p_quote->>'ownerId')::uuid;
  wallet_id uuid := (p_quote->>'walletId')::uuid;
  revision_id uuid := (p_quote->>'draftRevisionId')::uuid;
  expiry timestamptz := (p_quote->>'expiresAt')::timestamptz;
  mode text := p_quote->>'mode';
  draft public.gambo_draft_revisions;
  execution jsonb;
  expected_cost jsonb;
  budget numeric;
  principal numeric;
  platform_fee numeric;
  builder_fee numeric;
  total numeric;
  idx integer := 0;
  sum_principal numeric := 0;
  sum_platform numeric := 0;
  sum_builder numeric := 0;
  sum_total numeric := 0;
begin
  if jsonb_typeof(p_quote) is distinct from 'object' or jsonb_typeof(p_executions) is distinct from 'array'
    or octet_length(p_quote::text) > 65536 or octet_length(p_executions::text) > 262144
    or mode is null or mode not in ('single','combo','basket') or expiry is null or expiry <= now()
    or not coalesce((p_quote->>'builderCode') ~ '^0x[0-9a-fA-F]{64}$', false)
    or (p_quote->>'builderCode') = '0x0000000000000000000000000000000000000000000000000000000000000000' then
    raise exception 'Invalid executable review terms' using errcode = '22023';
  end if;
  select * into draft from public.gambo_draft_revisions r
    where r.id = quote_write.revision_id and r.draft_id = p_draft_id and r.owner_id = quote_write.owner_id;
  if not found then raise exception 'Owned revision not found' using errcode = '42501'; end if;
  if draft.payload->>'mode' is distinct from mode then raise exception 'Draft mode mismatch'; end if;
  perform 1 from public.gambo_wallets w where w.id = quote_write.wallet_id and w.owner_id = quote_write.owner_id
    and w.chain_id = 137 and w.signature_type = 3 and w.provisioning_status = 'ready';
  if not found then raise exception 'Owned personal wallet not ready' using errcode = '42501'; end if;
  if jsonb_array_length(p_executions) <> (case when mode = 'basket' then jsonb_array_length(draft.payload->'legs') else 1 end) then
    raise exception 'Execution count mismatch';
  end if;
  if not coalesce(jsonb_typeof(p_quote->'cost') = 'object'
    and (p_quote->'cost'->>'principalUnits') ~ '^[1-9][0-9]{0,77}$'
    and (p_quote->'cost'->>'platformFeeUnits') ~ '^(0|[1-9][0-9]{0,77})$'
    and (p_quote->'cost'->>'builderFeeUnits') ~ '^(0|[1-9][0-9]{0,77})$'
    and (p_quote->'cost'->>'totalDebitUnits') ~ '^[1-9][0-9]{0,77}$', false) then
    raise exception 'Invalid integer reviewed amounts';
  end if;
  budget := (draft.payload->>'budgetUnits')::numeric;
  insert into public.gambo_buy_quotes(id, owner_id, wallet_id, draft_revision_id, payload, expires_at)
    values (quote_id, owner_id, wallet_id, revision_id, p_quote, expiry);
  for execution in select value from jsonb_array_elements(p_executions) loop
    if jsonb_typeof(execution) is distinct from 'object'
      or (execution->>'ownerId')::uuid is distinct from owner_id
      or (execution->>'walletId')::uuid is distinct from wallet_id
      or (execution->>'draftRevisionId')::uuid is distinct from revision_id
      or (execution->>'expiresAt') is null
      or (mode <> 'basket' and (execution->>'expiresAt')::timestamptz is distinct from expiry)
      or (mode = 'basket' and (execution->>'expiresAt')::timestamptz < expiry)
      or execution->>'mode' is distinct from (case when mode = 'basket' then 'single' else mode end)
      or (mode <> 'basket' and (execution->>'id')::uuid is distinct from quote_id) then
      raise exception 'Execution ownership or immutable terms mismatch';
    end if;
    expected_cost := case when mode = 'basket' then p_quote->'allocations'->idx->'cost' else p_quote->'cost' end;
    if expected_cost is null then raise exception 'Missing reviewed allocation'; end if;
    if not coalesce((execution->>'principalUnits') ~ '^[1-9][0-9]{0,77}$'
      and (execution->>'platformFeeUnits') ~ '^(0|[1-9][0-9]{0,77})$'
      and (execution->>'builderFeeUnits') ~ '^(0|[1-9][0-9]{0,77})$'
      and (execution->>'totalDebitUnits') ~ '^[1-9][0-9]{0,77}$'
      and (execution->>'budgetUnits') ~ '^[1-9][0-9]{0,77}$', false) then
      raise exception 'Invalid integer execution amounts';
    end if;
    principal := (execution->>'principalUnits')::numeric;
    platform_fee := (execution->>'platformFeeUnits')::numeric;
    builder_fee := (execution->>'builderFeeUnits')::numeric;
    total := (execution->>'totalDebitUnits')::numeric;
    if total <> principal + platform_fee + builder_fee or total > budget
      or total > (execution->>'budgetUnits')::numeric
      or execution->>'principalUnits' is distinct from expected_cost->>'principalUnits'
      or execution->>'platformFeeUnits' is distinct from expected_cost->>'platformFeeUnits'
      or execution->>'builderFeeUnits' is distinct from expected_cost->>'builderFeeUnits'
      or execution->>'totalDebitUnits' is distinct from expected_cost->>'totalDebitUnits' then
      raise exception 'Execution debit does not reconcile';
    end if;
    insert into public.gambo_execution_quotes(id, owner_id, wallet_id, payload, expires_at, review_quote_id)
      values ((execution->>'id')::uuid, owner_id, wallet_id, execution, (execution->>'expiresAt')::timestamptz, quote_id);
    sum_principal := sum_principal + principal;
    sum_platform := sum_platform + platform_fee;
    sum_builder := sum_builder + builder_fee;
    sum_total := sum_total + total;
    idx := idx + 1;
  end loop;
  if sum_total > budget or sum_principal <> (p_quote->'cost'->>'principalUnits')::numeric
    or sum_platform <> (p_quote->'cost'->>'platformFeeUnits')::numeric
    or sum_builder <> (p_quote->'cost'->>'builderFeeUnits')::numeric
    or sum_total <> (p_quote->'cost'->>'totalDebitUnits')::numeric then
    raise exception 'Review totals do not reconcile';
  end if;
  return quote_id;
end;
$$;

alter table public.gambo_buy_quotes enable row level security;
revoke all on public.gambo_buy_quotes from public, anon, authenticated;
grant select, insert on public.gambo_buy_quotes to service_role;
create trigger gambo_buy_quote_immutable before update on public.gambo_buy_quotes
  for each row execute function public.gambo_immutable_revision();
revoke all on function public.gambo_persist_buy_quote(jsonb,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.gambo_persist_buy_quote(jsonb,jsonb,uuid) to service_role;

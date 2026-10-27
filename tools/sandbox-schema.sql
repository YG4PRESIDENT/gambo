-- Explicit local-development realm. Never applied to a hosted project by the runner.
create table if not exists public.gambo_sandbox_accounts (
  owner_eoa text primary key check (owner_eoa ~ '^0x[0-9a-f]{40}$'),
  payload jsonb not null check (payload->>'realm' = 'sandbox' and lower(payload->>'owner') = owner_eoa and octet_length(payload::text) < 2097152)
);
create table if not exists public.gambo_sandbox_operations (
  owner_eoa text not null references public.gambo_sandbox_accounts(owner_eoa),
  id uuid not null, fingerprint text not null, result jsonb not null,
  primary key(owner_eoa,id)
);
alter table public.gambo_sandbox_accounts enable row level security;
alter table public.gambo_sandbox_operations enable row level security;
revoke all on public.gambo_sandbox_accounts, public.gambo_sandbox_operations from public, anon, authenticated;
grant select, insert on public.gambo_sandbox_accounts to service_role;
grant select on public.gambo_sandbox_operations to service_role;
create or replace function public.gambo_sandbox_commit(p_owner text, p_version bigint, p_payload jsonb,
  p_operation uuid default null, p_fingerprint text default null, p_result jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare current_payload jsonb; prior record;
begin
  select payload into current_payload from public.gambo_sandbox_accounts where owner_eoa = p_owner for update;
  if current_payload is null then raise exception 'Sandbox account not found'; end if;
  if p_operation is not null then
    select * into prior from public.gambo_sandbox_operations where owner_eoa=p_owner and id=p_operation;
    if found then
      if prior.fingerprint is distinct from p_fingerprint then raise exception 'Original sandbox operation changed'; end if;
      return jsonb_build_object('account', current_payload, 'receipt', prior.result, 'replayed', true);
    end if;
  end if;
  if (current_payload->>'version')::bigint <> p_version then return jsonb_build_object('conflict',true); end if;
  if p_payload->>'realm' is distinct from 'sandbox' or lower(p_payload->>'owner') is distinct from p_owner
    or (p_payload->>'version')::bigint is distinct from p_version+1 then raise exception 'Sandbox scope/version mismatch'; end if;
  update public.gambo_sandbox_accounts set payload=p_payload where owner_eoa=p_owner;
  if p_operation is not null then
    if p_fingerprint is null or p_result is null then raise exception 'Original sandbox receipt required'; end if;
    insert into public.gambo_sandbox_operations(owner_eoa,id,fingerprint,result) values (p_owner,p_operation,p_fingerprint,p_result);
  end if;
  return jsonb_build_object('account',p_payload,'receipt',p_result,'replayed',false);
end $$;
revoke all on function public.gambo_sandbox_commit(text,bigint,jsonb,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.gambo_sandbox_commit(text,bigint,jsonb,uuid,text,jsonb) to service_role;

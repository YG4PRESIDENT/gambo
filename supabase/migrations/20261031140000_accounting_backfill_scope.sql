-- Preserve all earlier migration checksums. PL/pgSQL RETURNS TABLE names are
-- variables: qualify every UNION source to avoid owner_id/wallet_id/state shadowing.
create or replace function public.gambo_accounting_backfill_candidates(p_limit integer)
returns table(source_kind text,operation_id uuid,owner_id uuid,wallet_id uuid,state text)
language plpgsql stable security definer set search_path='' as $$
begin
 if p_limit is null or p_limit not between 1 and 5 then raise exception 'Bounded accounting backfill required';end if;
 return query select x.kind,x.id,x.owner_id,x.wallet_id,x.state from (
  select 'BUY'::text kind,b.id,b.owner_id,b.wallet_id,b.created_at,b.state from public.gambo_signing_challenges b
  union all select 'SELL',s.id,s.owner_id,s.wallet_id,s.created_at,s.state from public.gambo_sell_operations s
  union all select 'WALLET',w.id,w.owner_id,w.wallet_id,w.created_at,w.state from public.gambo_wallet_actions w
 ) x where not exists(select 1 from public.ledger_entries e where e.source_kind=x.kind and e.source_operation=x.id)
 order by case x.kind when 'BUY' then 0 when 'SELL' then 1 else 2 end,x.created_at,x.id limit p_limit;
end $$;
revoke all on function public.gambo_accounting_backfill_candidates(integer) from public,anon,authenticated;
grant execute on function public.gambo_accounting_backfill_candidates(integer) to service_role;

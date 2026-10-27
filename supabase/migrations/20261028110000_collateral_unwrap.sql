-- Exact Polygon collateral -> USDC.e unwraps share the existing immutable journal,
-- wallet-wide debit lock and original-envelope recovery. No policy approvals seeded.
do $$
declare supported_kind_constraint text;
begin
  select conname into strict supported_kind_constraint from pg_catalog.pg_constraint
    where conrelid='public.gambo_wallet_actions'::regclass and contype='c'
      and pg_catalog.pg_get_constraintdef(oid) like '%terms%kind%'
      and pg_catalog.pg_get_constraintdef(oid) like '%transfer_collateral_to_owner%';
  execute pg_catalog.format('alter table public.gambo_wallet_actions drop constraint %I',supported_kind_constraint);
end;
$$;
alter table public.gambo_wallet_actions add constraint gambo_wallet_actions_supported_kind
  check ((payload->'review'->'terms'->>'kind' in
    ('transfer_collateral_to_owner','redeem_positions','unwrap_collateral_to_usdce')) is true);

-- 33: The service role must lock an immutable owned funding plan without being
-- granted UPDATE on the plan table. Keep the original expiry/idempotence/owner
-- checks and immutable trigger; elevate only this fixed service-only function.
alter function public.gambo_begin_money_operation(uuid,uuid,timestamptz) security definer;
alter function public.gambo_begin_money_operation(uuid,uuid,timestamptz) set search_path='';
revoke all on function public.gambo_begin_money_operation(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.gambo_begin_money_operation(uuid,uuid,timestamptz) to service_role;

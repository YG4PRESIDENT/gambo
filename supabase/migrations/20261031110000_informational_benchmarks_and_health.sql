-- Kalshi is a non-critical informational benchmark, never settlement arbitrage.
alter table public.gambo_reference_evaluations drop constraint gambo_reference_evaluations_state_check;
alter table public.gambo_reference_evaluations add constraint gambo_reference_evaluations_state_check check(state in ('rejected','verified','informational'));
alter table public.gambo_reference_evaluations add column comparison_mode text not null default 'INFORMATIONAL_BENCHMARK' check(comparison_mode='INFORMATIONAL_BENCHMARK');
-- Reclassify the actual observed Heat/Hawks candidate, without changing its original
-- observation/expiry or manufacturing a fresh book, legal equivalence or hedge.
update public.gambo_reference_evaluations set state='informational',evidence=evidence||jsonb_build_object('comparison_mode','INFORMATIONAL_BENCHMARK','termsVerified',false,'rulesDiffer',true,'informationalMatch',true)
where leg_key='1232654:6032746:0' and ticker='KXNBAGAME-26OCT28MIAATL-MIA';
-- A historical canonical key alone does not prove the NEW exact informational
-- fixture/outcome/line check. All other candidates must be freshly re-evaluated.
update public.gambo_reference_evaluations set state='rejected',evidence=evidence||jsonb_build_object('termsVerified',false,'rulesDiffer',true,'informationalReevaluationRequired',true) where state='verified';
-- New comparisons cannot masquerade as arbitrage/settlement verification.
create function public.gambo_reference_informational_only() returns trigger language plpgsql set search_path='' as $$
begin
 if new.state='verified' or new.evidence->>'termsVerified'='true' then raise exception 'Informational benchmarks cannot claim verified settlement'; end if;
 return new;
end $$;
create trigger gambo_reference_informational_only before insert or update on public.gambo_reference_evaluations for each row execute function public.gambo_reference_informational_only();
revoke all on function public.gambo_reference_informational_only() from public,anon,authenticated;

-- Actual worker liveness/progress, not an environment flag or provider approval.
create table public.gambo_worker_heartbeats(
 id uuid primary key,execution_env text not null check(execution_env in ('sandbox','live')),
 status text not null check(status in ('starting','ticking','ok','degraded','stopped')),
 reported_at timestamptz not null,last_completed_at timestamptz
);
alter table public.gambo_worker_heartbeats enable row level security;
revoke all on public.gambo_worker_heartbeats from public,anon,authenticated,service_role;
grant select on public.gambo_worker_heartbeats to service_role;
create function public.gambo_worker_heartbeat(p_id uuid,p_env text,p_status text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 insert into public.gambo_worker_heartbeats values(p_id,p_env,p_status,clock_timestamp(),case when p_status='ok' then clock_timestamp() else null end)
 on conflict(id) do update set status=excluded.status,reported_at=excluded.reported_at,
 last_completed_at=case when excluded.status='ok' then excluded.reported_at else public.gambo_worker_heartbeats.last_completed_at end
 where public.gambo_worker_heartbeats.execution_env=excluded.execution_env;
 if not found then return false; end if;
 delete from public.gambo_worker_heartbeats where reported_at<clock_timestamp()-interval '1 day';
 return true;
end $$;
revoke all on function public.gambo_worker_heartbeat(uuid,text,text) from public,anon,authenticated;
grant execute on function public.gambo_worker_heartbeat(uuid,text,text) to service_role;

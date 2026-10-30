-- Migration 30: distinguish an aggregate reservation from a provider attempt.
-- A crash before child N's attempt marker must not strand that UNSENT cap.
-- Once an attempt is durably marked, only original canonical recovery can close it.
create table public.gambo_basket_deliveries (
 operation_id uuid primary key references public.gambo_signing_challenges(id),
 parent_id uuid not null references public.gambo_basket_operations(id),
 owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),
 created_at timestamptz not null default clock_timestamp(),attempted_at timestamptz,canceled_at timestamptz,
 check(attempted_at is null or canceled_at is null)
);
alter table public.gambo_basket_deliveries enable row level security;
revoke all on public.gambo_basket_deliveries from public,anon,authenticated,service_role;
grant select on public.gambo_basket_deliveries to service_role;
create function public.gambo_basket_delivery_claimed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.claimed_at is null and new.claimed_at is not null then
  insert into public.gambo_basket_deliveries(operation_id,parent_id,owner_id,wallet_id)
   select c.operation_id,new.id,new.owner_id,new.wallet_id from public.gambo_basket_children c where c.parent_id=new.id;
 end if;return new;
end $$;
create trigger gambo_basket_delivery_claimed after update of claimed_at on public.gambo_basket_operations
 for each row execute function public.gambo_basket_delivery_claimed();
create function public.gambo_basket_delivery_freeze() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'Original Basket delivery cannot be deleted';end if;
 if new.operation_id<>old.operation_id or new.parent_id<>old.parent_id or new.owner_id<>old.owner_id or new.wallet_id<>old.wallet_id
  or new.created_at<>old.created_at or old.attempted_at is not null or old.canceled_at is not null
  or (new.attempted_at is null and new.canceled_at is null) then raise exception 'Original Basket delivery cannot be reset';end if;
 return new;
end $$;
create trigger gambo_basket_delivery_freeze before update or delete on public.gambo_basket_deliveries
 for each row execute function public.gambo_basket_delivery_freeze();
create function public.gambo_begin_basket_delivery(p_operation uuid,p_owner uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare d public.gambo_basket_deliveries;
begin
 select * into d from public.gambo_basket_deliveries where operation_id=p_operation and owner_id=p_owner;
 if not found then return false;end if;
 perform 1 from public.gambo_wallets where id=d.wallet_id and owner_id=p_owner for no key update;
 perform 1 from public.gambo_basket_operations where id=d.parent_id and owner_id=p_owner and claimed_at is not null for update;
 if not found then return false;end if;
 update public.gambo_basket_deliveries set attempted_at=clock_timestamp() where operation_id=p_operation and owner_id=p_owner
  and attempted_at is null and canceled_at is null and exists(select 1 from public.gambo_signing_challenges c
   where c.id=p_operation and c.owner_id=p_owner and c.state='submitting' and c.recovery_lease is null);
 return found;
end $$;
-- Only old, demonstrably never-attempted deliveries can be abandoned. This is
-- an app submission boundary, not a claim that a customer cannot trade externally.
-- Any attempted/unknown child keeps its cap and original identity indefinitely.
create function public.gambo_cancel_basket_unsent(p_parent uuid,p_owner uuid) returns integer language plpgsql security definer set search_path='' as $$
declare p public.gambo_basket_operations; d record; n integer:=0;
begin
 select * into p from public.gambo_basket_operations where id=p_parent and owner_id=p_owner;
 if not found then return 0;end if;
 perform 1 from public.gambo_wallets where id=p.wallet_id and owner_id=p_owner for no key update;
 select * into p from public.gambo_basket_operations where id=p_parent and owner_id=p_owner for update;
 if p.claimed_at is null or p.claimed_at>clock_timestamp()-interval '2 minutes' then return 0;end if;
 for d in select x.operation_id from public.gambo_basket_deliveries x join public.gambo_signing_challenges c on c.id=x.operation_id
  where x.parent_id=p_parent and x.owner_id=p_owner and x.attempted_at is null and x.canceled_at is null
   and c.state='submitting' and c.recovery_lease is null order by x.operation_id for update of x,c loop
  update public.gambo_basket_deliveries set canceled_at=clock_timestamp() where operation_id=d.operation_id;
  update public.gambo_signing_challenges set state='canceled',result=jsonb_build_object('code','BASKET_CHILD_NEVER_ATTEMPTED','notSubmitted',true,'fills','[]'::jsonb),updated_at=clock_timestamp()
   where id=d.operation_id and owner_id=p_owner and state='submitting';
  n:=n+1;
 end loop;return n;
end $$;
-- Compatibility evidence: a provider acknowledgement/canonical completion is an
-- attempt even for original journals imported before the new boundary existed.
create function public.gambo_basket_delivery_observed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.state in ('submitted','unknown','partially_filled','filled','failed') then
  update public.gambo_basket_deliveries set attempted_at=clock_timestamp() where operation_id=new.id and attempted_at is null and canceled_at is null;
 end if;return new;
end $$;
create trigger gambo_basket_delivery_observed after update of state on public.gambo_signing_challenges
 for each row execute function public.gambo_basket_delivery_observed();
-- Unattempted deliveries are not ambiguous venue submissions. They must not
-- enter the generic observer and become 'unknown' just because an index is empty.
create or replace function public.gambo_lease_execution_recovery(p_limit integer) returns setof public.gambo_signing_challenges language plpgsql set search_path='' as $$
begin
 if p_limit is null or p_limit<1 or p_limit>5 then raise exception 'Invalid recovery bound';end if;
 return query with due as (
  select c.id from public.gambo_signing_challenges c where c.state in ('submitting','submitted','unknown','partially_filled')
   and c.recovery_attempts<8 and c.next_reconcile_at<=now() and c.updated_at<=now()-interval '30 seconds'
   and not exists(select 1 from public.gambo_basket_deliveries x where x.operation_id=c.id and x.attempted_at is null)
  order by c.next_reconcile_at,c.id limit p_limit for update of c skip locked
 ) update public.gambo_signing_challenges c set recovery_lease=gen_random_uuid(),recovery_attempts=c.recovery_attempts+1,next_reconcile_at=now()+interval '2 minutes' from due where c.id=due.id returning c.*;
end $$;
create or replace function public.gambo_lease_basket_children(p_id uuid,p_owner uuid,p_limit integer) returns setof public.gambo_signing_challenges language plpgsql security definer set search_path='' as $$
begin
 if p_limit is null or p_limit<1 or p_limit>5 then raise exception 'Invalid Basket recovery bound';end if;
 return query with due as (
  select c.id from public.gambo_signing_challenges c join public.gambo_basket_children bc on bc.operation_id=c.id
   join public.gambo_basket_operations p on p.id=bc.parent_id and p.owner_id=c.owner_id
  where p.id=p_id and p.owner_id=p_owner and c.state in ('submitting','submitted','unknown','partially_filled')
   and c.recovery_attempts<8 and c.next_reconcile_at<=clock_timestamp() and c.updated_at<=clock_timestamp()-interval '30 seconds'
   and not exists(select 1 from public.gambo_basket_deliveries x where x.operation_id=c.id and x.attempted_at is null)
  order by c.next_reconcile_at,c.id limit p_limit for update of c skip locked
 ) update public.gambo_signing_challenges c set recovery_lease=gen_random_uuid(),recovery_attempts=c.recovery_attempts+1,next_reconcile_at=clock_timestamp()+interval '2 minutes' from due where c.id=due.id returning c.*;
end $$;
revoke all on function public.gambo_basket_delivery_claimed(),public.gambo_basket_delivery_freeze(),public.gambo_basket_delivery_observed(),public.gambo_begin_basket_delivery(uuid,uuid),public.gambo_cancel_basket_unsent(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gambo_begin_basket_delivery(uuid,uuid),public.gambo_cancel_basket_unsent(uuid,uuid) to service_role;

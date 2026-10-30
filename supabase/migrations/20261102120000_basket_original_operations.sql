-- Migration 28. Solo Basket parents coordinate ORIGINAL BUY journals, not another
-- balance, pooled asset, Squad claim, or blanket message-signing authorization.
create table public.gambo_basket_quote_evidence(
 quote_id uuid primary key,owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),
 payload jsonb not null check(octet_length(payload::text)<=524288),created_at timestamptz not null default now()
);
create trigger gambo_basket_evidence_immutable before update or delete on public.gambo_basket_quote_evidence for each row execute function public.gambo_freeze_execution_quote();
create table public.gambo_basket_operations(
 id uuid primary key references public.gambo_buy_quotes(id),owner_id uuid not null references public.gambo_users(id),wallet_id uuid not null references public.gambo_wallets(id),
 draft_id uuid not null references public.gambo_drafts(id),draft_revision_id uuid not null references public.gambo_draft_revisions(id),
 payload jsonb not null check(octet_length(payload::text)<=524288),
 signed_children jsonb,claimed_at timestamptz,created_at timestamptz not null default now(),
 check((claimed_at is null)=(signed_children is null))
);
create table public.gambo_basket_children(
 parent_id uuid not null references public.gambo_basket_operations(id),ordinal integer not null check(ordinal between 0 and 9),
 operation_id uuid not null unique references public.gambo_signing_challenges(id),primary key(parent_id,ordinal)
);
create trigger gambo_basket_children_immutable before update or delete on public.gambo_basket_children for each row execute function public.gambo_freeze_execution_quote();
create function public.gambo_freeze_basket_parent() returns trigger language plpgsql set search_path='' as $$
begin
 if new.id<>old.id or new.owner_id<>old.owner_id or new.wallet_id<>old.wallet_id or new.draft_id<>old.draft_id
  or new.draft_revision_id<>old.draft_revision_id or new.payload is distinct from old.payload or new.created_at<>old.created_at
  or old.claimed_at is not null or new.claimed_at is null or new.signed_children is null then raise exception 'Original Basket parent is immutable';end if;
 return new;
end $$;
create trigger gambo_basket_parent_immutable before update on public.gambo_basket_operations for each row execute function public.gambo_freeze_basket_parent();
alter table public.gambo_basket_quote_evidence enable row level security;
alter table public.gambo_basket_operations enable row level security;
alter table public.gambo_basket_children enable row level security;
revoke all on public.gambo_basket_quote_evidence,public.gambo_basket_operations,public.gambo_basket_children from public,anon,authenticated,service_role;
grant select,insert on public.gambo_basket_quote_evidence to service_role;
grant select on public.gambo_basket_operations,public.gambo_basket_children to service_role;

-- All captured SDK envelopes are persisted BEFORE client signing. A duplicate
-- prepare reads the original parent; it cannot produce replacement salts/IDs.
create function public.gambo_store_basket(p_owner uuid,p_payload jsonb,p_records jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.gambo_buy_quotes; r public.gambo_draft_revisions; w public.gambo_wallets; old public.gambo_basket_operations;
 c jsonb; q public.gambo_execution_quotes; evidence jsonb; i integer:=0; pid uuid:=(p_payload->>'id')::uuid; n integer;
begin
 select * into b from public.gambo_buy_quotes where id=pid and owner_id=p_owner;
 if not found or b.payload->>'mode'<>'basket' or b.payload is distinct from p_payload->'quote' then raise exception 'Original owned Basket quote required';end if;
 select * into w from public.gambo_wallets where id=b.wallet_id and owner_id=p_owner for no key update;
 if not found or w.provisioning_status<>'ready' or lower(w.owner_eoa)<>lower(p_payload->>'ownerEoa') or lower(w.deposit_address)<>lower(p_payload->>'depositWallet') then raise exception 'Original Basket wallet changed';end if;
 select * into old from public.gambo_basket_operations where id=pid and owner_id=p_owner;
 if found then return old.payload;end if;
 select * into r from public.gambo_draft_revisions where id=b.draft_revision_id and owner_id=p_owner;
 select payload into evidence from public.gambo_basket_quote_evidence where quote_id=pid and owner_id=p_owner and wallet_id=w.id;
 n:=jsonb_array_length(p_records);
 if evidence is null or n<2 or n>10 or n<>jsonb_array_length(p_payload->'children') or n<>jsonb_array_length(evidence->'terms'->'children')
  or n<>(select count(*) from public.gambo_execution_quotes where review_quote_id=pid and owner_id=p_owner)
  or p_payload->>'ownerId'<>p_owner::text or p_payload->>'walletId'<>w.id::text or p_payload->>'draftRevisionId'<>r.id::text
  or p_payload->'weightsBps' is distinct from r.payload->'weightsBps' or p_payload->>'budgetUnits' is distinct from r.payload->>'budgetUnits'
  or p_payload->>'settlement'<>'independent' or p_payload->'partialExecution'<>'true'::jsonb or p_payload->'automaticUnwind'<>'false'::jsonb
  or b.expires_at<=clock_timestamp() then raise exception 'Original Basket aggregate mismatch or expired';end if;
 insert into public.gambo_basket_operations(id,owner_id,wallet_id,draft_id,draft_revision_id,payload) values(pid,p_owner,w.id,r.draft_id,r.id,p_payload);
 for c in select value from jsonb_array_elements(p_records) loop
  select * into q from public.gambo_execution_quotes where id=(c->'challenge'->'review'->>'quoteId')::uuid and owner_id=p_owner and wallet_id=w.id and review_quote_id=pid;
  if not found or c->>'ownerId'<>p_owner::text or c->>'walletId'<>w.id::text or c->>'state'<>'awaiting_signature'
   or c->'prepared' is distinct from evidence->'terms'->'children'->i->'prepared'
   or q.payload is distinct from evidence->'terms'->'children'->i->'execution'
   or c->'challenge' is distinct from p_payload->'children'->i->'challenge'
   or c->'prepared'->>'route'<>'clob' or c->'prepared'->>'orderType'<>'FOK'
   or c->'challenge'->'typedData' is distinct from c->'prepared'->'typedData'
   or c->'challenge'->'review'->'order' is distinct from c->'prepared'->'typedData'->'message'->'contents'
   or c->'challenge'->'review'->>'totalDebitUnits' is distinct from q.payload->>'totalDebitUnits'
   or c->'challenge'->'review'->>'budgetUnits' is distinct from q.payload->>'budgetUnits'
   or c->'challenge'->'review'->>'draftRevisionId' is distinct from r.id::text then raise exception 'Original child envelope changed';end if;
  insert into public.gambo_signing_challenges(id,quote_id,owner_id,wallet_id,payload,expires_at) values((c->'challenge'->>'id')::uuid,q.id,p_owner,w.id,c,(c->'challenge'->>'expiresAt')::timestamptz);
  insert into public.gambo_basket_children(parent_id,ordinal,operation_id) values(pid,i,(c->'challenge'->>'id')::uuid);i:=i+1;
 end loop;
 return p_payload;
end $$;

-- One wallet lock, one current draft intent, one immutable aggregate claim. Existing
-- BUY triggers reserve each child's exact maximum debit and handle receipts/FIFO.
-- Allocations above exact debit caps were never spent/reserved; unknown caps stay.
create function public.gambo_claim_basket(p_id uuid,p_owner uuid,p_signatures jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare p public.gambo_basket_operations; n integer; changed integer;
begin
 select * into p from public.gambo_basket_operations where id=p_id and owner_id=p_owner;
 if not found then return false;end if;
 perform 1 from public.gambo_wallets where id=p.wallet_id and owner_id=p_owner and provisioning_status='ready' for no key update;
 if not found then return false;end if;
 perform 1 from public.gambo_drafts d join public.gambo_draft_revisions r on r.draft_id=d.id and r.revision=d.current_revision
  where d.id=p.draft_id and d.owner_id=p_owner and r.id=p.draft_revision_id for update of d;
 if not found then return false;end if;
 select * into p from public.gambo_basket_operations where id=p_id and owner_id=p_owner for update;
 if p.claimed_at is not null or public.gambo_wallet_has_pending(p_owner,p.wallet_id)
  or public.gambo_draft_purchase_state(p_owner,p.draft_id) is distinct from 'clear'
  or (p.payload->'quote'->>'expiresAt')::timestamptz<=clock_timestamp() then return false;end if;
 n:=jsonb_array_length(p.payload->'children');
 if jsonb_typeof(p_signatures) is distinct from 'array' or jsonb_array_length(p_signatures)<>n or exists(
  select 1 from public.gambo_basket_children bc join public.gambo_signing_challenges c on c.id=bc.operation_id
  where bc.parent_id=p_id and (c.state<>'awaiting_signature' or c.expires_at<=clock_timestamp()
   or p_signatures->bc.ordinal->>'challengeId' is distinct from c.id::text
   or not coalesce(p_signatures->bc.ordinal->>'signature' ~ '^0x[0-9a-fA-F]{130}$',false))) then return false;end if;
 update public.gambo_signing_challenges c set state='submitting' from public.gambo_basket_children bc where bc.parent_id=p_id and c.id=bc.operation_id and c.owner_id=p_owner and c.state='awaiting_signature';
 get diagnostics changed=row_count;if changed<>n then raise exception 'Basket child set changed during atomic claim';end if;
 update public.gambo_basket_operations set claimed_at=clock_timestamp(),signed_children=p_signatures where id=p_id;return true;
end $$;
-- Explicitly revoke ONLY a wholly unclaimed aggregate. A signed expiry, missing
-- acknowledgement, absent feed row or process interruption cannot release a claim.
create function public.gambo_revoke_basket(p_id uuid,p_owner uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare p public.gambo_basket_operations; child record;
begin
 select * into p from public.gambo_basket_operations where id=p_id and owner_id=p_owner;
 if not found then return false;end if;
 perform 1 from public.gambo_wallets where id=p.wallet_id and owner_id=p_owner for no key update;
 select * into p from public.gambo_basket_operations where id=p_id and owner_id=p_owner for update;
 if p.claimed_at is not null or exists(select 1 from public.gambo_basket_children b join public.gambo_signing_challenges c on c.id=b.operation_id where b.parent_id=p_id and c.state not in ('awaiting_signature','canceled')) then return false;end if;
 for child in select operation_id from public.gambo_basket_children where parent_id=p_id order by ordinal loop
  if not public.gambo_revoke_unused_authorization(child.operation_id,p_owner) then raise exception 'Basket revoke raced original claim';end if;
 end loop;
 return true;
end $$;
revoke all on function public.gambo_revoke_basket(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gambo_revoke_basket(uuid,uuid) to service_role;
-- Shares the ordinary BUY lease fields: concurrent owner/worker reads cannot
-- race canonical accounting, and exhausted/manual-review originals stay locked.
create function public.gambo_lease_basket_children(p_id uuid,p_owner uuid,p_limit integer) returns setof public.gambo_signing_challenges language plpgsql security definer set search_path='' as $$
begin
 if p_limit is null or p_limit<1 or p_limit>5 then raise exception 'Invalid Basket recovery bound';end if;
 return query with due as (
  select c.id from public.gambo_signing_challenges c join public.gambo_basket_children bc on bc.operation_id=c.id
   join public.gambo_basket_operations p on p.id=bc.parent_id and p.owner_id=c.owner_id
  where p.id=p_id and p.owner_id=p_owner and c.state in ('submitting','submitted','unknown','partially_filled')
   and c.recovery_attempts<8 and c.next_reconcile_at<=clock_timestamp() and c.updated_at<=clock_timestamp()-interval '30 seconds'
  order by c.next_reconcile_at,c.id limit p_limit for update of c skip locked
 ) update public.gambo_signing_challenges c set recovery_lease=gen_random_uuid(),recovery_attempts=c.recovery_attempts+1,next_reconcile_at=clock_timestamp()+interval '2 minutes' from due where c.id=due.id returning c.*;
end $$;
revoke all on function public.gambo_lease_basket_children(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.gambo_lease_basket_children(uuid,uuid,integer) to service_role;
revoke all on function public.gambo_freeze_basket_parent(),public.gambo_store_basket(uuid,jsonb,jsonb),public.gambo_claim_basket(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.gambo_store_basket(uuid,jsonb,jsonb),public.gambo_claim_basket(uuid,uuid,jsonb) to service_role;

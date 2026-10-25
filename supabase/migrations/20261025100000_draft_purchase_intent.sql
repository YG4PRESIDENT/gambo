-- One reviewed BUY intent per owned draft, across revisions/quotes/devices.
-- New quote IDs are not permission to repeat an uncertain or already filled purchase.
create index gambo_buy_quotes_revision_owner_idx on public.gambo_buy_quotes(draft_revision_id, owner_id);
create index gambo_execution_quotes_review_owner_idx on public.gambo_execution_quotes(review_quote_id, owner_id);

create function public.gambo_draft_purchase_state(p_owner uuid, p_draft uuid) returns text
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.gambo_drafts where id=p_draft and owner_id=p_owner) then return null; end if;
  if exists (
    select 1 from public.gambo_signing_challenges c
    join public.gambo_execution_quotes q on q.id=c.quote_id and q.owner_id=c.owner_id
    join public.gambo_buy_quotes b on b.id=q.review_quote_id and b.owner_id=q.owner_id
    join public.gambo_draft_revisions r on r.id=b.draft_revision_id and r.owner_id=b.owner_id
    where c.owner_id=p_owner and r.draft_id=p_draft
      and c.state in ('submitting','submitted','unknown','partially_filled')
  ) then return 'pending'; end if;
  if exists (
    select 1 from public.gambo_signing_challenges c
    join public.gambo_execution_quotes q on q.id=c.quote_id and q.owner_id=c.owner_id
    join public.gambo_buy_quotes b on b.id=q.review_quote_id and b.owner_id=q.owner_id
    join public.gambo_draft_revisions r on r.id=b.draft_revision_id and r.owner_id=b.owner_id
    where c.owner_id=p_owner and r.draft_id=p_draft and (
      c.state='filled' or (case when jsonb_typeof(c.result->'fills')='array' then jsonb_array_length(c.result->'fills') > 0 else false end)
    )
  ) then return 'placed'; end if;
  return 'clear';
end;
$$;

create function public.gambo_quote_purchase_state(p_owner uuid, p_quote uuid) returns text
language plpgsql set search_path = '' as $$
declare draft_id uuid;
begin
  select r.draft_id into draft_id from public.gambo_execution_quotes q
    join public.gambo_buy_quotes b on b.id=q.review_quote_id and b.owner_id=q.owner_id
    join public.gambo_draft_revisions r on r.id=b.draft_revision_id and r.owner_id=b.owner_id
    where q.id=p_quote and q.owner_id=p_owner;
  if not found then return null; end if;
  return public.gambo_draft_purchase_state(p_owner,draft_id);
end;
$$;

create or replace function public.gambo_claim_signature(p_id uuid,p_owner uuid) returns boolean
language plpgsql set search_path = '' as $$
declare draft_id uuid; revision_number integer; claimed uuid;
begin
  select r.draft_id,r.revision into draft_id,revision_number from public.gambo_signing_challenges c
    join public.gambo_execution_quotes q on q.id=c.quote_id and q.owner_id=c.owner_id
    join public.gambo_buy_quotes b on b.id=q.review_quote_id and b.owner_id=q.owner_id
    join public.gambo_draft_revisions r on r.id=b.draft_revision_id and r.owner_id=b.owner_id
    where c.id=p_id and c.owner_id=p_owner and q.review_quote_id=q.id
      and b.payload->>'mode' in ('single','combo');
  -- Basket children require their own aggregate authorization, never standalone claims.
  -- Old unbound review rows cannot start a new purchase. Existing status/replay stays readable.
  if not found then return false; end if;
  -- Lock the durable draft before the challenge: concurrent distinct quotes/revisions
  -- share this serialization point; per-challenge uniqueness alone is insufficient.
  perform 1 from public.gambo_drafts where id=draft_id and owner_id=p_owner and current_revision=revision_number for update;
  if not found or public.gambo_draft_purchase_state(p_owner,draft_id) is distinct from 'clear' then return false; end if;
  update public.gambo_signing_challenges set state='submitting'
    where id=p_id and owner_id=p_owner and state='awaiting_signature' and expires_at > clock_timestamp()
    returning id into claimed;
  return claimed is not null;
end;
$$;

create or replace function public.gambo_freeze_signing_payload() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.payload is distinct from old.payload or new.owner_id <> old.owner_id or new.wallet_id <> old.wallet_id
    or new.id <> old.id or new.quote_id <> old.quote_id or new.expires_at <> old.expires_at or new.created_at <> old.created_at then
    raise exception 'Signing payload and ownership are immutable' using errcode='55000';
  end if;
  if not (
    (old.state='awaiting_signature' and new.state='submitting') or
    (old.state='awaiting_signature' and new.state='canceled'
      and new.result='{"code":"SIGNING_AUTHORIZATION_REVOKED","notSubmitted":true,"fills":[]}'::jsonb) or
    (old.state='submitting' and new.state in ('submitting','submitted','unknown','partially_filled','filled','failed','canceled')) or
    (old.state in ('submitted','unknown') and new.state in ('submitted','unknown','partially_filled','filled','failed','canceled')) or
    (old.state='partially_filled' and new.state in ('partially_filled','filled','canceled'))
  ) then raise exception 'Invalid signing state transition' using errcode='55000'; end if;
  new.updated_at := now();
  if old.state='awaiting_signature' and new.state='submitting' then new.next_reconcile_at := now()+interval '1 minute'; end if;
  return new;
end;
$$;

-- Only revoke BEFORE the first submission claim. No provider API, nonce replacement,
-- open-position eligibility, financial signature, refund or venue cancellation occurs.
create function public.gambo_revoke_unused_authorization(p_id uuid,p_owner uuid) returns boolean
language plpgsql set search_path = '' as $$
begin
  update public.gambo_signing_challenges set state='canceled',
    result='{"code":"SIGNING_AUTHORIZATION_REVOKED","notSubmitted":true,"fills":[]}'::jsonb
    where id=p_id and owner_id=p_owner and state='awaiting_signature';
  if found then return true; end if;
  return exists (select 1 from public.gambo_signing_challenges where id=p_id and owner_id=p_owner
    and state='canceled' and result='{"code":"SIGNING_AUTHORIZATION_REVOKED","notSubmitted":true,"fills":[]}'::jsonb);
end;
$$;

revoke all on function public.gambo_draft_purchase_state(uuid,uuid),public.gambo_quote_purchase_state(uuid,uuid),
  public.gambo_revoke_unused_authorization(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gambo_draft_purchase_state(uuid,uuid),public.gambo_quote_purchase_state(uuid,uuid),
  public.gambo_revoke_unused_authorization(uuid,uuid) to service_role;
-- Existing service-only claim grant is retained by CREATE OR REPLACE.

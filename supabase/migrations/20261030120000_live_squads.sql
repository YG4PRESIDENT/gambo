-- Collaborative context ONLY. No group wallet, pooled balance or admin spending permission.
create table public.squad_rooms(id uuid primary key,creator_id uuid not null references public.gambo_users(id),title text not null check(length(title) between 1 and 80),revision integer not null default 1 check(revision>0),locked boolean not null default false,version bigint not null default 1,created_at timestamptz not null default now());
create table public.squad_members(room_id uuid not null references public.squad_rooms(id),owner_id uuid not null references public.gambo_users(id),public_id uuid not null default gen_random_uuid(),display_name text not null check(length(display_name) between 1 and 24),primary key(room_id,owner_id),unique(room_id,public_id));
create table public.squad_draft_revisions(room_id uuid not null references public.squad_rooms(id),revision integer not null check(revision>0),draft jsonb not null check(octet_length(draft::text)<32000),author_id uuid not null references public.gambo_users(id),created_at timestamptz not null default now(),primary key(room_id,revision));
create trigger squad_revision_immutable before update or delete on public.squad_draft_revisions for each row execute function public.gambo_freeze_execution_quote();
create table public.squad_bindings(owned_revision_id uuid primary key references public.gambo_draft_revisions(id),owner_id uuid not null references public.gambo_users(id),room_id uuid not null,revision integer not null,stance text not null check(stance in ('ride','fade')),source_receipt_id uuid,foreign key(room_id,revision) references public.squad_draft_revisions(room_id,revision));
create trigger squad_binding_immutable before update or delete on public.squad_bindings for each row execute function public.gambo_freeze_execution_quote();
create table public.squad_claims(room_id uuid not null,owner_id uuid not null references public.gambo_users(id),revision integer not null,operation_id uuid not null unique references public.gambo_signing_challenges(id),last_checked_at timestamptz not null default 'epoch',primary key(room_id,owner_id,revision),foreign key(room_id,revision) references public.squad_draft_revisions(room_id,revision));
create table public.squad_receipts(id uuid primary key references public.gambo_signing_challenges(id),room_id uuid not null,owner_id uuid not null references public.gambo_users(id),revision integer not null,stance text not null check(stance in ('ride','fade')),body jsonb not null check(octet_length(body::text)<32000),updated_at timestamptz not null default now(),foreign key(room_id,revision) references public.squad_draft_revisions(room_id,revision));
create table public.squad_events(sequence bigint generated always as identity primary key,id uuid not null default gen_random_uuid() unique,room_id uuid not null references public.squad_rooms(id),kind text not null check(kind in ('joined','edited','locked','buy','sell','redeem')),revision integer not null,body jsonb not null check(octet_length(body::text)<32000),created_at timestamptz not null default now());
create index squad_events_room on public.squad_events(room_id,sequence desc);
create function public.gambo_squad_uid(p_room uuid) returns uuid language plpgsql stable security definer set search_path='' as $$
declare claims jsonb; owner uuid;
begin
 claims:=coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb;
 if claims->>'purpose' is distinct from 'squad-realtime' or claims->>'roomId' is distinct from p_room::text or claims->>'sub' !~ '^[0-9a-fA-F-]{36}$' then return null; end if;
 owner:=(claims->>'sub')::uuid;
 if not exists(select 1 from public.squad_members where room_id=p_room and owner_id=owner) then return null; end if;
 return owner;
exception when others then return null;
end $$;
-- Direct clients cannot mutate picks/receipts. Node verifies Privy, RPCs enforce membership/OCC.
alter table public.squad_rooms enable row level security;
alter table public.squad_members enable row level security;
alter table public.squad_draft_revisions enable row level security;
alter table public.squad_bindings enable row level security;
alter table public.squad_claims enable row level security;
alter table public.squad_receipts enable row level security;
alter table public.squad_events enable row level security;
revoke all on public.squad_rooms,public.squad_members,public.squad_draft_revisions,public.squad_bindings,public.squad_claims,public.squad_receipts,public.squad_events from public,anon,authenticated,service_role;
grant select on public.squad_rooms,public.squad_members,public.squad_draft_revisions,public.squad_bindings,public.squad_claims,public.squad_receipts,public.squad_events to service_role;
grant select(id,title,revision,locked,version,created_at) on public.squad_rooms to authenticated;
grant select(room_id,public_id,display_name) on public.squad_members to authenticated;
grant select(room_id,revision,draft,created_at) on public.squad_draft_revisions to authenticated;
grant select on public.squad_receipts,public.squad_events to authenticated;
create policy squad_room_member_read on public.squad_rooms for select to authenticated using(public.gambo_squad_uid(id) is not null);
create policy squad_members_member_read on public.squad_members for select to authenticated using(public.gambo_squad_uid(room_id) is not null);
create policy squad_drafts_member_read on public.squad_draft_revisions for select to authenticated using(public.gambo_squad_uid(room_id) is not null);
create policy squad_receipt_owner_read on public.squad_receipts for select to authenticated using(owner_id=public.gambo_squad_uid(room_id));
create policy squad_events_member_read on public.squad_events for select to authenticated using(public.gambo_squad_uid(room_id) is not null);
create function public.gambo_squad_mutate(p_owner uuid,p_room uuid,p_kind text,p_revision integer,p_body jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.squad_rooms; member public.squad_members; old jsonb; next jsonb; event_kind text; old_others jsonb; new_others jsonb;
begin
 if not exists(select 1 from public.gambo_users where id=p_owner) or octet_length(p_body::text)>32000 then raise exception 'Verified owner and bounded context required'; end if;
 if p_kind='create' then
  perform pg_advisory_xact_lock(hashtextextended(p_room::text,0));
  select * into r from public.squad_rooms where id=p_room;
  if found then
   if r.creator_id<>p_owner then raise exception 'Original room belongs to another creator'; end if;
   return true; -- original high-entropy room identity, never another room on timeout.
  end if;
  if p_body->'draft'->>'source' is distinct from 'live' or p_body->'draft'->'input'->>'text' is distinct from 'Squad draft' or p_body->'draft'->'input'->>'budgetUnits' is distinct from '25000000' then raise exception 'Public context only'; end if;
  insert into public.squad_rooms(id,creator_id,title) values(p_room,p_owner,p_body->>'title') returning * into r;
  insert into public.squad_members(room_id,owner_id,public_id,display_name) values(p_room,p_owner,(p_body->>'memberId')::uuid,p_body->>'displayName') returning * into member;
  insert into public.squad_draft_revisions values(p_room,1,p_body->'draft',p_owner,now());
  event_kind:='joined';
 else
  select * into r from public.squad_rooms where id=p_room for update;
  if not found then return false; end if;
  select * into member from public.squad_members where room_id=p_room and owner_id=p_owner;
  if p_kind='join' then
   if found then return true; end if;
   if (select count(*) from public.squad_members where room_id=p_room)>=24 then raise exception 'Room full'; end if;
   insert into public.squad_members(room_id,owner_id,display_name) values(p_room,p_owner,p_body->>'displayName') returning * into member;
   event_kind:='joined';
  else
   if member.owner_id is null or r.revision<>p_revision or r.locked then return false; end if;
   select draft into old from public.squad_draft_revisions where room_id=p_room and revision=r.revision;
   if p_kind='lock' then
    if r.creator_id<>p_owner then raise exception 'Only creator locks context'; end if;
    update public.squad_rooms set locked=true where id=p_room;event_kind:='locked';
   elsif p_kind='edit' then
    next:=p_body->'draft';
    if next->>'source' is distinct from 'live' or next->'input'->>'text' is distinct from 'Squad draft' or next->'input'->>'budgetUnits' is distinct from '25000000'
     or jsonb_array_length(next->'picks') not between 1 and 10 or next->'input'->'legs' is distinct from (select jsonb_agg(p->'leg' order by n) from jsonb_array_elements(next->'picks') with ordinality as x(p,n)) then raise exception 'Exact public picks required'; end if;
    select coalesce(jsonb_agg(p order by n),'[]') into old_others from jsonb_array_elements(old->'picks') with ordinality as x(p,n) where p->>'addedBy'<>member.public_id::text;
    select coalesce(jsonb_agg(p order by n),'[]') into new_others from jsonb_array_elements(next->'picks') with ordinality as x(p,n) where p->>'addedBy'<>member.public_id::text;
    if old_others is distinct from new_others then raise exception 'Only pick author can edit their selections'; end if;
    update public.squad_rooms set revision=revision+1 where id=p_room returning * into r;
    insert into public.squad_draft_revisions values(p_room,r.revision,next,p_owner,now());event_kind:='edited';
   else raise exception 'Unknown context action'; end if;
  end if;
 end if;
 update public.squad_rooms set version=version+1 where id=p_room;
 insert into public.squad_events(room_id,kind,revision,body) values(p_room,event_kind,r.revision,jsonb_build_object('memberId',member.public_id,'displayName',member.display_name));
 return true;
end $$;
create function public.gambo_bind_squad(p_owner uuid,p_revision uuid,p_room uuid,p_room_revision integer,p_stance text,p_source uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare r public.squad_rooms; context jsonb; personal jsonb; legs jsonb; old public.squad_bindings;
begin
 select * into r from public.squad_rooms where id=p_room for update;
 if not found or not r.locked or r.revision<>p_room_revision or not exists(select 1 from public.squad_members where room_id=p_room and owner_id=p_owner) then return false; end if;
 select payload into personal from public.gambo_draft_revisions where id=p_revision and owner_id=p_owner;
 if personal is null then return false; end if;
 select draft->'input' into context from public.squad_draft_revisions where room_id=p_room and revision=p_room_revision;
 if p_stance='ride' then legs:=context->'legs'; elsif p_stance='fade' then
  if exists(select 1 from jsonb_array_elements(context->'legs') l where l->>'outcomeIndex' not in ('0','1')) then return false; end if;
  select jsonb_agg(jsonb_set(l,'{outcomeIndex}',to_jsonb(1-(l->>'outcomeIndex')::integer)) order by n) into legs from jsonb_array_elements(context->'legs') with ordinality as x(l,n);
 else return false; end if;
 if personal->'legs' is distinct from legs or personal->'mode' is distinct from context->'mode' or personal->'weightsBps' is distinct from context->'weightsBps' then return false; end if;
 if p_source is not null and not exists(select 1 from public.squad_receipts where id=p_source and room_id=p_room and revision=p_room_revision) then return false; end if;
 select * into old from public.squad_bindings where owned_revision_id=p_revision;
 if found then return old.owner_id=p_owner and old.room_id=p_room and old.revision=p_room_revision and old.stance=p_stance and old.source_receipt_id is not distinct from p_source; end if;
 insert into public.squad_bindings values(p_revision,p_owner,p_room,p_room_revision,p_stance,p_source);return true;
end $$;
-- Atomic room -> wallet -> personal draft locking at the original submission boundary.
create or replace function public.gambo_claim_signature(p_id uuid,p_owner uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare draft_id uuid; revision_number integer; owned_revision uuid; claimed uuid; wallet uuid; binding public.squad_bindings;
begin
 select r.draft_id,r.revision,c.wallet_id,r.id into draft_id,revision_number,wallet,owned_revision from public.gambo_signing_challenges c
  join public.gambo_execution_quotes q on q.id=c.quote_id and q.owner_id=c.owner_id
  join public.gambo_buy_quotes b on b.id=q.review_quote_id and b.owner_id=q.owner_id
  join public.gambo_draft_revisions r on r.id=b.draft_revision_id and r.owner_id=b.owner_id
  where c.id=p_id and c.owner_id=p_owner and q.review_quote_id=q.id and b.payload->>'mode' in ('single','combo');
 if not found then return false; end if;
 select * into binding from public.squad_bindings where owned_revision_id=owned_revision and owner_id=p_owner;
 if found then
  perform 1 from public.squad_rooms where id=binding.room_id and locked and revision=binding.revision for update;
  if not found or not exists(select 1 from public.squad_members where room_id=binding.room_id and owner_id=p_owner)
   or exists(select 1 from public.squad_claims where room_id=binding.room_id and owner_id=p_owner and revision=binding.revision) then return false; end if;
 end if;
 perform 1 from public.gambo_wallets where id=wallet and owner_id=p_owner and chain_id=137 and signature_type=3 and provisioning_status='ready' for no key update;
 if not found or public.gambo_wallet_has_pending(p_owner,wallet) then return false; end if;
 perform 1 from public.gambo_drafts where id=draft_id and owner_id=p_owner and current_revision=revision_number for update;
 if not found or public.gambo_draft_purchase_state(p_owner,draft_id) is distinct from 'clear' then return false; end if;
 update public.gambo_signing_challenges set state='submitting' where id=p_id and owner_id=p_owner and state='awaiting_signature' and expires_at>clock_timestamp() returning id into claimed;
 if claimed is not null and binding.room_id is not null then insert into public.squad_claims(room_id,owner_id,revision,operation_id) values(binding.room_id,p_owner,binding.revision,p_id); end if;
 return claimed is not null;
end $$;
-- Trade cards are computed from original CANONICALLY CONFIRMED fills, never a client body.
create function public.gambo_publish_squad_receipt(p_operation uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare binding public.squad_bindings; op public.gambo_signing_challenges; member public.squad_members; context jsonb; body jsonb; old public.squad_receipts; stake numeric; payout numeric;
begin
 select b.* into binding from public.squad_claims c join public.gambo_signing_challenges s on s.id=c.operation_id and s.owner_id=c.owner_id
  join public.gambo_execution_quotes q on q.id=s.quote_id and q.owner_id=s.owner_id
  join public.squad_bindings b on b.owner_id=c.owner_id and b.owned_revision_id=(q.payload->>'draftRevisionId')::uuid
  where c.operation_id=p_operation;
 if not found then return false; end if;
 perform 1 from public.squad_rooms where id=binding.room_id for update;
 update public.squad_claims set last_checked_at=clock_timestamp() where operation_id=p_operation;
 select * into op from public.gambo_signing_challenges where id=p_operation and owner_id=binding.owner_id;
 if not found or op.state not in ('partially_filled','filled') or coalesce(jsonb_array_length(op.result->'fills'),0)=0 then return false; end if;
 if exists(select 1 from jsonb_array_elements(op.result->'fills') f where f->>'positionId' is distinct from op.payload->'challenge'->'review'->'order'->>'tokenId') then raise exception 'Canonical asset mismatch'; end if;
 select * into member from public.squad_members where room_id=binding.room_id and owner_id=binding.owner_id;
 select draft into context from public.squad_draft_revisions where room_id=binding.room_id and revision=binding.revision;
 select sum((f->>'principalUnits')::numeric+(f->>'platformFeeUnits')::numeric+(f->>'builderFeeUnits')::numeric),sum((f->>'quantityUnits')::numeric) into stake,payout from jsonb_array_elements(op.result->'fills') f;
 body:=jsonb_build_object('memberId',member.public_id,'displayName',member.display_name,'receiptId',p_operation,'stance',binding.stance,'stakeUnits',stake::text,'payoutUnits',payout::text,
  'mode',context->'input'->>'mode','legs',(select jsonb_agg(jsonb_build_object('leg',l,'label',op.payload->'challenge'->'review'->'labels'->>((n-1)::integer)) order by n) from public.gambo_draft_revisions r,jsonb_array_elements(r.payload->'legs') with ordinality as x(l,n) where r.id=binding.owned_revision_id),
  'positionIds','[]'::jsonb,'parentReceiptId',null,'executionState',op.state);
 select * into old from public.squad_receipts where id=p_operation;
 if found and old.body=body then return false; end if;
 insert into public.squad_receipts values(p_operation,binding.room_id,binding.owner_id,binding.revision,binding.stance,body,now()) on conflict(id) do update set body=excluded.body,updated_at=now();
 insert into public.squad_events(room_id,kind,revision,body) values(binding.room_id,'buy',binding.revision,body);
 update public.squad_rooms set version=version+1 where id=binding.room_id;return true;
end $$;
revoke all on function public.gambo_squad_uid(uuid),public.gambo_squad_mutate(uuid,uuid,text,integer,jsonb),public.gambo_bind_squad(uuid,uuid,uuid,integer,text,uuid),public.gambo_publish_squad_receipt(uuid) from public,anon,authenticated;
grant execute on function public.gambo_squad_uid(uuid) to authenticated,service_role;
grant execute on function public.gambo_squad_mutate(uuid,uuid,text,integer,jsonb),public.gambo_bind_squad(uuid,uuid,uuid,integer,text,uuid),public.gambo_publish_squad_receipt(uuid) to service_role;
-- Optional Supabase Broadcast integration; absent on plain local Postgres, never faked.
do $$ begin
 if to_regclass('realtime.messages') is not null then
  execute 'create policy gambo_squad_broadcast_read on realtime.messages for select to authenticated using (extension=''broadcast'' and public.gambo_squad_uid((split_part(realtime.topic(),'':'',2))::uuid) is not null and realtime.topic()=''squad:''||split_part(realtime.topic(),'':'',2))';
 end if;
end $$;

-- Social context/delivery only. No wallet/signing/financial-assessment authority.
create table public.gambo_chat_conversations(
 id uuid primary key,external_key text unique not null,channel text not null check(channel in ('imessage','whatsapp','telegram')),
 realm text not null check(realm in ('sandbox','live')),delivery_mode text not null check(delivery_mode in ('local','flow')),
 owner_scope text,provider_conversation text,created_at timestamptz not null default now()
);
create table public.gambo_chat_inbox(
 event_key text primary key,conversation_id uuid not null references public.gambo_chat_conversations(id),fingerprint text not null,
 text text not null check(length(text)<=4000),message_id text not null,state text not null default 'pending' check(state in ('pending','processing','done','unknown')),
 created_at timestamptz not null default now()
);
create table public.gambo_chat_slips(
 id uuid primary key,conversation_id uuid not null references public.gambo_chat_conversations(id),event_key text unique not null,
 realm text not null check(realm in ('sandbox','live')),room_id uuid,payload jsonb not null check(octet_length(payload::text)<=65536),created_at timestamptz not null default now()
);
create trigger gambo_chat_slip_immutable before update or delete on public.gambo_chat_slips for each row execute function public.gambo_freeze_execution_quote();
create table public.gambo_chat_links(
 conversation_id uuid not null references public.gambo_chat_conversations(id),room_id uuid not null,realm text not null check(realm in ('sandbox','live')),
 owner_scope text not null,share_own_receipts boolean not null default false,primary key(conversation_id,room_id,owner_scope)
);
create table public.gambo_chat_messages(
 id uuid primary key default gen_random_uuid(),conversation_id uuid not null references public.gambo_chat_conversations(id),dedupe_key text unique not null,
 direction text not null check(direction in ('in','out')),kind text not null check(kind in ('basic','typing','reaction','card','receipt')),
 payload jsonb not null check(octet_length(payload::text)<=65536),state text not null check(state in ('received','queued','sending','sent','simulated','unknown','failed')),
 provider_ref text,created_at timestamptz not null default now()
);
create table public.gambo_debug_runs(id uuid primary key,owner_scope text not null,test integer not null check(test between 1 and 5),payload jsonb not null check(octet_length(payload::text)<=65536),created_at timestamptz not null default now());
alter table public.gambo_chat_conversations enable row level security;
alter table public.gambo_chat_inbox enable row level security;
alter table public.gambo_chat_slips enable row level security;
alter table public.gambo_chat_links enable row level security;
alter table public.gambo_chat_messages enable row level security;
alter table public.gambo_debug_runs enable row level security;
revoke all on public.gambo_chat_conversations,public.gambo_chat_inbox,public.gambo_chat_slips,public.gambo_chat_links,public.gambo_chat_messages,public.gambo_debug_runs from public,anon,authenticated,service_role;
grant select,insert,update on public.gambo_chat_conversations,public.gambo_chat_inbox,public.gambo_chat_links,public.gambo_chat_messages to service_role;
grant select,insert on public.gambo_chat_slips,public.gambo_debug_runs to service_role;
create function public.gambo_chat_accept(p_conversation jsonb,p_event jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare old public.gambo_chat_inbox;cid uuid;
begin
 select * into old from public.gambo_chat_inbox where event_key=p_event->>'key';
 if found then if old.fingerprint<>p_event->>'fingerprint' then raise exception 'Original chat event changed';end if;return false;end if;
 insert into public.gambo_chat_conversations(id,external_key,channel,realm,delivery_mode,provider_conversation) values((p_conversation->>'id')::uuid,p_conversation->>'externalKey',p_conversation->>'channel','live',p_conversation->>'deliveryMode',p_conversation->>'providerConversation') on conflict(external_key) do nothing;
 select id into cid from public.gambo_chat_conversations where external_key=p_conversation->>'externalKey';
 insert into public.gambo_chat_inbox(event_key,conversation_id,fingerprint,text,message_id) values(p_event->>'key',cid,p_event->>'fingerprint',p_event->>'text',p_event->>'messageId') on conflict do nothing;
 if not found then return false;end if;
 insert into public.gambo_chat_messages(conversation_id,dedupe_key,direction,kind,payload,state) values
 (cid,p_event->>'key'||':in','in','basic',jsonb_build_object('text',p_event->>'text'),'received'),
 (cid,p_event->>'key'||':reaction','out','reaction',jsonb_build_object('message_id',p_event->>'messageId','emoji','👍'),'queued'),
 (cid,p_event->>'key'||':typing','out','typing','{}','queued');return true;
end $$;
create function public.gambo_chat_claim_inbox(p_key text) returns boolean language plpgsql security definer set search_path='' as $$begin update public.gambo_chat_inbox set state='processing' where event_key=p_key and state='pending';return found;end $$;
create function public.gambo_chat_claim_send(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$begin update public.gambo_chat_messages set state='sending' where id=p_id and state='queued';return found;end $$;
-- Only canonical, owner-opted-in live room receipt events may leave the app.
create function public.gambo_chat_collect_receipts() returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 insert into public.gambo_chat_messages(conversation_id,dedupe_key,direction,kind,payload,state)
 select l.conversation_id,'live:'||e.id::text||':'||md5(e.body::text),'out','receipt',jsonb_build_object('text',coalesce(e.body->>'displayName','Member')||case e.kind when 'buy' then ' locked in' when 'sell' then ' exited early' else ' settled' end,'stakeUnits',e.body->>'stakeUnits','payoutUnits',e.body->>'payoutUnits','roomId',e.room_id,'effect',case when e.kind in ('buy','redeem') then 'confetti' else null end),'queued'
 from public.squad_events e join public.squad_members m on m.room_id=e.room_id and m.public_id::text=e.body->>'memberId'
 join public.gambo_chat_links l on l.room_id=e.room_id and l.realm='live' and l.owner_scope=m.owner_id::text and l.share_own_receipts
 where e.kind in ('buy','sell','redeem') and not exists(select 1 from public.gambo_chat_messages q where q.dedupe_key='live:'||e.id::text||':'||md5(e.body::text))
 order by e.sequence limit 24 on conflict do nothing;get diagnostics n=row_count;return n;
end $$;
revoke all on function public.gambo_chat_accept(jsonb,jsonb),public.gambo_chat_claim_inbox(text),public.gambo_chat_claim_send(uuid),public.gambo_chat_collect_receipts() from public,anon,authenticated;
grant execute on function public.gambo_chat_accept(jsonb,jsonb),public.gambo_chat_claim_inbox(text),public.gambo_chat_claim_send(uuid),public.gambo_chat_collect_receipts() to service_role;

-- Add provider delivery distinctions without rewriting migration 25/history.
alter table public.gambo_chat_conversations add column conversation_type text not null default 'direct' check(conversation_type in ('direct','group'));
alter table public.gambo_chat_messages add column delivery_status text not null default 'unverified' check(delivery_status in ('unverified','accepted','sent','delivered','read','failed'));
create or replace function public.gambo_chat_accept(p_conversation jsonb,p_event jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare old public.gambo_chat_inbox;cid uuid;is_group boolean;
begin
 select * into old from public.gambo_chat_inbox where event_key=p_event->>'key';
 if found then if old.fingerprint<>p_event->>'fingerprint' then raise exception 'Original chat event changed';end if;return false;end if;
 insert into public.gambo_chat_conversations(id,external_key,channel,realm,delivery_mode,provider_conversation,conversation_type) values((p_conversation->>'id')::uuid,p_conversation->>'externalKey',p_conversation->>'channel','live',p_conversation->>'deliveryMode',p_conversation->>'providerConversation',coalesce(p_conversation->>'conversationType','direct')) on conflict(external_key) do nothing;
 select id,conversation_type='group' into cid,is_group from public.gambo_chat_conversations where external_key=p_conversation->>'externalKey';
 insert into public.gambo_chat_inbox(event_key,conversation_id,fingerprint,text,message_id) values(p_event->>'key',cid,p_event->>'fingerprint',p_event->>'text',p_event->>'messageId') on conflict do nothing;
 if not found then select * into old from public.gambo_chat_inbox where event_key=p_event->>'key';if old.fingerprint<>p_event->>'fingerprint' then raise exception 'Original chat event changed';end if;return false;end if;
 insert into public.gambo_chat_messages(conversation_id,dedupe_key,direction,kind,payload,state) values
 (cid,p_event->>'key'||':in','in','basic',jsonb_build_object('text',p_event->>'text'),'received'),
 (cid,p_event->>'key'||':reaction','out','reaction',jsonb_build_object('message_id',p_event->>'messageId','emoji','👍','capabilityNote',case when is_group then 'Flow group tapbacks unsupported; local preview only' else null end),case when is_group then 'failed' else 'queued' end),
 (cid,p_event->>'key'||':typing','out','typing',jsonb_build_object('capabilityNote',case when is_group then 'Flow group typing unsupported; local preview only' else null end),case when is_group then 'failed' else 'queued' end);return true;
end $$;
create or replace function public.gambo_chat_collect_receipts() returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 insert into public.gambo_chat_messages(conversation_id,dedupe_key,direction,kind,payload,state)
 select l.conversation_id,'live:'||l.conversation_id::text||':'||e.id::text||':'||md5(e.body::text),'out','receipt',jsonb_build_object('text',coalesce(e.body->>'displayName','Member')||case e.kind when 'buy' then case when e.body->>'stance'='fade' then ' faded a friend' else ' locked in' end when 'sell' then ' exited early' else ' settled' end,'stakeUnits',e.body->>'stakeUnits','payoutUnits',case when e.body->>'proceedsAttributed'='false' then null else e.body->>'payoutUnits' end,'receiptKind',e.kind,'roomId',e.room_id,'effect',case when e.kind='buy' or (e.kind='redeem' and e.body->>'proceedsAttributed' is distinct from 'false' and coalesce((e.body->>'payoutUnits')::numeric,0)>0) then 'confetti' else null end),'queued'
 from public.squad_events e join public.squad_members m on m.room_id=e.room_id and m.public_id::text=e.body->>'memberId'
 join public.gambo_chat_links l on l.room_id=e.room_id and l.realm='live' and l.owner_scope=m.owner_id::text and l.share_own_receipts
 where e.kind in ('buy','sell','redeem') and not exists(select 1 from public.gambo_chat_messages q where q.dedupe_key='live:'||l.conversation_id::text||':'||e.id::text||':'||md5(e.body::text))
 order by e.sequence limit 24 on conflict do nothing;get diagnostics n=row_count;return n;
end $$;

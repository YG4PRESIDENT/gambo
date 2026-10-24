-- Server-only latest-draft listing. Keep the existing immutable append RPC intact:
-- its DB-owned created_at and identical-revision retry semantics are authoritative.
create index gambo_drafts_owner_updated_idx on public.gambo_drafts(owner_id, updated_at desc, id);

create function public.gambo_list_owned_drafts(p_owner_id uuid)
returns setof public.gambo_draft_revisions
language sql stable security invoker set search_path = '' as $$
  select revision.*
  from public.gambo_drafts draft
  join public.gambo_draft_revisions revision
    on revision.draft_id = draft.id
    and revision.owner_id = draft.owner_id
    and revision.revision = draft.current_revision
  where draft.owner_id = p_owner_id and revision.owner_id = p_owner_id
  order by draft.updated_at desc, draft.id
  limit 100;
$$;

revoke all on function public.gambo_list_owned_drafts(uuid) from public, anon, authenticated;
grant execute on function public.gambo_list_owned_drafts(uuid) to service_role;
-- No new table grants or RLS policies: ordinary DB clients remain denied.

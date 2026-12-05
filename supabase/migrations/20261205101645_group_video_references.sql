-- Technical examples are not player uploads or player records.
-- Drive IDs are configured privately per group after deployment, never seeded in the repository.
create table public.coaching_group_video_references (
  group_id uuid not null references public.coaching_groups(id) on delete cascade,
  drive_id text not null check (drive_id ~ '^[A-Za-z0-9_-]+$'),
  kind text not null check (kind in ('video', 'folder')),
  title text not null check (length(btrim(title)) between 1 and 180),
  sort_order integer not null default 0,
  primary key (group_id, drive_id)
);

alter table public.coaching_group_video_references enable row level security;
revoke all on public.coaching_group_video_references from public, anon, authenticated;
grant select on public.coaching_group_video_references to authenticated;

-- Inspect only the calling user's membership, independently of statistics permissions.
create function private.can_read_group_video_references(p_group_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    private.is_group_coach(p_group_id)
    or exists (
      select 1 from public.coaching_player_accounts a
      join public.coaching_group_players gp on gp.group_id = a.group_id and gp.player_id = a.player_id
      where a.group_id = p_group_id and a.user_id = auth.uid() and gp.active is true
    )
  );
$$;
revoke all on function private.can_read_group_video_references(uuid) from public, anon, authenticated;
grant execute on function private.can_read_group_video_references(uuid) to authenticated;

create policy "group members read technical video references"
on public.coaching_group_video_references for select to authenticated
using (private.can_read_group_video_references(group_id));

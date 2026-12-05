-- Reference notes are shared with the group's members, never with player-video records.
create table public.coaching_group_video_reference_notes (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  drive_id text not null,
  author_user_id uuid not null default auth.uid(),
  note_time_ms integer not null check (note_time_ms >= 0),
  note_text text check (length(note_text) <= 4000),
  snapshot_data_url text check (snapshot_data_url is null or (
    length(snapshot_data_url) <= 3000000 and
    snapshot_data_url ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
  )),
  drawing_data jsonb check (drawing_data is null or octet_length(drawing_data::text) <= 1000000),
  created_at timestamptz not null default now(),
  foreign key (group_id,drive_id) references public.coaching_group_video_references(group_id,drive_id) on delete cascade
);
create index coaching_group_video_reference_notes_reference_idx
  on public.coaching_group_video_reference_notes(group_id,drive_id,note_time_ms);
alter table public.coaching_group_video_reference_notes enable row level security;
revoke all on public.coaching_group_video_reference_notes from public,anon,authenticated;
grant select,delete on public.coaching_group_video_reference_notes to authenticated;
grant insert(group_id,drive_id,note_time_ms,note_text,snapshot_data_url,drawing_data) on public.coaching_group_video_reference_notes to authenticated;
grant update(note_time_ms,note_text,snapshot_data_url,drawing_data) on public.coaching_group_video_reference_notes to authenticated;
create policy "members read reference notes"
on public.coaching_group_video_reference_notes for select to authenticated
using (private.can_read_group_video_references(group_id));
create policy "coaches add reference notes"
on public.coaching_group_video_reference_notes for insert to authenticated
with check (
  private.is_group_coach(group_id) and author_user_id=auth.uid() and
  exists (select 1 from public.coaching_group_video_references r
    where r.group_id=coaching_group_video_reference_notes.group_id
      and r.drive_id=coaching_group_video_reference_notes.drive_id and r.kind='video')
);
create policy "authors edit reference notes"
on public.coaching_group_video_reference_notes for update to authenticated
using (private.is_group_coach(group_id) and author_user_id=auth.uid())
with check (private.is_group_coach(group_id) and author_user_id=auth.uid());
create policy "coaches delete reference notes"
on public.coaching_group_video_reference_notes for delete to authenticated
using (private.is_group_coach(group_id));

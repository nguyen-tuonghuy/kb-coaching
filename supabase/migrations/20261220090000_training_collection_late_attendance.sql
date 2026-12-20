-- Extend the roster on positive attendance corrections only. Keep the original
-- snapshot on removal, repeated saves or account changes, as at collection opening.
create function private.add_present_player_to_open_collections()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and old.present then return null; end if;

  -- Workspace editing rights alone do not authorize assigning player tasks.
  -- Serialize with retrieval on the same collection rows, in a stable order.
  insert into public.training_player_collection_players(session_id,occurrence_id,player_id,user_id)
  select c.session_id,c.occurrence_id,new.player_id,a.user_id
  from public.training_player_collections c
  join public.training_sessions s on s.id=c.session_id
  join public.coaching_group_coaches coach on coach.group_id=s.group_id and coach.user_id=auth.uid()
  join public.training_exercise_occurrences o on o.session_id=c.session_id and o.id=c.occurrence_id
    and o.active and o.collects_stats
  join public.coaching_group_players gp on gp.group_id=s.group_id and gp.player_id=new.player_id and gp.active
  left join public.coaching_player_accounts a on a.group_id=gp.group_id and a.player_id=gp.player_id
  where c.session_id=new.session_id and c.state='open'
    -- Submission identifies a player by the account captured in the roster.
    and not exists (
      select 1 from public.training_player_collection_players cp
      where cp.session_id=c.session_id and cp.occurrence_id=c.occurrence_id and cp.user_id=a.user_id
    )
  order by c.occurrence_id
  for update of c
  on conflict (session_id,occurrence_id,player_id) do nothing;
  return null;
end $$;

revoke all on function private.add_present_player_to_open_collections() from public,anon,authenticated;

create trigger trg_training_collection_late_attendance
after insert or update of present on public.training_attendance
for each row when (new.present)
execute function private.add_present_player_to_open_collections();

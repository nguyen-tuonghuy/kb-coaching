begin;

-- Keep a short-lived fingerprint, not a second copy of deleted video data.
-- Only this specific removal path creates a guard. Ordinary deletes are unchanged.
create table private.player_video_trash_guard (
  fingerprint bytea primary key,
  expires_at timestamptz not null
);
alter table private.player_video_trash_guard enable row level security;
revoke all on private.player_video_trash_guard from public,anon,authenticated;
create index player_video_trash_expiry on private.player_video_trash_guard(expires_at);

-- Sync and finalization can both use a Drive listing taken before trashing.
-- Serialize by file before the unique constraint is checked. A waiting INSERT
-- sees the guard committed by the remover (PostgREST READ COMMITTED).
create function private.prevent_trashed_video_import()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.drive_file_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.drive_file_id,120021));
  if exists(select 1 from private.player_video_trash_guard g
      where g.fingerprint=sha256(convert_to(new.drive_file_id,'UTF8')) and g.expires_at>clock_timestamp()) then
    raise exception 'Vidéo retirée' using errcode='PT409';
  end if;
  return new;
end $$;
revoke all on function private.prevent_trashed_video_import() from public,anon,authenticated;
create trigger prevent_trashed_video_import before insert on public.coaching_player_videos
  for each row execute function private.prevent_trashed_video_import();

-- Edge only. Actor comes from auth.getUser(), never from the request body.
-- No video: return eligible IDs. With a video: resolve the exact Drive file,
-- verify the Drive path before PATCH and recheck it again after confirmation.
create function public.player_video_trash(
  p_actor uuid,p_group_id uuid,p_player_id uuid,p_video_id uuid default null,
  p_path text[] default null,p_folder text default null,p_confirmed boolean default false
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  is_coach boolean;
  folder text;
  file_id text;
  ids jsonb;
begin
  if p_actor is null or (p_confirmed and (p_video_id is null or p_path is null)) then return null; end if;
  if p_confirmed then
    perform pg_advisory_xact_lock(hashtextextended(p_path[1],120021));
  end if;
  select exists(select 1 from public.coaching_group_coaches c
    where c.group_id=p_group_id and c.user_id=p_actor) into is_coach;
  if not is_coach and not exists(select 1 from public.coaching_player_accounts a
    where a.group_id=p_group_id and a.player_id=p_player_id and a.user_id=p_actor) then
    return null;
  end if;
  select l.drive_folder_id into folder from public.coaching_player_drive_links l
    join public.coaching_group_players gp using(group_id,player_id)
    where gp.active and l.group_id=p_group_id and l.player_id=p_player_id;
  if folder is null or folder !~ '^[A-Za-z0-9_-]+$' then return null; end if;

  if p_video_id is null then
    select coalesce(jsonb_agg(v.id),'[]'::jsonb) into ids
    from public.coaching_player_videos v
    where v.group_id=p_group_id and v.player_id=p_player_id
      and (is_coach or v.uploaded_by=p_actor) and v.drive_file_id ~ '^[A-Za-z0-9_-]+$'
      and not exists(select 1 from public.coaching_group_video_references r
        where r.drive_id in (v.drive_file_id,folder));
    return jsonb_build_object('video_ids',ids);
  end if;

  select v.drive_file_id into file_id from public.coaching_player_videos v
  where v.id=p_video_id and v.group_id=p_group_id and v.player_id=p_player_id
    and (is_coach or v.uploaded_by=p_actor);
  if file_id is null or file_id !~ '^[A-Za-z0-9_-]+$' or file_id=folder then return null; end if;
  if p_path is null then
    p_path:=array[file_id,folder];
  elsif p_folder is distinct from folder or p_path[1] is distinct from file_id
    or array_position(p_path,folder) is null then
    return null;
  end if;
  if exists(select 1 from public.coaching_group_video_references r where r.drive_id=any(p_path))
    or exists(select 1 from public.coaching_player_drive_links l
      where l.drive_folder_id=any(p_path) and (l.group_id,l.player_id)<>(p_group_id,p_player_id))
  then return null; end if;

  if not p_confirmed then
    return jsonb_build_object('file_id',file_id,'folder',folder);
  end if;

  delete from public.coaching_player_videos v
  where v.id=p_video_id and v.group_id=p_group_id and v.player_id=p_player_id
    and v.drive_file_id=file_id and (is_coach or v.uploaded_by=p_actor);
  if not found then return null; end if;
  delete from private.player_video_trash_guard where expires_at<=clock_timestamp();
  insert into private.player_video_trash_guard(fingerprint,expires_at)
    values(sha256(convert_to(file_id,'UTF8')),clock_timestamp()+interval '30 minutes')
    on conflict(fingerprint) do update set expires_at=excluded.expires_at;
  return jsonb_build_object('ok',true,'video_id',p_video_id);
end $$;
revoke all on function public.player_video_trash(uuid,uuid,uuid,uuid,text[],text,boolean) from public,anon,authenticated;
grant execute on function public.player_video_trash(uuid,uuid,uuid,uuid,text[],text,boolean) to service_role;
commit;

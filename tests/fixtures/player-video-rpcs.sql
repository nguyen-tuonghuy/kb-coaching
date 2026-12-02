-- Read-only snapshot of the deployed video RPCs for the local privilege regression suite.
CREATE OR REPLACE FUNCTION public.add_player_video_note(p_group_id uuid, p_video_id uuid, p_note_time_ms integer, p_note_text text DEFAULT NULL::text, p_snapshot_data_url text DEFAULT NULL::text, p_drawing_data jsonb DEFAULT '[]'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_video record;
  v_id uuid;
  v_text text;
begin
  if auth.uid() is null or not private.is_group_coach(p_group_id) then
    raise exception 'Accès entraîneur refusé';
  end if;

  select v.id, v.player_id
  into v_video
  from public.coaching_player_videos v
  where v.id = p_video_id
    and v.group_id = p_group_id;

  if v_video.id is null then
    raise exception 'Vidéo introuvable';
  end if;

  v_text := nullif(btrim(coalesce(p_note_text,'')), '');
  if v_text is not null and char_length(v_text) > 4000 then
    raise exception 'Commentaire trop long';
  end if;

  insert into public.coaching_player_video_notes(
    group_id, video_id, player_id, author_user_id,
    note_time_ms, note_text, snapshot_data_url, drawing_data
  )
  values(
    p_group_id, p_video_id, v_video.player_id, auth.uid(),
    greatest(coalesce(p_note_time_ms,0),0),
    v_text,
    p_snapshot_data_url,
    coalesce(p_drawing_data, '[]'::jsonb)
  )
  returning id into v_id;

  return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.delete_player_video_note(p_group_id uuid, p_note_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if auth.uid() is null or not private.is_group_coach(p_group_id) then
    raise exception 'Accès entraîneur refusé';
  end if;

  delete from public.coaching_player_video_notes
  where id = p_note_id
    and group_id = p_group_id;

  if not found then
    raise exception 'Repère introuvable';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.mark_player_video_seen(p_group_id uuid, p_video_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if auth.uid() is null or not private.is_group_coach(p_group_id) then raise exception 'Accès entraîneur refusé'; end if;
  if not exists(select 1 from public.coaching_player_videos v where v.id=p_video_id and v.group_id=p_group_id)
  then raise exception 'Vidéo introuvable'; end if;
  insert into public.coaching_player_video_reads(video_id,user_id) values(p_video_id,auth.uid())
  on conflict(video_id,user_id) do update set seen_at=now();
  update public.coaching_player_videos set status='seen'
  where id=p_video_id and group_id=p_group_id and status='new';
end $function$;

CREATE OR REPLACE FUNCTION public.update_player_video_note(p_group_id uuid, p_note_id uuid, p_note_time_ms integer, p_note_text text DEFAULT NULL::text, p_snapshot_data_url text DEFAULT NULL::text, p_drawing_data jsonb DEFAULT '[]'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_text text;
begin
  if auth.uid() is null or not private.is_group_coach(p_group_id) then
    raise exception 'Accès entraîneur refusé';
  end if;

  v_text := nullif(btrim(coalesce(p_note_text,'')), '');
  if v_text is not null and char_length(v_text) > 4000 then
    raise exception 'Commentaire trop long';
  end if;

  update public.coaching_player_video_notes
  set
    note_time_ms = greatest(coalesce(p_note_time_ms,0),0),
    note_text = v_text,
    snapshot_data_url = p_snapshot_data_url,
    drawing_data = coalesce(p_drawing_data,'[]'::jsonb),
    updated_at = now()
  where id = p_note_id
    and group_id = p_group_id
    and author_user_id = auth.uid();

  if not found then
    raise exception 'Repère introuvable ou non modifiable';
  end if;
end
$function$;

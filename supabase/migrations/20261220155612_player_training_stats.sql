-- Personal training data never requires access to the group leaderboard.
CREATE FUNCTION public.get_player_training_stats(p_group_id uuid, p_player_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_player uuid;
  v_name text;
  v_group text;
  v_dataset jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Connexion requise' USING errcode='42501';
  END IF;

  SELECT gp.player_id,p.display_name,g.name INTO STRICT v_player,v_name,v_group
  FROM public.coaching_group_players gp
  JOIN public.coaching_groups g ON g.id=gp.group_id
  JOIN public.players p ON p.id=gp.player_id
  WHERE gp.group_id=p_group_id AND gp.active
    AND NOT EXISTS (
      SELECT 1 FROM private.training_stats_player_aliases a
      WHERE a.group_id=gp.group_id AND a.player_id=gp.player_id AND a.hidden_from_stats
    )
    AND (
      (p_player_id IS NULL AND EXISTS (
        SELECT 1 FROM public.coaching_player_accounts a
        WHERE a.group_id=gp.group_id AND a.player_id=gp.player_id AND a.user_id=v_uid
      ))
      OR (gp.player_id=p_player_id AND EXISTS (
        SELECT 1 FROM public.coaching_group_coaches c
        WHERE c.group_id=gp.group_id AND c.user_id=v_uid
      ))
    );

  WITH sessions AS (
    SELECT s.id,s.trained_on
    FROM public.training_sessions s
    WHERE s.group_id=p_group_id
      AND s.trained_on <= (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date
      AND (NOT s.attendance_planned OR s.attendance_started_at IS NOT NULL)
  )
  SELECT jsonb_build_object(
    'player_name',v_name,'group_name',v_group,
    'attendance',coalesce((
      SELECT jsonb_agg(jsonb_build_object('trained_on',s.trained_on,'present',a.present)
        ORDER BY s.trained_on DESC,s.id)
      FROM public.training_attendance a JOIN sessions s ON s.id=a.session_id
      WHERE a.player_id=v_player
    ),'[]'::jsonb),
    'results',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'trained_on',s.trained_on,'exercise_id',e.id,'exercise_name',e.name,
        'measurement_type',e.measurement_type,'successes',r.successes,'attempts',r.attempts,
        'direct_faults',r.direct_faults,'numeric_value',r.numeric_value)
        ORDER BY s.trained_on DESC,r.created_at DESC NULLS LAST,s.id,r.id)
      FROM public.training_results r JOIN sessions s ON s.id=r.session_id
      JOIN public.exercises e ON e.id=r.exercise_id
      WHERE r.player_id=v_player
    ),'[]'::jsonb)
  ) INTO v_dataset;
  RETURN v_dataset;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'Accès aux statistiques personnelles refusé' USING errcode='42501';
END;
$function$;

REVOKE ALL ON FUNCTION public.get_player_training_stats(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_player_training_stats(uuid,uuid) TO authenticated;

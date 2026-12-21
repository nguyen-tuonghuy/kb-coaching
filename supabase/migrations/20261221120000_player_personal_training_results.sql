-- Resultats personnels d'entrainement declares par un joueur.
-- Table dediee : ces lignes ne sont jamais lues par les statistiques collectives,
-- les classements, les seances officielles ou les collectes/verrouillages officiels.
-- Le catalogue d'exercices est actuellement global et lisible par tout compte
-- authentifie (les migrations du catalogue n'appliquent aucun filtrage par groupe).

begin;

create schema if not exists private;

-- Filet de securite pour les harnais locaux qui appliquent cette migration isolement.
-- En production, cette table est deja creee par 20261124173651 et 20261220115427.
create table if not exists private.training_stats_player_aliases (
  group_id uuid not null references public.coaching_groups(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  alias_number integer not null check (alias_number > 0),
  created_at timestamptz not null default now(),
  hidden_from_stats boolean not null default false,
  primary key (group_id, player_id),
  unique (group_id, alias_number)
);
alter table private.training_stats_player_aliases
  add column if not exists hidden_from_stats boolean not null default false;

create table if not exists public.training_personal_results (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.coaching_groups(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete restrict,
  trained_on date not null default current_date,
  variant text,
  successes integer,
  attempts integer,
  direct_faults integer,
  numeric_value numeric,
  note text,
  client_request_id uuid not null,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint training_personal_results_counts_check check (
    (successes is null or successes >= 0)
    and (attempts is null or attempts >= 0)
    and (direct_faults is null or direct_faults >= 0)
    and (numeric_value is null or numeric_value >= 0)
    and (successes is not null or attempts is not null or direct_faults is not null or numeric_value is not null)
  ),
  constraint training_personal_results_shape_check check (
    numeric_value is null
    or (successes is null and attempts is null and direct_faults is null)
  ),
  constraint training_personal_results_attempts_check check (
    attempts is null
    or (coalesce(successes, 0)::bigint + coalesce(direct_faults, 0)::bigint <= attempts)
  ),
  constraint training_personal_results_variant_length_check check (
    variant is null or char_length(variant) <= 120
  ),
  constraint training_personal_results_note_length_check check (
    note is null or char_length(note) <= 2000
  ),
  unique (group_id, player_id, client_request_id)
);
-- Compatibilité avec une première exécution de cette migration qui aurait
-- créé l'ancienne unicité limitée au joueur.
alter table public.training_personal_results
  drop constraint if exists training_personal_results_player_id_client_request_id_key;
create unique index if not exists training_personal_results_group_player_request_unique
  on public.training_personal_results(group_id, player_id, client_request_id);

create index if not exists training_personal_results_group_player_date_idx
  on public.training_personal_results(group_id, player_id, trained_on desc, created_at desc);
create index if not exists training_personal_results_player_date_idx
  on public.training_personal_results(player_id, trained_on desc, created_at desc);
create index if not exists training_personal_results_group_date_idx
  on public.training_personal_results(group_id, trained_on desc);
create index if not exists training_personal_results_exercise_idx
  on public.training_personal_results(exercise_id);

create or replace function public.touch_training_personal_result()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_training_personal_results_touch on public.training_personal_results;
create trigger trg_training_personal_results_touch
before insert or update on public.training_personal_results
for each row execute function public.touch_training_personal_result();
revoke all on function public.touch_training_personal_result() from public, anon, authenticated;

alter table public.training_personal_results enable row level security;

revoke all on table public.training_personal_results from public, anon, authenticated;
grant select on table public.training_personal_results to authenticated;

drop policy if exists "training personal results owner read" on public.training_personal_results;
create policy "training personal results owner read"
on public.training_personal_results for select to authenticated
using (
  exists (
    select 1 from public.coaching_player_accounts a
    where a.group_id = training_personal_results.group_id
      and a.player_id = training_personal_results.player_id
      and a.user_id = auth.uid()
  )
);

drop policy if exists "training personal results group coaches read" on public.training_personal_results;
create policy "training personal results group coaches read"
on public.training_personal_results for select to authenticated
using (
  exists (
    select 1 from public.coaching_group_coaches c
    where c.group_id = training_personal_results.group_id
      and c.user_id = auth.uid()
  )
  and exists (
    select 1 from public.coaching_group_players gp
    where gp.group_id = training_personal_results.group_id
      and gp.player_id = training_personal_results.player_id
      and gp.active = true
  )
);

create or replace function private.training_personal_result_payload(p_row public.training_personal_results)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_row.id,
    'trained_on', p_row.trained_on,
    'exercise_id', p_row.exercise_id,
    'exercise_name', e.name,
    'measurement_type', e.measurement_type,
    'successes', p_row.successes,
    'attempts', p_row.attempts,
    'direct_faults', p_row.direct_faults,
    'numeric_value', p_row.numeric_value,
    'variant', p_row.variant,
    'note', p_row.note,
    'version', p_row.version,
    'created_at', p_row.created_at,
    'updated_at', p_row.updated_at,
    'source', 'personal',
    'declared_by_player', true
  )
  from public.exercises e
  where e.id = p_row.exercise_id;
$$;

revoke all on function private.training_personal_result_payload(public.training_personal_results) from public, anon, authenticated;

-- Vue individuelle existante : ajoute les resultats personnels du joueur cible.
-- Les resultats officiels restent dans "results" (source = group) ; les resultats
-- personnels sont dans "personal_results" (source = personal) et ne concernent
-- que le joueur cible dans ce groupe.
CREATE OR REPLACE FUNCTION public.get_player_training_stats(p_group_id uuid, p_player_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_player uuid;
  v_name text;
  v_group text;
  v_dataset jsonb;
  v_active_membership boolean := false;
  v_can_read_official boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Connexion requise' USING errcode='42501';
  END IF;

  IF p_player_id IS NULL THEN
    -- Un compte joueur conserve l'accès à ses propres résultats personnels
    -- après son retrait du groupe. L'appartenance active reste requise pour
    -- lire les présences et les résultats officiels historiques.
    SELECT a.player_id,p.display_name,g.name,coalesce(gp.active,false),
      NOT coalesce((
        SELECT (to_jsonb(alias_row)->>'hidden_from_stats')::boolean
        FROM private.training_stats_player_aliases alias_row
        WHERE alias_row.group_id=a.group_id AND alias_row.player_id=a.player_id
      ),false)
    INTO STRICT v_player,v_name,v_group,v_active_membership,v_can_read_official
    FROM public.coaching_player_accounts a
    JOIN public.coaching_groups g ON g.id=a.group_id
    JOIN public.players p ON p.id=a.player_id
    LEFT JOIN public.coaching_group_players gp
      ON gp.group_id=a.group_id AND gp.player_id=a.player_id
    WHERE a.group_id=p_group_id AND a.user_id=v_uid;
    v_can_read_official := v_active_membership AND v_can_read_official;
  ELSE
    SELECT gp.player_id,p.display_name,g.name,true
    INTO STRICT v_player,v_name,v_group,v_active_membership
    FROM public.coaching_group_players gp
    JOIN public.coaching_groups g ON g.id=gp.group_id
    JOIN public.players p ON p.id=gp.player_id
    WHERE gp.group_id=p_group_id AND gp.player_id=p_player_id AND gp.active
      AND NOT coalesce((
        SELECT (to_jsonb(alias_row)->>'hidden_from_stats')::boolean
        FROM private.training_stats_player_aliases alias_row
        WHERE alias_row.group_id=gp.group_id AND alias_row.player_id=gp.player_id
      ),false)
      AND EXISTS (
        SELECT 1 FROM public.coaching_group_coaches c
        WHERE c.group_id=gp.group_id AND c.user_id=v_uid
      );
    v_can_read_official := true;
  END IF;

  WITH sessions AS (
    SELECT s.id,s.trained_on
    FROM public.training_sessions s
    WHERE s.group_id=p_group_id
      AND s.trained_on <= (statement_timestamp() AT TIME ZONE 'Europe/Paris')::date
      AND (NOT coalesce((to_jsonb(s)->>'attendance_planned')::boolean,false)
        OR (to_jsonb(s)->>'attendance_started_at') IS NOT NULL)
  )
  SELECT jsonb_build_object(
    'player_name',v_name,'group_name',v_group,
    'viewer_role',CASE WHEN p_player_id IS NULL THEN 'player' ELSE 'coach' END,
    'attendance',coalesce((
      SELECT jsonb_agg(jsonb_build_object('trained_on',s.trained_on,'present',a.present)
        ORDER BY s.trained_on DESC,s.id)
      FROM public.training_attendance a JOIN sessions s ON s.id=a.session_id
      WHERE v_can_read_official AND a.player_id=v_player
    ),'[]'::jsonb),
    'results',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'trained_on',s.trained_on,'exercise_id',e.id,'exercise_name',e.name,
        'measurement_type',e.measurement_type,'successes',r.successes,'attempts',r.attempts,
        'direct_faults',(to_jsonb(r)->>'direct_faults')::integer,'numeric_value',r.numeric_value,
        'variant',to_jsonb(r)->>'variant','source','group')
        ORDER BY s.trained_on DESC,(to_jsonb(r)->>'created_at')::timestamptz DESC NULLS LAST,s.id,r.id)
      FROM public.training_results r JOIN sessions s ON s.id=r.session_id
      JOIN public.exercises e ON e.id=r.exercise_id
      WHERE v_can_read_official AND r.player_id=v_player
    ),'[]'::jsonb),
    'personal_results',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id',pr.id,'trained_on',pr.trained_on,'exercise_id',pr.exercise_id,
        'exercise_name',e.name,'measurement_type',e.measurement_type,
        'successes',pr.successes,'attempts',pr.attempts,'direct_faults',pr.direct_faults,
        'numeric_value',pr.numeric_value,'variant',pr.variant,'note',pr.note,
        'version',pr.version,'created_at',pr.created_at,'updated_at',pr.updated_at,
        'source','personal','declared_by_player',true)
        ORDER BY pr.trained_on DESC,pr.created_at DESC,pr.id)
      FROM public.training_personal_results pr
      JOIN public.exercises e ON e.id=pr.exercise_id
      WHERE pr.group_id=p_group_id AND pr.player_id=v_player
    ),'[]'::jsonb),
    'exercises',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id',e.id,'name',e.name,'measurement_type',e.measurement_type)
        ORDER BY e.name,e.id)
      FROM public.exercises e
      WHERE coalesce((to_jsonb(e)->>'active')::boolean,true)
    ),'[]'::jsonb)
  ) INTO v_dataset;
  RETURN v_dataset;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'Accès aux statistiques personnelles refusé' USING errcode='42501';
END;
$function$;

revoke all on function public.get_player_training_stats(uuid,uuid) from public, anon;
grant execute on function public.get_player_training_stats(uuid,uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.save_my_training_personal_result(
  p_group_id uuid,
  p_result_id uuid,
  p_exercise_id uuid,
  p_trained_on date,
  p_variant text,
  p_successes integer,
  p_attempts integer,
  p_direct_faults integer,
  p_numeric_value numeric,
  p_note text,
  p_client_request_id uuid,
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_player uuid;
  v_row public.training_personal_results;
  v_existing public.training_personal_results;
  v_measure text;
  v_variant text;
  v_note text;
  v_trained_on date;
  v_conflict boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Connexion requise' USING errcode='42501';
  END IF;
  IF p_group_id IS NULL OR p_exercise_id IS NULL THEN
    RAISE EXCEPTION 'Groupe et exercice requis' USING errcode='22023';
  END IF;
  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Identifiant de requête requis' USING errcode='22023';
  END IF;

  SELECT gp.player_id INTO v_player
  FROM public.coaching_player_accounts a
  JOIN public.coaching_group_players gp ON gp.group_id=a.group_id AND gp.player_id=a.player_id
  WHERE a.group_id=p_group_id AND a.user_id=v_uid AND gp.active
  LIMIT 1;
  IF v_player IS NULL THEN
    RAISE EXCEPTION 'Accès joueur refusé' USING errcode='42501';
  END IF;

  -- Rejeu idempotent d'une requête déjà enregistrée (double soumission réseau).
  SELECT * INTO v_existing
  FROM public.training_personal_results r
  WHERE r.group_id=p_group_id AND r.player_id=v_player
    AND r.client_request_id=p_client_request_id;
  IF FOUND THEN
    IF p_result_id IS NOT NULL AND p_result_id<>v_existing.id THEN
      RAISE EXCEPTION 'Identifiant de requête déjà utilisé' USING errcode='23505';
    END IF;
    RETURN jsonb_build_object('status','saved','result',private.training_personal_result_payload(v_existing));
  END IF;

  SELECT e.measurement_type INTO v_measure
  FROM public.exercises e
  WHERE e.id=p_exercise_id
    AND coalesce((to_jsonb(e)->>'active')::boolean,true);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Exercice introuvable' USING errcode='P0002';
  END IF;

  v_trained_on := coalesce(p_trained_on,(statement_timestamp() AT TIME ZONE 'Europe/Paris')::date);
  v_variant := nullif(btrim(coalesce(p_variant,'')),'');
  v_note := nullif(btrim(coalesce(p_note,'')),'');
  IF v_variant IS NOT NULL AND char_length(v_variant)>120 THEN
    RAISE EXCEPTION 'Variante trop longue' USING errcode='22023';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note)>2000 THEN
    RAISE EXCEPTION 'Commentaire trop long' USING errcode='22023';
  END IF;
  IF (p_successes IS NOT NULL AND p_successes<0)
     OR (p_attempts IS NOT NULL AND p_attempts<0)
     OR (p_direct_faults IS NOT NULL AND p_direct_faults<0) THEN
    RAISE EXCEPTION 'Valeur invalide' USING errcode='22023';
  END IF;

  IF v_measure='success_attempts' THEN
    IF p_numeric_value IS NOT NULL THEN
      RAISE EXCEPTION 'Valeur numérique inattendue' USING errcode='22023';
    END IF;
    IF p_successes IS NULL AND p_attempts IS NULL AND p_direct_faults IS NULL THEN
      RAISE EXCEPTION 'Saisis au moins une valeur' USING errcode='22023';
    END IF;
    IF p_attempts IS NOT NULL
       AND coalesce(p_successes,0)::bigint + coalesce(p_direct_faults,0)::bigint > p_attempts THEN
      RAISE EXCEPTION 'Les réussites et les fautes directes ne peuvent pas dépasser les tentatives.' USING errcode='22023';
    END IF;
  ELSE
    IF p_successes IS NOT NULL OR p_attempts IS NOT NULL OR p_direct_faults IS NOT NULL THEN
      RAISE EXCEPTION 'Compteurs inattendus pour ce type de mesure' USING errcode='22023';
    END IF;
    IF p_numeric_value IS NULL THEN
      RAISE EXCEPTION 'Valeur numérique requise' USING errcode='22023';
    END IF;
    IF p_numeric_value<0
       OR (v_measure='rating_5' AND p_numeric_value>5)
       OR (v_measure='rating_10' AND p_numeric_value>10) THEN
      RAISE EXCEPTION 'Valeur hors limites' USING errcode='22023';
    END IF;
  END IF;

  IF p_result_id IS NULL THEN
    INSERT INTO public.training_personal_results AS r
      (group_id,player_id,exercise_id,trained_on,variant,successes,attempts,direct_faults,numeric_value,note,client_request_id)
    VALUES
      (p_group_id,v_player,p_exercise_id,v_trained_on,v_variant,p_successes,p_attempts,p_direct_faults,p_numeric_value,v_note,p_client_request_id)
    ON CONFLICT (group_id,player_id,client_request_id) DO NOTHING
    RETURNING r.* INTO v_row;
    IF NOT FOUND THEN
      SELECT * INTO v_row
      FROM public.training_personal_results r
       WHERE r.group_id=p_group_id AND r.player_id=v_player
         AND r.client_request_id=p_client_request_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Enregistrement impossible' USING errcode='P0001';
      END IF;
      IF p_result_id IS NOT NULL AND p_result_id<>v_row.id THEN
        RAISE EXCEPTION 'Identifiant de requête déjà utilisé' USING errcode='23505';
      END IF;
    END IF;
  ELSE
    SELECT * INTO v_row
    FROM public.training_personal_results r
    WHERE r.id=p_result_id AND r.group_id=p_group_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Résultat personnel introuvable' USING errcode='P0002';
    END IF;
    IF v_row.player_id<>v_player THEN
      RAISE EXCEPTION 'Accès refusé' USING errcode='42501';
    END IF;
    IF p_expected_version IS NULL OR p_expected_version<>v_row.version THEN
      v_conflict := true;
    ELSE
      UPDATE public.training_personal_results r SET
        exercise_id=p_exercise_id,
        trained_on=v_trained_on,
        variant=v_variant,
        successes=p_successes,
        attempts=p_attempts,
        direct_faults=p_direct_faults,
        numeric_value=p_numeric_value,
        note=v_note
      WHERE r.id=v_row.id
      RETURNING r.* INTO v_row;
    END IF;
  END IF;

  IF v_conflict THEN
    RETURN jsonb_build_object('status','conflict','version',v_row.version,
      'result',private.training_personal_result_payload(v_row));
  END IF;
  RETURN jsonb_build_object('status','saved','result',private.training_personal_result_payload(v_row));
END;
$function$;

revoke all on function public.save_my_training_personal_result(uuid,uuid,uuid,date,text,integer,integer,integer,numeric,text,uuid,integer) from public, anon;
grant execute on function public.save_my_training_personal_result(uuid,uuid,uuid,date,text,integer,integer,integer,numeric,text,uuid,integer) to authenticated;

CREATE OR REPLACE FUNCTION public.delete_my_training_personal_result(
  p_group_id uuid,
  p_result_id uuid,
  p_expected_version integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_player uuid;
  v_row public.training_personal_results;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Connexion requise' USING errcode='42501';
  END IF;
  IF p_group_id IS NULL OR p_result_id IS NULL THEN
    RAISE EXCEPTION 'Groupe et résultat requis' USING errcode='22023';
  END IF;

  SELECT gp.player_id INTO v_player
  FROM public.coaching_player_accounts a
  JOIN public.coaching_group_players gp ON gp.group_id=a.group_id AND gp.player_id=a.player_id
  WHERE a.group_id=p_group_id AND a.user_id=v_uid AND gp.active
  LIMIT 1;
  IF v_player IS NULL THEN
    RAISE EXCEPTION 'Accès joueur refusé' USING errcode='42501';
  END IF;

  SELECT * INTO v_row
  FROM public.training_personal_results r
  WHERE r.id=p_result_id AND r.group_id=p_group_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Résultat personnel introuvable' USING errcode='P0002';
  END IF;
  IF v_row.player_id<>v_player THEN
    RAISE EXCEPTION 'Accès refusé' USING errcode='42501';
  END IF;
  IF p_expected_version IS NULL OR p_expected_version<>v_row.version THEN
    RETURN jsonb_build_object('status','conflict','version',v_row.version,
      'result',private.training_personal_result_payload(v_row));
  END IF;

  DELETE FROM public.training_personal_results r WHERE r.id=v_row.id;
  RETURN jsonb_build_object('status','deleted','id',v_row.id);
END;
$function$;

revoke all on function public.delete_my_training_personal_result(uuid,uuid,integer) from public, anon;
grant execute on function public.delete_my_training_personal_result(uuid,uuid,integer) to authenticated;

commit;

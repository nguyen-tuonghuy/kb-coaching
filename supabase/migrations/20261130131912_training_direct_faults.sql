-- Unknown on existing rows. Match faults (fault_type) use a separate model.
begin;

alter table public.training_results add column direct_faults integer;
alter table public.training_player_declarations add column direct_faults integer;

alter table public.training_results add constraint training_results_direct_faults_check
  check (direct_faults is null or (direct_faults>=0 and coalesce(successes,0)>=0 and numeric_value is null and
    (attempts is null or direct_faults::bigint+coalesce(successes,0)<=attempts)));
alter table public.training_player_declarations add constraint training_player_declarations_direct_faults_check
  check (direct_faults is null or (direct_faults>=0 and coalesce(successes,0)>=0 and numeric_value is null and
    (attempts is null or direct_faults::bigint+coalesce(successes,0)<=attempts)));

comment on column public.training_results.direct_faults is 'NULL is unrecorded; zero is a recorded count.';
comment on column public.training_player_declarations.direct_faults is 'NULL is unrecorded; zero is a recorded count.';

create or replace function public.save_training_session_core(
  p_session_id uuid,p_expected_version integer,p_editor_instance_id uuid,p_lease_token uuid,
  p_workspace_id uuid,p_group_id uuid,p_team_id uuid,p_trained_on date,p_label text,p_theme text,
  p_duration_minutes integer,p_notes text,p_attendance jsonb,p_exercises jsonb,p_results jsonb,
  p_force boolean,p_occurrences jsonb,p_legacy boolean
) returns table(status text,session_id uuid,version integer,updated_at timestamptz,
  remote_version integer,lease_token uuid,lease_expires_at timestamptz)
language plpgsql security invoker set search_path='' as $$
declare
  v_uid uuid:=auth.uid(); v_sid uuid:=p_session_id; v_ws uuid:=p_workspace_id; v_group uuid;
  v_version integer; v_updated timestamptz; v_token uuid:=p_lease_token; v_expires timestamptz;
  v_new_ids uuid[]; v_item record; v_row public.training_results; v_expected uuid; v_direct_faults integer;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode='42501'; end if;
  if p_editor_instance_id is null or p_group_id is null or p_team_id is null or p_legacy is null
     or p_duration_minutes<0 then raise exception 'Paramètres de séance invalides' using errcode='22023'; end if;
  if jsonb_typeof(p_attendance) is distinct from 'array' or jsonb_typeof(p_exercises) is distinct from 'array'
     or jsonb_typeof(p_results) is distinct from 'array'
     or ((not p_legacy or p_occurrences is not null) and jsonb_typeof(p_occurrences) is distinct from 'array') then
    raise exception 'Tableaux de séance invalides' using errcode='22023';
  end if;

  if v_sid is not null then
    perform public.activate_training_session_lease(v_sid,p_editor_instance_id,v_token);
    select s.workspace_id,s.group_id,s.version,s.updated_at into v_ws,v_group,v_version,v_updated
      from public.training_sessions s where s.id=v_sid for update;
    if not found then raise exception 'Séance introuvable' using errcode='P0002'; end if;
    if v_group is distinct from p_group_id then raise exception 'Séance hors du groupe' using errcode='22023'; end if;
    if not coalesce(p_force,false) and v_version is distinct from p_expected_version then
      return query select 'conflict'::text,v_sid,null::integer,v_updated,v_version,null::uuid,null::timestamptz;
      return;
    end if;
    if p_legacy and (
      exists (select 1 from public.training_results r where r.session_id=v_sid and (r.occurrence_id is not null or (r.variant is null and r.direct_faults is not null)))
      or (p_occurrences is null and exists (select 1 from public.training_tactical_diagrams d where d.session_id=v_sid))
    ) then raise exception 'Mise à niveau requise : recharge la page avant de sauvegarder cette séance' using errcode='55000'; end if;
    perform public.check_training_collection_save(v_sid,p_editor_instance_id,v_token,p_occurrences,p_legacy);
  end if;

  if v_ws is null then raise exception 'Workspace requis' using errcode='22023'; end if;
  if not exists (select 1 from public.teams t where t.id=p_team_id and t.workspace_id=v_ws) then
    raise exception 'Équipe hors du workspace de la séance' using errcode='22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_attendance) e where not exists
      (select 1 from public.coaching_group_players gp where gp.group_id=p_group_id and gp.player_id=(e->>'player_id')::uuid)
      and not exists (select 1 from public.training_attendance a where a.session_id=v_sid and a.player_id=(e->>'player_id')::uuid)) then
    raise exception 'Joueur non autorisé' using errcode='23503';
  end if;
  if exists (select 1 from jsonb_array_elements(p_exercises) e where not exists
      (select 1 from public.exercises x where x.id=(e->>'exercise_id')::uuid)) then
    raise exception 'Exercice introuvable' using errcode='23503';
  end if;
  if exists (select 1 from jsonb_array_elements(p_results) r where not exists
      (select 1 from jsonb_array_elements(p_exercises) e where (e->>'exercise_id')::uuid=(r->>'exercise_id')::uuid)
      or not exists (select 1 from jsonb_array_elements(p_attendance) a
        where (a->>'player_id')::uuid=(r->>'player_id')::uuid and (a->>'present')::boolean)
      or (not p_legacy and not exists (select 1 from jsonb_array_elements(p_occurrences) o
        where (o->>'id')::uuid=(r->>'occurrence_id')::uuid and (o->>'exercise_id')::uuid=(r->>'exercise_id')::uuid
          and (o->>'collects_stats')::boolean))) then raise exception 'Résultat incohérent' using errcode='23514'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_results) r
    where r->>'direct_faults' is not null
      and (p_legacy or not exists (select 1 from public.exercises x
        where x.id=(r->>'exercise_id')::uuid and x.measurement_type='success_attempts'))
  ) then raise exception 'Les fautes directes sont réservées aux exercices Réussites / tentatives' using errcode='23514'; end if;
  if not p_legacy and exists (select 1 from jsonb_array_elements(p_results) r
    group by (r->>'occurrence_id')::uuid,(r->>'player_id')::uuid having count(*)>1) then
    raise exception 'Résultat dupliqué pour une occurrence' using errcode='23505';
  end if;

  if p_occurrences is not null then
    if exists (select 1 from jsonb_array_elements(p_occurrences) e where
      coalesce(e->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or coalesce(e->>'kind','') not in ('plan_block','manual_stat')
      or jsonb_typeof(e->'collects_stats') is distinct from 'boolean'
      or coalesce(e->>'position','') !~ '^[0-9]+$'
      or ((e->>'collects_stats')::boolean and (e->>'exercise_id' is null or coalesce(e->>'stats_position','') !~ '^[0-9]+$'))
      or (not (e->>'collects_stats')::boolean and (e->>'stats_position' is not null or e->>'kind'='manual_stat'))
      or ((e->>'copy_diagrams_from_session_id' is null) <> (e->>'copy_diagrams_from_occurrence_id' is null))) then
      raise exception 'Occurrence invalide' using errcode='22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p_occurrences) e where e->>'exercise_id' is not null and not exists
      (select 1 from public.exercises x where x.id=(e->>'exercise_id')::uuid)) then
      raise exception 'Exercice d occurrence introuvable' using errcode='23503';
    end if;
    if exists (select 1 from jsonb_array_elements(p_occurrences) e group by (e->>'id')::uuid having count(*)>1)
       or exists (select 1 from jsonb_array_elements(p_occurrences) e group by (e->>'position')::int having count(*)>1)
       or exists (select 1 from jsonb_array_elements(p_occurrences) e where (e->>'collects_stats')::boolean group by (e->>'stats_position')::int having count(*)>1) then
      raise exception 'Identifiant ou position d occurrence dupliqué' using errcode='23505';
    end if;
    if exists (
      (select (e->>'exercise_id')::uuid,(e->>'position')::int from jsonb_array_elements(p_exercises) e
       except all select (o->>'exercise_id')::uuid,(o->>'stats_position')::int from jsonb_array_elements(p_occurrences) o where (o->>'collects_stats')::boolean)
      union all
      (select (o->>'exercise_id')::uuid,(o->>'stats_position')::int from jsonb_array_elements(p_occurrences) o where (o->>'collects_stats')::boolean
       except all select (e->>'exercise_id')::uuid,(e->>'position')::int from jsonb_array_elements(p_exercises) e)
    ) then raise exception 'Les occurrences statistiques doivent correspondre exactement au plan' using errcode='23514'; end if;
    if exists (select 1 from jsonb_array_elements(p_occurrences) e where e->>'copy_diagrams_from_session_id' is not null and not exists
      (select 1 from public.training_exercise_occurrences src where src.session_id=(e->>'copy_diagrams_from_session_id')::uuid
        and src.id=(e->>'copy_diagrams_from_occurrence_id')::uuid)) then
      raise exception 'Occurrence source introuvable ou inaccessible' using errcode='42501';
    end if;
    if exists (select 1 from public.training_results r where r.session_id=v_sid and r.occurrence_id is not null and not exists
      (select 1 from jsonb_array_elements(p_occurrences) e where (e->>'id')::uuid=r.occurrence_id
        and (e->>'exercise_id')::uuid=r.exercise_id and (e->>'collects_stats')::boolean)) then
      raise exception 'Une occurrence avec des résultats ne peut pas être retirée ou réaffectée' using errcode='23514';
    end if;
  end if;

  if v_sid is null then
    insert into public.training_sessions as s(workspace_id,group_id,team_id,trained_on,label,theme,duration_minutes,notes)
    values(v_ws,p_group_id,p_team_id,coalesce(p_trained_on,current_date),coalesce(nullif(btrim(p_label),''),'Entraînement'),
      nullif(btrim(p_theme),''),p_duration_minutes,p_notes) returning s.id,s.version,s.updated_at into v_sid,v_version,v_updated;
    select a.lease_token,a.expires_at into v_token,v_expires
      from public.acquire_training_session_lease(v_sid,p_editor_instance_id) a where a.status='acquired';
    if v_token is null then raise exception 'Bail d édition impossible après création' using errcode='55000'; end if;
    perform public.activate_training_session_lease(v_sid,p_editor_instance_id,v_token);
  else
    update public.training_sessions s set team_id=p_team_id,trained_on=coalesce(p_trained_on,s.trained_on),
      label=coalesce(nullif(btrim(p_label),''),'Entraînement'),theme=nullif(btrim(p_theme),''),duration_minutes=p_duration_minutes,notes=p_notes
      where s.id=v_sid returning s.version,s.updated_at into v_version,v_updated;
    if not found then raise exception 'Mise à jour refusée' using errcode='42501'; end if;
  end if;

  delete from public.training_attendance a where a.session_id=v_sid and not exists
    (select 1 from jsonb_array_elements(p_attendance) e where (e->>'player_id')::uuid=a.player_id);
  update public.training_attendance a set present=(e->>'present')::boolean from jsonb_array_elements(p_attendance) e
    where a.session_id=v_sid and a.player_id=(e->>'player_id')::uuid;
  insert into public.training_attendance(session_id,player_id,present)
    select v_sid,(e->>'player_id')::uuid,(e->>'present')::boolean from jsonb_array_elements(p_attendance) e where not exists
      (select 1 from public.training_attendance a where a.session_id=v_sid and a.player_id=(e->>'player_id')::uuid);

  if p_occurrences is not null then
    with inserted as (
      insert into public.training_exercise_occurrences(id,session_id,kind,exercise_id,collects_stats,position,stats_position,active,copied_from_occurrence_id)
      select (e->>'id')::uuid,v_sid,e->>'kind',(e->>'exercise_id')::uuid,(e->>'collects_stats')::boolean,
        (e->>'position')::int,(e->>'stats_position')::int,true,(e->>'copy_diagrams_from_occurrence_id')::uuid
      from jsonb_array_elements(p_occurrences) e where not exists
        (select 1 from public.training_exercise_occurrences o where o.session_id=v_sid and o.id=(e->>'id')::uuid)
      returning id
    ) select coalesce(array_agg(id),'{}'::uuid[]) into v_new_ids from inserted;
    update public.training_exercise_occurrences o set kind=e->>'kind',exercise_id=(e->>'exercise_id')::uuid,
      collects_stats=(e->>'collects_stats')::boolean,position=(e->>'position')::int,stats_position=(e->>'stats_position')::int,active=true
      from jsonb_array_elements(p_occurrences) e where o.session_id=v_sid and o.id=(e->>'id')::uuid and not (o.id=any(v_new_ids));
    update public.training_exercise_occurrences o set active=false where o.session_id=v_sid and o.active and not exists
      (select 1 from jsonb_array_elements(p_occurrences) e where (e->>'id')::uuid=o.id);
    insert into public.training_tactical_diagrams(session_id,occurrence_id,document,position)
    select v_sid,(e->>'id')::uuid,
      jsonb_set(jsonb_set(jsonb_set(d.document,'{id}',to_jsonb('diagram-'||gen_random_uuid()::text),true),
        '{createdAt}',to_jsonb(to_char(statement_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),true),
        '{updatedAt}',to_jsonb(to_char(statement_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),true),d.position
    from jsonb_array_elements(p_occurrences) e join public.training_tactical_diagrams d
      on d.session_id=(e->>'copy_diagrams_from_session_id')::uuid and d.occurrence_id=(e->>'copy_diagrams_from_occurrence_id')::uuid
    where (e->>'id')::uuid=any(v_new_ids);
  end if;

  delete from public.training_session_exercises e where e.session_id=v_sid;
  insert into public.training_session_exercises(session_id,exercise_id,position,variant,target,focus,occurrence_id)
  select v_sid,(e->>'exercise_id')::uuid,(e->>'position')::int,nullif(e->>'variant',''),nullif(e->>'target',''),nullif(e->>'focus',''),
    (o.item->>'id')::uuid from jsonb_array_elements(p_exercises) e
    left join lateral (select item from jsonb_array_elements(p_occurrences) item where (item->>'collects_stats')::boolean
      and (item->>'stats_position')::int=(e->>'position')::int) o on true;

  if p_legacy then
    delete from public.training_results r where r.session_id=v_sid and r.variant is null and r.occurrence_id is null;
    insert into public.training_results(session_id,exercise_id,player_id,successes,attempts,numeric_value,note)
    select v_sid,(e->>'exercise_id')::uuid,(e->>'player_id')::uuid,(e->>'successes')::int,(e->>'attempts')::int,
      (e->>'numeric_value')::numeric,nullif(e->>'note','') from jsonb_array_elements(p_results) e;
  else
    for v_item in
      select r.*, item ? 'direct_faults' as has_direct_faults
      from jsonb_array_elements(p_results) item
      cross join lateral jsonb_to_record(item) as r(occurrence_id uuid,exercise_id uuid,player_id uuid,
        successes integer,attempts integer,direct_faults integer,numeric_value numeric,note text,delete_result boolean,
        expected_result_id uuid,expected_result_version integer)
    loop
      v_expected:=v_item.expected_result_id;
      select r.* into v_row from public.training_results r where r.session_id=v_sid and r.player_id=v_item.player_id
        and r.occurrence_id=v_item.occurrence_id and r.variant is null for update;
      if not found and v_expected is not null then
        -- A legacy row is promoted only by its exact ID, for an unambiguous exercise.
        select r.* into v_row from public.training_results r where r.id=v_expected and r.session_id=v_sid
          and r.player_id=v_item.player_id and r.exercise_id=v_item.exercise_id and r.occurrence_id is null and r.variant is null
          and (select count(*) from public.training_session_exercises e where e.session_id=v_sid and e.exercise_id=r.exercise_id)=1
          for update;
      end if;
      if v_row.id is distinct from v_expected or v_row.result_version is distinct from v_item.expected_result_version then
        raise exception 'Un résultat a changé. Recharge la séance avant de l’enregistrer.' using errcode='40001';
      end if;
      -- An omitted key from an old tab is different from an explicit JSON null.
      v_direct_faults:=case when v_item.has_direct_faults then v_item.direct_faults else v_row.direct_faults end;
      if coalesce(v_item.delete_result,false) then
        if not v_item.has_direct_faults and v_row.direct_faults is not null then
          raise exception 'Recharge la page avant de supprimer un résultat avec des fautes directes' using errcode='40001';
        end if;
        -- Retrieved declarations retain their official row for arbitration and history.
        if exists (select 1 from public.get_training_player_result_protection(v_sid,p_editor_instance_id,v_token,v_item.occurrence_id,v_item.player_id)) then
          raise exception 'Un résultat récupéré ne peut pas être supprimé' using errcode='23514';
        end if;
        delete from public.training_results r where r.id=v_row.id;
      elsif v_row.id is null then
        insert into public.training_results(session_id,occurrence_id,exercise_id,player_id,successes,attempts,direct_faults,numeric_value,note)
        values(v_sid,v_item.occurrence_id,v_item.exercise_id,v_item.player_id,v_item.successes,v_item.attempts,v_direct_faults,v_item.numeric_value,nullif(v_item.note,''));
      elsif (v_row.occurrence_id,v_row.successes,v_row.attempts,v_row.direct_faults,v_row.numeric_value,v_row.note) is distinct from
            (v_item.occurrence_id,v_item.successes,v_item.attempts,v_direct_faults,v_item.numeric_value,nullif(v_item.note,'')) then
        update public.training_results r set occurrence_id=v_item.occurrence_id,successes=v_item.successes,
          attempts=v_item.attempts,direct_faults=v_direct_faults,numeric_value=v_item.numeric_value,note=nullif(v_item.note,'') where r.id=v_row.id;
      end if;
    end loop;
  end if;
  return query select 'saved'::text,v_sid,v_version,v_updated,null::integer,v_token,v_expires;
end $$;

-- PostgreSQL needs a recreation for additional OUT columns. The named
-- inputs and the old output fields stay identical for cached clients.
drop function public.get_training_player_collection_details(uuid);
drop function public.get_my_training_result_tasks(uuid);

create function public.get_training_player_collection_details(p_session_id uuid)
returns table(
  occurrence_id uuid,exercise_id uuid,exercise_name text,measurement_type text,collection_state text,
  opened_at timestamptz,locked_at timestamptz,player_id uuid,player_name text,account_linked boolean,
  declaration_id uuid,declaration_version integer,resolution_state text,
  player_successes integer,player_attempts integer,player_numeric_value numeric,player_note text,
  result_id uuid,result_version integer,coach_successes integer,coach_attempts integer,
  coach_numeric_value numeric,coach_note text,
  player_direct_faults integer,coach_direct_faults integer
) language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.training_sessions s
    join public.coaching_group_coaches c on c.group_id=s.group_id and c.user_id=auth.uid()
    where s.id=p_session_id
  ) then raise exception 'Acces entraineur requis' using errcode='42501'; end if;
  return query
  select c.occurrence_id,o.exercise_id,e.name,c.measurement_type,c.state,c.opened_at,c.locked_at,
    cp.player_id,p.display_name,cp.user_id is not null,d.id,d.version,d.resolution_state,
    d.successes,d.attempts,d.numeric_value,d.note,
    r.id,r.result_version,r.successes,r.attempts,r.numeric_value,r.note,
    d.direct_faults,r.direct_faults
  from public.training_player_collections c
  join public.training_exercise_occurrences o on o.session_id=c.session_id and o.id=c.occurrence_id
  join public.exercises e on e.id=o.exercise_id
  join public.training_player_collection_players cp on cp.session_id=c.session_id and cp.occurrence_id=c.occurrence_id
  join public.players p on p.id=cp.player_id
  left join public.training_player_declarations d on d.session_id=c.session_id
    and d.occurrence_id=c.occurrence_id and d.player_id=cp.player_id
  left join public.training_results r on r.session_id=c.session_id and r.occurrence_id=c.occurrence_id
    and r.player_id=cp.player_id and r.variant is null
  where c.session_id=p_session_id
  order by o.stats_position,p.display_name;
end $$;

create function public.get_my_training_result_tasks(p_group_id uuid)
returns table(
  session_id uuid,occurrence_id uuid,exercise_id uuid,exercise_name text,measurement_type text,
  session_label text,trained_on date,collection_state text,declaration_id uuid,declaration_version integer,
  successes integer,attempts integer,numeric_value numeric,note text,updated_at timestamptz,direct_faults integer
) language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode='42501'; end if;
  return query
  select s.id,c.occurrence_id,o.exercise_id,e.name,c.measurement_type,s.label,s.trained_on,c.state,
    d.id,d.version,d.successes,d.attempts,d.numeric_value,d.note,d.updated_at,d.direct_faults
  from public.training_sessions s
  join public.coaching_player_accounts a on a.group_id=s.group_id and a.user_id=auth.uid()
  join public.coaching_group_players gp on gp.group_id=s.group_id and gp.player_id=a.player_id and gp.active
  join public.training_player_collections c on c.session_id=s.id
  join public.training_player_collection_players cp on cp.session_id=c.session_id
    and cp.occurrence_id=c.occurrence_id and cp.player_id=a.player_id and cp.user_id=auth.uid()
  join public.training_exercise_occurrences o on o.session_id=c.session_id and o.id=c.occurrence_id
  join public.exercises e on e.id=o.exercise_id
  left join public.training_player_declarations d on d.session_id=s.id
    and d.occurrence_id=c.occurrence_id and d.player_id=a.player_id and d.submitted_by=auth.uid()
  where s.group_id=p_group_id and o.active and (c.state='open' or d.id is not null)
  order by c.opened_at desc;
end $$;

revoke all on function public.get_training_player_collection_details(uuid), public.get_my_training_result_tasks(uuid)
  from public,anon,authenticated;
grant execute on function public.get_training_player_collection_details(uuid), public.get_my_training_result_tasks(uuid)
  to authenticated;

create function private.submit_training_result(
  p_occurrence_id uuid,p_successes integer,p_attempts integer,p_numeric_value numeric,
  p_note text,p_client_request_id uuid,p_expected_version integer,
  p_direct_faults integer,p_has_direct_faults boolean
) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare v_uid uuid:=auth.uid();v_session uuid;v_player uuid;v_group uuid;v_measure text;v_row public.training_player_declarations;
  v_direct_faults integer;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode='42501'; end if;
  if p_client_request_id is null then raise exception 'Identifiant de requete requis' using errcode='22023'; end if;
  select d.* into v_row from public.training_player_declarations d
  where d.submitted_by=v_uid and d.client_request_id=p_client_request_id;
  if found then
    return jsonb_build_object('id',v_row.id,'version',v_row.version,'state','saved');
  end if;
  select c.session_id,s.group_id,c.measurement_type into v_session,v_group,v_measure
  from public.training_player_collections c
  join public.training_sessions s on s.id=c.session_id
  join public.training_exercise_occurrences o on o.session_id=c.session_id and o.id=c.occurrence_id and o.active
  join public.exercises e on e.id=o.exercise_id and e.measurement_type=c.measurement_type
  where c.occurrence_id=p_occurrence_id
  for update of c;
  if not found then raise exception 'Saisie introuvable' using errcode='P0002'; end if;
  -- Recheck under the collection lock for a concurrent replay of the same request.
  select d.* into v_row from public.training_player_declarations d
  where d.submitted_by=v_uid and d.client_request_id=p_client_request_id;
  if found then
    return jsonb_build_object('id',v_row.id,'version',v_row.version,'state','saved');
  end if;
  if (select state from public.training_player_collections where session_id=v_session and occurrence_id=p_occurrence_id)<>'open' then
    raise exception 'La saisie est fermée' using errcode='55000';
  end if;
  select cp.player_id into v_player
  from public.training_player_collection_players cp
  join public.coaching_group_players gp on gp.group_id=v_group and gp.player_id=cp.player_id and gp.active
  where cp.session_id=v_session and cp.occurrence_id=p_occurrence_id and cp.user_id=v_uid;
  if not found then raise exception 'Joueur present non identifie' using errcode='42501'; end if;
  select * into v_row from public.training_player_declarations d
  where d.session_id=v_session and d.occurrence_id=p_occurrence_id and d.player_id=v_player for update;
  if found then
    if p_expected_version is null or p_expected_version<>v_row.version then
      return jsonb_build_object('status','conflict','version',v_row.version);
    end if;
  elsif p_expected_version is not null then
    return jsonb_build_object('status','conflict','version',null);
  end if;
  if p_successes is not null and p_successes<0 or p_attempts is not null and p_attempts<0 then
    raise exception 'Valeur invalide' using errcode='22023';
  end if;
  v_direct_faults:=case when p_has_direct_faults then p_direct_faults else v_row.direct_faults end;
  if v_measure='success_attempts' then
    if p_numeric_value is not null or (p_successes is null and p_attempts is null and v_direct_faults is null) then
      raise exception 'Saisis au moins une valeur' using errcode='22023';
    end if;
  else
    if p_successes is not null or p_attempts is not null or v_direct_faults is not null or p_numeric_value is null then
      raise exception 'Valeur numerique requise' using errcode='22023';
    end if;
    if p_numeric_value<0
      or (v_measure='rating_5' and p_numeric_value>5)
      or (v_measure='rating_10' and p_numeric_value>10) then
      raise exception 'Valeur hors limites' using errcode='22023';
    end if;
  end if;
  insert into public.training_player_declarations as d
    (session_id,occurrence_id,player_id,submitted_by,client_request_id,successes,attempts,direct_faults,numeric_value,note)
  values (v_session,p_occurrence_id,v_player,v_uid,p_client_request_id,p_successes,p_attempts,v_direct_faults,p_numeric_value,nullif(btrim(p_note),''))
  on conflict (session_id,occurrence_id,player_id) do update set
    client_request_id=excluded.client_request_id,successes=excluded.successes,attempts=excluded.attempts,
    direct_faults=excluded.direct_faults,numeric_value=excluded.numeric_value,note=excluded.note,resolution_state='open',coach_value_snapshot=null,
    resolved_by=null,resolved_at=null
  returning d.* into v_row;
  return jsonb_build_object('id',v_row.id,'version',v_row.version,'state','saved');
end $$;

revoke all on function private.submit_training_result(uuid,integer,integer,numeric,text,uuid,integer,integer,boolean)
  from public,anon,authenticated;

-- The original RPC remains available to already-open clients. The new name
-- avoids ambiguous overloads and accepts an explicit null to clear the counter.
create or replace function public.submit_my_training_result(
  p_occurrence_id uuid,p_successes integer,p_attempts integer,p_numeric_value numeric,
  p_note text,p_client_request_id uuid,p_expected_version integer
) returns jsonb
language sql security definer set search_path='' as $$
  select private.submit_training_result($1,$2,$3,$4,$5,$6,$7,null,false)
$$;

create function public.submit_my_training_result_with_direct_faults(
  p_occurrence_id uuid,p_successes integer,p_attempts integer,p_numeric_value numeric,
  p_note text,p_client_request_id uuid,p_expected_version integer,p_direct_faults integer
) returns jsonb
language sql security definer set search_path='' as $$
  select private.submit_training_result($1,$2,$3,$4,$5,$6,$7,$8,true)
$$;

revoke all on function public.submit_my_training_result_with_direct_faults(uuid,integer,integer,numeric,text,uuid,integer,integer)
  from public,anon,authenticated;
grant execute on function public.submit_my_training_result_with_direct_faults(uuid,integer,integer,numeric,text,uuid,integer,integer)
  to authenticated;

create or replace function public.retrieve_training_player_results(
  p_session_id uuid,p_occurrence_id uuid,p_operation_id uuid,
  p_editor_instance_id uuid,p_lease_token uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();v_state text;v_measure text;v_exercise uuid;v_d record;v_r public.training_results;v_pending integer;v_submitted integer;v_present integer;
begin
  if v_uid is null or not exists (
    select 1 from public.training_sessions s join public.coaching_group_coaches c
      on c.group_id=s.group_id and c.user_id=v_uid where s.id=p_session_id
  ) then raise exception 'Acces entraineur requis' using errcode='42501'; end if;
  if p_operation_id is null then raise exception 'Identifiant d operation requis' using errcode='22023'; end if;
  perform public.activate_training_session_lease(p_session_id,p_editor_instance_id,p_lease_token);
  select c.state,c.measurement_type,o.exercise_id into v_state,v_measure,v_exercise
  from public.training_player_collections c
  join public.training_exercise_occurrences o on o.session_id=c.session_id and o.id=c.occurrence_id
  where c.session_id=p_session_id and c.occurrence_id=p_occurrence_id
  for update of c;
  if not found then raise exception 'Saisie introuvable' using errcode='P0002'; end if;
  if not exists (select 1 from public.exercises e where e.id=v_exercise and e.measurement_type=v_measure) then
    raise exception 'Le type de mesure de l occurrence a change' using errcode='55000';
  end if;
  if v_state='open' then
    update public.training_player_collections set state='locked',locked_by=v_uid,locked_at=now(),retrieval_operation_id=p_operation_id
    where session_id=p_session_id and occurrence_id=p_occurrence_id;
    for v_d in select * from public.training_player_declarations d
      where d.session_id=p_session_id and d.occurrence_id=p_occurrence_id for update
    loop
      select * into v_r from public.training_results r
      where r.session_id=p_session_id and r.occurrence_id=p_occurrence_id
        and r.player_id=v_d.player_id and r.variant is null for update;
      if not found then
        insert into public.training_results(session_id,occurrence_id,exercise_id,player_id,successes,attempts,direct_faults,numeric_value,note)
        values (p_session_id,p_occurrence_id,v_exercise,v_d.player_id,v_d.successes,v_d.attempts,v_d.direct_faults,v_d.numeric_value,v_d.note);
        update public.training_player_declarations set resolution_state='integrated'
        where id=v_d.id;
      elsif (v_measure='success_attempts' and v_r.successes is not distinct from v_d.successes
             and v_r.attempts is not distinct from v_d.attempts
             and v_r.direct_faults is not distinct from v_d.direct_faults)
         or (v_measure<>'success_attempts' and v_r.numeric_value is not distinct from v_d.numeric_value) then
        if v_r.note is null and v_d.note is not null then
          update public.training_results set note=v_d.note where id=v_r.id;
        end if;
        update public.training_player_declarations set resolution_state='matched',
          coach_value_snapshot=jsonb_build_object('result_id',v_r.id,'result_version',v_r.result_version,
            'successes',v_r.successes,'attempts',v_r.attempts,'direct_faults',v_r.direct_faults,'numeric_value',v_r.numeric_value,'note',v_r.note)
        where id=v_d.id;
      else
        update public.training_player_declarations set resolution_state='pending',
          coach_value_snapshot=jsonb_build_object('result_id',v_r.id,'result_version',v_r.result_version,
            'successes',v_r.successes,'attempts',v_r.attempts,'direct_faults',v_r.direct_faults,'numeric_value',v_r.numeric_value,'note',v_r.note)
        where id=v_d.id;
      end if;
    end loop;
    -- Toute recuperation invalide les snapshots de seance ouverts par un autre coach.
    update public.training_sessions set updated_at=updated_at where id=p_session_id;
  end if;
  select count(*) into v_present from public.training_player_collection_players
    where session_id=p_session_id and occurrence_id=p_occurrence_id;
  select count(*) into v_submitted from public.training_player_declarations where session_id=p_session_id and occurrence_id=p_occurrence_id;
  select count(*) into v_pending from public.training_player_declarations where session_id=p_session_id and occurrence_id=p_occurrence_id and resolution_state='pending';
  return jsonb_build_object('state','locked','present_count',v_present,'submitted_count',v_submitted,
    'missing_count',v_present-v_submitted,'discrepancy_count',v_pending);
end $$;

create function private.arbitrate_training_result(
  p_declaration_id uuid,p_choice text,p_expected_result_id uuid,p_expected_result_version integer,
  p_editor_instance_id uuid,p_lease_token uuid,p_can_compare_direct_faults boolean
) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare v_uid uuid:=auth.uid();v_d public.training_player_declarations;v_r public.training_results;
begin
  if p_choice not in ('coach','player') then raise exception 'Choix invalide' using errcode='22023'; end if;
  select * into v_d from public.training_player_declarations where id=p_declaration_id;
  if not found then raise exception 'Declaration introuvable' using errcode='P0002'; end if;
  if not exists (
    select 1 from public.training_sessions s join public.coaching_group_coaches c
      on c.group_id=s.group_id and c.user_id=v_uid where s.id=v_d.session_id
  ) then raise exception 'Acces entraineur requis' using errcode='42501'; end if;
  perform public.activate_training_session_lease(v_d.session_id,p_editor_instance_id,p_lease_token);
  select * into v_d from public.training_player_declarations where id=p_declaration_id for update;
  if v_d.resolution_state<>'pending' then
    return jsonb_build_object('status','resolved','resolution_state',v_d.resolution_state);
  end if;
  select * into v_r from public.training_results r
  where r.session_id=v_d.session_id and r.occurrence_id=v_d.occurrence_id
    and r.player_id=v_d.player_id and r.variant is null for update;
  if not found or v_r.id is distinct from p_expected_result_id or v_r.result_version is distinct from p_expected_result_version then
    return jsonb_build_object('status','conflict','result_id',v_r.id,'result_version',v_r.result_version,
      'successes',v_r.successes,'attempts',v_r.attempts,'direct_faults',v_r.direct_faults,'numeric_value',v_r.numeric_value,'note',v_r.note);
  end if;
  if not p_can_compare_direct_faults and v_r.direct_faults is distinct from v_d.direct_faults then
    raise exception 'Recharge la page pour comparer les fautes directes avant de choisir un résultat' using errcode='22023';
  end if;
  if p_choice='player' then
    update public.training_results set successes=v_d.successes,attempts=v_d.attempts,direct_faults=v_d.direct_faults,
      numeric_value=v_d.numeric_value,note=v_d.note where id=v_r.id;
  end if;
  update public.training_player_declarations set resolution_state=p_choice,resolved_by=v_uid,resolved_at=now()
  where id=v_d.id;
  update public.training_sessions set updated_at=updated_at where id=v_d.session_id;
  return jsonb_build_object('status','saved','resolution_state',p_choice);
end $$;

revoke all on function private.arbitrate_training_result(uuid,text,uuid,integer,uuid,uuid,boolean)
  from public,anon,authenticated;

create or replace function public.arbitrate_training_player_result(
  p_declaration_id uuid,p_choice text,p_expected_result_id uuid,p_expected_result_version integer,
  p_editor_instance_id uuid,p_lease_token uuid
) returns jsonb
language sql security definer set search_path='' as $$
  select private.arbitrate_training_result($1,$2,$3,$4,$5,$6,false)
$$;

create function public.arbitrate_training_player_result_with_direct_faults(
  p_declaration_id uuid,p_choice text,p_expected_result_id uuid,p_expected_result_version integer,
  p_editor_instance_id uuid,p_lease_token uuid
) returns jsonb
language sql security definer set search_path='' as $$
  select private.arbitrate_training_result($1,$2,$3,$4,$5,$6,true)
$$;

revoke all on function public.arbitrate_training_player_result_with_direct_faults(uuid,text,uuid,integer,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.arbitrate_training_player_result_with_direct_faults(uuid,text,uuid,integer,uuid,uuid)
  to authenticated;

create or replace function public.get_training_statistics_dataset(p_group_id uuid,p_view text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=auth.uid(); v_view text:=lower(btrim(coalesce(p_view,'')));
  v_self uuid; v_self_name text; v_dataset jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode='42501'; end if;
  if v_view not in ('player','staff') then raise exception 'Vue de statistiques invalide' using errcode='22023'; end if;
  if v_view='staff' then
    if not exists (select 1 from public.coaching_group_coaches c where c.group_id=p_group_id and c.user_id=v_uid) then
      raise exception 'Acces entraineur aux statistiques refuse' using errcode='42501';
    end if;
  else
    select a.player_id,p.display_name into v_self,v_self_name
    from public.coaching_player_accounts a
    join public.coaching_group_players gp on (gp.group_id,gp.player_id)=(a.group_id,a.player_id)
    join public.players p on p.id=a.player_id
    where a.group_id=p_group_id and a.user_id=v_uid and gp.active and gp.stats_access='group';
    if v_self is null then raise exception 'Acces aux statistiques du groupe refuse' using errcode='42501'; end if;
  end if;
  if not exists (select 1 from public.coaching_groups g where g.id=p_group_id) then
    raise exception 'Groupe introuvable' using errcode='P0002';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_group_id::text,0));

  with sessions as (
    select s.id from public.training_sessions s
    where s.group_id=p_group_id
      and s.trained_on <= (statement_timestamp() at time zone 'Europe/Paris')::date
      and (not s.attendance_planned or s.attendance_started_at is not null)
  ), candidates as (
    select gp.player_id from public.coaching_group_players gp where gp.group_id=p_group_id and gp.active
    union select a.player_id from public.training_attendance a join sessions s on s.id=a.session_id
    union select r.player_id from public.training_results r join sessions s on s.id=r.session_id
  ), missing as (
    select c.player_id,row_number() over(order by c.player_id) offset_number from candidates c
    where not exists (select 1 from private.training_stats_player_aliases a where a.group_id=p_group_id and a.player_id=c.player_id)
  ), current_max as (
    select coalesce(max(a.alias_number),0) value from private.training_stats_player_aliases a where a.group_id=p_group_id
  )
  insert into private.training_stats_player_aliases(group_id,player_id,alias_number)
  select p_group_id,m.player_id,cm.value+m.offset_number from missing m cross join current_max cm
  on conflict (group_id,player_id) do nothing;

  with sessions as (
    select s.id,s.trained_on,'session-'||row_number() over(order by s.trained_on,s.id) public_id
    from public.training_sessions s where s.group_id=p_group_id
      and s.trained_on <= (statement_timestamp() at time zone 'Europe/Paris')::date
      and (not s.attendance_planned or s.attendance_started_at is not null)
  ), results as (
    select r.*,row_number() over(order by r.id) public_number from public.training_results r join sessions s on s.id=r.session_id
  ), candidates as (
    select gp.player_id from public.coaching_group_players gp where gp.group_id=p_group_id and gp.active
    union select a.player_id from public.training_attendance a join sessions s on s.id=a.session_id
    union select r.player_id from results r
  ), participants as (
    select a.player_id,a.alias_number,'participant-'||a.alias_number public_id,
      case when v_view='staff' then p.display_name when a.player_id=v_self then v_self_name
        else private.training_stats_alias_label(a.alias_number) end display_name,
      a.player_id=v_self is_me
    from private.training_stats_player_aliases a join candidates c on c.player_id=a.player_id
    join public.players p on p.id=a.player_id where a.group_id=p_group_id
  ), occurrence_ids as (
    select x.session_id,x.occurrence_id from public.training_session_exercises x join sessions s on s.id=x.session_id where x.occurrence_id is not null
    union select r.session_id,r.occurrence_id from results r where r.occurrence_id is not null
  ), occurrences as (
    select o.*,'occurrence-'||row_number() over(order by o.session_id,o.occurrence_id) public_id from occurrence_ids o
  )
  select jsonb_build_object(
    'viewer_role',v_view,
    'sessions',coalesce((select jsonb_agg(jsonb_build_object('id',s.public_id,'trained_on',s.trained_on) order by s.trained_on,s.public_id) from sessions s),'[]'::jsonb),
    'players',coalesce((select jsonb_agg(jsonb_build_object('id',p.public_id,'display_name',p.display_name,
      'is_me',p.is_me,'ranking_order',p.alias_number) order by p.alias_number) from participants p),'[]'::jsonb),
    'attendance',coalesce((select jsonb_agg(jsonb_build_object('session_id',s.public_id,'player_id',p.public_id,
      'present',a.present) order by s.public_id,p.alias_number)
      from public.training_attendance a join sessions s on s.id=a.session_id join participants p on p.player_id=a.player_id),'[]'::jsonb),
    'session_exercises',coalesce((select jsonb_agg(jsonb_build_object('session_id',s.public_id,'occurrence_id',o.public_id,
      'exercise_id',e.id,'focus',x.focus,'position',x.position,'exercise',jsonb_build_object('id',e.id,'name',e.name,
        'category',e.category,'category_id',e.category_id,'copied_from_exercise_id',e.copied_from_exercise_id,
        'measurement_type',e.measurement_type)) order by s.public_id,x.position)
      from public.training_session_exercises x join sessions s on s.id=x.session_id join public.exercises e on e.id=x.exercise_id
      left join occurrences o on (o.session_id,o.occurrence_id)=(x.session_id,x.occurrence_id)),'[]'::jsonb),
    'results',coalesce((select jsonb_agg(jsonb_build_object('id','result-'||r.public_number,'session_id',s.public_id,
      'occurrence_id',o.public_id,'exercise_id',r.exercise_id,'player_id',p.public_id,'successes',r.successes,
      'attempts',r.attempts,'direct_faults',r.direct_faults,'numeric_value',r.numeric_value,'created_at',null) order by r.public_number)
      from results r join sessions s on s.id=r.session_id join participants p on p.player_id=r.player_id
      left join occurrences o on (o.session_id,o.occurrence_id)=(r.session_id,r.occurrence_id)),'[]'::jsonb)
  ) into v_dataset;
  return v_dataset;
end $$;

notify pgrst, 'reload schema';

commit;

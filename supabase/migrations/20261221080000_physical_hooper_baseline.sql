-- V1.2: staff may consult data for their group. Only the designated preparator
-- retains plan management. The existing physical_allowed/physical_roster gates are unchanged.
-- Pilot staff still need an explicit preparator designation in addition to account approval.
-- No data or group configuration changes.
-- PostgreSQL requires recreating the function when its table return type changes.
-- No CASCADE: an unexpected dependency must abort the migration rather than be removed.
drop function public.physical_access();
create function public.physical_access()
returns table(group_id uuid, group_name text, player_id uuid, player_name text, is_trainer boolean, can_manage_plan boolean)
language sql stable security definer set search_path = '' as $$
  select a.group_id, g.name, a.player_id, p.display_name, false, false
    from public.coaching_player_accounts a
    join public.coaching_group_players gp using (group_id, player_id)
    join public.coaching_groups g on g.id = a.group_id
    join public.players p on p.id = a.player_id
   where a.user_id = auth.uid() and gp.active and p.active
     and public.physical_allowed(a.group_id, a.user_id)
  union all
  select c.group_id, g.name, null::uuid, null::text, true, t.user_id is not null
    from public.coaching_group_coaches c
    join public.coaching_groups g on g.id = c.group_id
    join public.physical_groups f on f.group_id = c.group_id
    left join public.physical_trainers t on t.group_id = c.group_id and t.user_id = c.user_id
   where c.user_id = auth.uid() and public.physical_allowed(c.group_id, c.user_id)
     and (not f.pilot or t.user_id is not null)
$$;

revoke all on function public.physical_access() from public, anon, authenticated;
grant execute on function public.physical_access() to authenticated;

create or replace function public.physical_set_plan(p_group_id uuid, p_start_day date, p_cycle_day date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.physical_access()
    where group_id = p_group_id and can_manage_plan)
    then raise insufficient_privilege; end if;
  insert into public.physical_plans(group_id, start_day, cycle_day)
    values (p_group_id, p_start_day, p_cycle_day)
  on conflict (group_id) do update
    set start_day = excluded.start_day, cycle_day = excluded.cycle_day;
end
$$;

create or replace function public.physical_history(p_group_id uuid, p_start date, p_weeks integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  first_day date;
  last_day date;
begin
  if not exists (select from public.physical_access()
    where group_id = p_group_id and is_trainer) then raise insufficient_privilege; end if;
  if p_start is null or not isfinite(p_start) or extract(isodow from p_start) <> 1
     or p_weeks is null or p_weeks not between 1 and 21 then raise invalid_parameter_value; end if;
  first_day := p_start - (p_weeks - 1) * 7;
  last_day := p_start + 6;
  return (
    with entries as (
      select player_id, user_id, day, minutes, minutes*rpe as charge,
             null::integer as hooper, false as rest,
             null::smallint as sleep, null::smallint as stress,
             null::smallint as fatigue, null::smallint as soreness
        from public.physical_activities
       where group_id = p_group_id and day between first_day and last_day
      union all
      select player_id, user_id, day, 0, 0, null, true, null, null, null, null
        from public.physical_days
       where group_id = p_group_id and day between first_day and last_day and activity_count = 0
      union all
      select player_id, user_id, day, null, null, sleep + stress + fatigue + soreness, false,
             sleep, stress, fatigue, soreness
        from public.physical_hoopers
       where group_id = p_group_id and day between first_day and last_day
    ), totals as (
      select e.player_id, e.day, sum(e.minutes) as minutes, sum(e.charge) as charge,
             max(e.hooper) as hooper, bool_or(e.rest) as rest,
             max(e.sleep) as sleep, max(e.stress) as stress,
             max(e.fatigue) as fatigue, max(e.soreness) as soreness
        from entries e
        join public.physical_roster(p_group_id) r
          on r.player_id = e.player_id and r.user_id = e.user_id
       group by e.player_id, e.day
    )
    select coalesce(jsonb_agg(t order by t.player_id, t.day), '[]'::jsonb) from totals t
  );
end
$$;

-- Compare the selected day to the fourteen preceding calendar days, never including itself.
-- Missing questionnaires remain missing and the caller sees the actual denominator.
create function public.physical_hooper_baseline(p_group_id uuid, p_player_id uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  can_consult_group boolean;
begin
  select exists (select from public.physical_access() a
    where a.group_id = p_group_id and a.is_trainer) into can_consult_group;
  if p_player_id is null or not exists (
    select from public.physical_access() a
     where a.group_id = p_group_id and (a.is_trainer or a.player_id = p_player_id)
  ) or not exists (
    select from public.physical_roster(p_group_id) r where r.player_id = p_player_id
       and (can_consult_group or r.user_id = auth.uid())
  ) then raise insufficient_privilege; end if;
  if p_day is null or not isfinite(p_day)
     or p_day > (now() at time zone 'Europe/Paris')::date then raise invalid_parameter_value; end if;

  return (
    select jsonb_build_object(
      'count', count(*), 'sleep', avg(h.sleep), 'stress', avg(h.stress),
      'fatigue', avg(h.fatigue), 'soreness', avg(h.soreness),
      'hooper', avg(h.sleep + h.stress + h.fatigue + h.soreness))
      from public.physical_hoopers h
      join public.physical_roster(p_group_id) r using (player_id, user_id)
     where h.group_id = p_group_id and h.player_id = p_player_id
       and (can_consult_group or h.user_id = auth.uid())
       and h.day >= p_day - 14 and h.day < p_day
  );
end
$$;

revoke all on function public.physical_hooper_baseline(uuid,uuid,date) from public, anon, authenticated;
grant execute on function public.physical_hooper_baseline(uuid,uuid,date) to authenticated;

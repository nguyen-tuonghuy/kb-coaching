-- Private by default: missing configuration, disabled group or missing pilot approval deny access.
create table public.physical_groups (
  group_id uuid primary key references public.coaching_groups(id) on delete cascade,
  enabled boolean not null default false,
  pilot boolean not null default true
);

create table public.physical_pilot_accounts (
  group_id uuid not null references public.physical_groups(group_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (group_id, user_id)
);

-- Only a database administrator designates a trainer.
create table public.physical_trainers (
  group_id uuid not null,
  user_id uuid not null,
  primary key (group_id, user_id),
  foreign key (group_id, user_id)
    references public.coaching_group_coaches(group_id, user_id) on delete cascade
);

create table public.physical_plans (
  group_id uuid primary key references public.coaching_groups(id) on delete cascade,
  start_day date check (extract(isodow from start_day) = 1 and isfinite(start_day)),
  cycle_day date check (extract(isodow from cycle_day) = 1 and isfinite(cycle_day))
);

-- Keep a separate history for each linked account, even after a roster change.
create table public.physical_hoopers (
  group_id uuid not null references public.coaching_groups(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null check (isfinite(day)),
  sleep smallint not null check (sleep between 1 and 7),
  stress smallint not null check (stress between 1 and 7),
  fatigue smallint not null check (fatigue between 1 and 7),
  soreness smallint not null check (soreness between 1 and 7),
  primary key (group_id, day, player_id, user_id)
);

create table public.physical_activities (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.coaching_groups(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null check (isfinite(day)),
  name text not null check (length(btrim(name)) between 1 and 120),
  minutes integer not null check (minutes between 1 and 1440),
  rpe numeric not null check (rpe between 0 and 10),
  distance integer check (distance >= 0),
  task text check (length(btrim(task)) between 1 and 120),
  status text not null check (status in ('done','adapted','substituted','free')),
  check ((task is null) = (status = 'free'))
);
create index physical_activities_week on public.physical_activities(group_id, day);
create unique index physical_activity_once on public.physical_activities
  (group_id, player_id, user_id, (day - extract(isodow from day)::int + 1), task)
  where task is not null;

alter table public.physical_groups enable row level security;
alter table public.physical_pilot_accounts enable row level security;
alter table public.physical_trainers enable row level security;
alter table public.physical_plans enable row level security;
alter table public.physical_hoopers enable row level security;
alter table public.physical_activities enable row level security;
revoke all on public.physical_groups, public.physical_pilot_accounts,
  public.physical_trainers, public.physical_plans,
  public.physical_hoopers, public.physical_activities from public, anon, authenticated;

-- Internal helpers run only with the privileges of the checked RPC that invoked them.
create function public.physical_allowed(p_group_id uuid, p_user_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select from public.physical_groups g
     where g.group_id = p_group_id and g.enabled
       and (not g.pilot or exists (
         select from public.physical_pilot_accounts a
          where a.group_id = g.group_id and a.user_id = p_user_id
       ))
  )
$$;

create function public.physical_roster(p_group_id uuid)
returns table(player_id uuid, player_name text, user_id uuid)
language sql stable security invoker set search_path = '' as $$
  select a.player_id, p.display_name, a.user_id
    from public.coaching_player_accounts a
    join public.coaching_group_players gp using (group_id, player_id)
    join public.players p on p.id = a.player_id
   where a.group_id = p_group_id and gp.active and p.active
     and public.physical_allowed(a.group_id, a.user_id)
$$;

revoke all on function public.physical_allowed(uuid,uuid), public.physical_roster(uuid)
  from public, anon, authenticated;

create function public.physical_access()
returns table(group_id uuid, group_name text, player_id uuid, player_name text, is_trainer boolean)
language sql stable security definer set search_path = '' as $$
  select a.group_id, g.name, a.player_id, p.display_name, false
    from public.coaching_player_accounts a
    join public.coaching_group_players gp using (group_id, player_id)
    join public.coaching_groups g on g.id = a.group_id
    join public.players p on p.id = a.player_id
   where a.user_id = auth.uid() and gp.active and p.active
     and public.physical_allowed(a.group_id, a.user_id)
  union all
  select t.group_id, g.name, null::uuid, null::text, true
    from public.physical_trainers t
    join public.coaching_group_coaches c using (group_id, user_id)
    join public.coaching_groups g on g.id = t.group_id
   where t.user_id = auth.uid() and public.physical_allowed(t.group_id, t.user_id)
$$;

create function public.physical_week(p_group_id uuid, p_player_id uuid, p_start date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select from public.physical_access() a
     where a.group_id = p_group_id and a.player_id is not distinct from p_player_id
  ) then raise insufficient_privilege; end if;
  if p_start is null or not isfinite(p_start) or extract(isodow from p_start) <> 1
    then raise invalid_parameter_value; end if;

  return (
    with roster as (
      select * from public.physical_roster(p_group_id) r
       where p_player_id is null or (r.player_id = p_player_id and r.user_id = auth.uid())
    )
    select jsonb_build_object(
      'pilot', (select pilot from public.physical_groups where group_id = p_group_id),
      'players', coalesce((select jsonb_agg(jsonb_build_object(
        'player_id', player_id, 'player_name', player_name) order by player_name, player_id)
        from roster), '[]'::jsonb),
      'hoopers', coalesce((select jsonb_agg(jsonb_build_object(
        'player_id', h.player_id, 'day', h.day, 'sleep', h.sleep, 'stress', h.stress,
        'fatigue', h.fatigue, 'soreness', h.soreness) order by h.day, h.player_id)
        from public.physical_hoopers h join roster using (player_id, user_id)
        where h.group_id = p_group_id and h.day between p_start and p_start + 6), '[]'::jsonb),
      'activities', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'player_id', v.player_id, 'day', v.day, 'name', v.name,
        'minutes', v.minutes, 'rpe', v.rpe, 'distance', v.distance,
        'task', v.task, 'status', v.status) order by v.day, v.id)
        from public.physical_activities v join roster using (player_id, user_id)
        where v.group_id = p_group_id and v.day between p_start and p_start + 6), '[]'::jsonb),
      'plan', (select jsonb_build_object('start_day', start_day, 'cycle_day', cycle_day)
        from public.physical_plans where group_id = p_group_id)
    )
  );
end
$$;

create function public.physical_save_hooper(
  p_group_id uuid, p_player_id uuid, p_day date,
  p_sleep integer, p_stress integer, p_fatigue integer, p_soreness integer
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.physical_access()
    where group_id = p_group_id and player_id = p_player_id)
    then raise insufficient_privilege; end if;
  if p_day > (now() at time zone 'Europe/Paris')::date then raise invalid_parameter_value; end if;

  insert into public.physical_hoopers(group_id, player_id, user_id, day, sleep, stress, fatigue, soreness)
    values (p_group_id, p_player_id, auth.uid(), p_day, p_sleep, p_stress, p_fatigue, p_soreness)
  on conflict (group_id, day, player_id, user_id) do update
    set sleep = excluded.sleep, stress = excluded.stress, fatigue = excluded.fatigue, soreness = excluded.soreness;
end
$$;

create function public.physical_save_activity(
  p_group_id uuid, p_player_id uuid, p_id uuid, p_day date, p_name text,
  p_minutes integer, p_rpe numeric, p_distance integer, p_task text, p_status text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_id uuid;
begin
  if not exists (select from public.physical_access()
    where group_id = p_group_id and player_id = p_player_id)
    then raise insufficient_privilege; end if;
  if p_day > (now() at time zone 'Europe/Paris')::date then raise invalid_parameter_value; end if;

  if p_id is null then
    insert into public.physical_activities(group_id, player_id, user_id, day, name, minutes, rpe, distance, task, status)
      values (p_group_id, p_player_id, auth.uid(), p_day, btrim(p_name), p_minutes, p_rpe,
              p_distance, btrim(p_task), p_status) returning id into saved_id;
  else
    update public.physical_activities
       set day = p_day, name = btrim(p_name), minutes = p_minutes, rpe = p_rpe,
           distance = p_distance, task = btrim(p_task), status = p_status
     where id = p_id and user_id = auth.uid() and group_id = p_group_id and player_id = p_player_id
     returning id into saved_id;
    if not found then raise insufficient_privilege; end if;
  end if;
  return saved_id;
end
$$;

create function public.physical_delete_activity(p_group_id uuid, p_player_id uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.physical_activities v
   where v.id = p_id and v.group_id = p_group_id and v.player_id = p_player_id
     and v.user_id = auth.uid()
     and exists (select from public.physical_access()
       where group_id = p_group_id and player_id = p_player_id);
  if not found then raise insufficient_privilege; end if;
end
$$;

create function public.physical_set_plan(p_group_id uuid, p_start_day date, p_cycle_day date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.physical_access()
    where group_id = p_group_id and is_trainer)
    then raise insufficient_privilege; end if;
  insert into public.physical_plans(group_id, start_day, cycle_day)
    values (p_group_id, p_start_day, p_cycle_day)
  on conflict (group_id) do update
    set start_day = excluded.start_day, cycle_day = excluded.cycle_day;
end
$$;

revoke all on function public.physical_access(),
  public.physical_week(uuid,uuid,date),
  public.physical_save_hooper(uuid,uuid,date,integer,integer,integer,integer),
  public.physical_save_activity(uuid,uuid,uuid,date,text,integer,numeric,integer,text,text),
  public.physical_delete_activity(uuid,uuid,uuid),
  public.physical_set_plan(uuid,date,date)
  from public, anon, authenticated;
grant execute on function public.physical_access(),
  public.physical_week(uuid,uuid,date),
  public.physical_save_hooper(uuid,uuid,date,integer,integer,integer,integer),
  public.physical_save_activity(uuid,uuid,uuid,date,text,integer,numeric,integer,text,text),
  public.physical_delete_activity(uuid,uuid,uuid),
  public.physical_set_plan(uuid,date,date)
  to authenticated;

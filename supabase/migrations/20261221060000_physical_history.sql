-- A missing row means unknown, zero means explicit rest, positive means logged activities.
-- A single unique key serializes competing rest and activity writes, including moves.
create table public.physical_days (
  group_id uuid not null references public.coaching_groups(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null check (isfinite(day)),
  activity_count integer not null check (activity_count >= 0),
  primary key (group_id, day, player_id, user_id)
);
alter table public.physical_days enable row level security;
revoke all on public.physical_days from public, anon, authenticated;

create function public.physical_track_day()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (old.group_id, old.day, old.player_id, old.user_id)
                       = (new.group_id, new.day, new.player_id, new.user_id)
    then return null; end if;
  if tg_op <> 'DELETE' then
    insert into public.physical_days as d (group_id, day, player_id, user_id, activity_count)
      values (new.group_id, new.day, new.player_id, new.user_id, 1)
    on conflict (group_id, day, player_id, user_id) do update
      set activity_count = d.activity_count + 1 where d.activity_count > 0;
    if not found then raise check_violation using message = 'physical_day_is_rest'; end if;
  end if;
  if tg_op <> 'INSERT' then
    -- The row may already have disappeared through a parent cascade.
    update public.physical_days set activity_count = activity_count - 1
     where group_id = old.group_id and day = old.day and player_id = old.player_id and user_id = old.user_id;
    delete from public.physical_days
     where group_id = old.group_id and day = old.day and player_id = old.player_id and user_id = old.user_id
       and activity_count = 0;
  end if;
  return null;
end
$$;
revoke all on function public.physical_track_day() from public, anon, authenticated;

-- Install and backfill within the same migration transaction.
create trigger physical_track_day
after insert or update of group_id, day, player_id, user_id or delete on public.physical_activities
for each row execute function public.physical_track_day();

insert into public.physical_days(group_id, day, player_id, user_id, activity_count)
  select group_id, day, player_id, user_id, count(*)::integer
    from public.physical_activities group by group_id, day, player_id, user_id;

create function public.physical_set_rest(p_group_id uuid, p_player_id uuid, p_day date, p_rest boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.physical_access()
    where group_id = p_group_id and player_id = p_player_id)
    then raise insufficient_privilege; end if;
  if p_rest is null or p_day is null or not isfinite(p_day)
     or p_day > (now() at time zone 'Europe/Paris')::date then raise invalid_parameter_value; end if;
  if p_rest then
    insert into public.physical_days as d (group_id, day, player_id, user_id, activity_count)
      values (p_group_id, p_day, p_player_id, auth.uid(), 0)
    on conflict (group_id, day, player_id, user_id) do update
      set activity_count = 0 where d.activity_count = 0;
    if not found then raise check_violation using message = 'physical_day_has_activity'; end if;
  else
    delete from public.physical_days
     where group_id = p_group_id and day = p_day and player_id = p_player_id and user_id = auth.uid()
       and activity_count = 0;
  end if;
end
$$;

create function public.physical_rests(p_group_id uuid, p_player_id uuid, p_start date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select from public.physical_access()
    where group_id = p_group_id and player_id = p_player_id)
    then raise insufficient_privilege; end if;
  if p_start is null or not isfinite(p_start) or extract(isodow from p_start) <> 1
    then raise invalid_parameter_value; end if;
  return (select coalesce(jsonb_agg(day order by day), '[]'::jsonb)
    from public.physical_days
   where group_id = p_group_id and player_id = p_player_id and user_id = auth.uid()
     and day between p_start and p_start + 6 and activity_count = 0);
end
$$;

create function public.physical_history(p_group_id uuid, p_start date, p_weeks integer)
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
             null::integer as hooper, false as rest
        from public.physical_activities
       where group_id = p_group_id and day between first_day and last_day
      union all
      select player_id, user_id, day, 0, 0, null, true
        from public.physical_days
       where group_id = p_group_id and day between first_day and last_day and activity_count = 0
      union all
      select player_id, user_id, day, null, null, sleep + stress + fatigue + soreness, false
        from public.physical_hoopers
       where group_id = p_group_id and day between first_day and last_day
    ), totals as (
      select e.player_id, e.day, sum(e.minutes) as minutes, sum(e.charge) as charge,
             max(e.hooper) as hooper, bool_or(e.rest) as rest
        from entries e
        join public.coaching_player_accounts a
          on a.group_id = p_group_id and a.player_id = e.player_id and a.user_id = e.user_id
        join public.coaching_group_players gp
          on gp.group_id = a.group_id and gp.player_id = a.player_id
       group by e.player_id, e.day
    )
    select coalesce(jsonb_agg(t order by t.player_id, t.day), '[]'::jsonb) from totals t
  );
end
$$;

revoke all on function public.physical_set_rest(uuid,uuid,date,boolean),
  public.physical_rests(uuid,uuid,date), public.physical_history(uuid,date,integer)
  from public, anon, authenticated;
grant execute on function public.physical_set_rest(uuid,uuid,date,boolean),
  public.physical_rests(uuid,uuid,date), public.physical_history(uuid,date,integer)
  to authenticated;

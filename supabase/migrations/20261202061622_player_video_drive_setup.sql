begin;

create table public.coaching_group_drive_roots (
  group_id uuid primary key references public.coaching_groups(id) on delete cascade,
  folder_id text not null unique check (folder_id ~ '^[A-Za-z0-9_-]{10,200}$')
);

create table public.coaching_player_drive_setup (
  group_id uuid not null,
  player_id uuid not null,
  folder_id text unique check (folder_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  parent_id text check (parent_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  folder_name text,
  creating_until timestamptz,
  issue text check (issue in ('legacy_folder', 'folder_unavailable', 'root_unavailable')),
  primary key (group_id, player_id),
  foreign key (group_id, player_id) references public.coaching_group_players(group_id, player_id) on delete cascade,
  check ((folder_id is null and parent_id is null and folder_name is null)
      or (folder_id is not null and parent_id is not null and folder_name is not null))
);

-- Retained IDs keep abandoned remote creations outside recursive sync.
create table public.coaching_retired_drive_folders (
  folder_id text primary key,
  group_id uuid not null,
  parent_id text not null
);
alter table public.coaching_retired_drive_folders enable row level security;
revoke all on public.coaching_retired_drive_folders from public, anon, authenticated;
grant select on public.coaching_retired_drive_folders to service_role;

create table private.video_drive_topology_version (
  singleton boolean primary key check (singleton),
  version bigint not null
);
insert into private.video_drive_topology_version values (true,0);

create function public.get_video_drive_topology(p_folder_ids text[] default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('version',v.version::text,'folders',coalesce((
    select jsonb_agg(to_jsonb(f)) from (
      select folder_id,group_id,'root'::text as kind,null::text as parent_id from public.coaching_group_drive_roots
      union select parent_id,group_id,'root',null from public.coaching_player_drive_setup where parent_id is not null
      union all select drive_folder_id,group_id,'individual',null from public.coaching_player_drive_links where drive_folder_id is not null
      union all select folder_id,group_id,'individual',parent_id from public.coaching_player_drive_setup where folder_id is not null
      union all select folder_id,group_id,'retired',parent_id from public.coaching_retired_drive_folders
    ) f where p_folder_ids is null or f.folder_id=any(p_folder_ids)
  ),'[]'::jsonb)) from private.video_drive_topology_version v where v.singleton;
$$;
revoke all on function public.get_video_drive_topology(text[]) from public, anon, authenticated;
grant execute on function public.get_video_drive_topology(text[]) to service_role;

alter table public.coaching_group_drive_roots enable row level security;
alter table public.coaching_player_drive_setup enable row level security;
revoke all on public.coaching_group_drive_roots, public.coaching_player_drive_setup from public, anon, authenticated;
grant select on public.coaching_group_drive_roots, public.coaching_player_drive_setup to service_role;
create unique index coaching_player_drive_links_folder_uidx
  on public.coaching_player_drive_links(drive_folder_id) where drive_folder_id is not null;

-- Preserve the published RPC shape and derive player access from the active roster.
create or replace function public.get_player_video_config(p_group_id uuid,p_player_id uuid default null)
returns table(player_id uuid,player_name text,drive_folder_id text,feedback_doc_id text)
language plpgsql security definer set search_path='' as $$
declare v_player_id uuid; v_coach boolean;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  v_coach:=p_player_id is not null and private.is_group_coach(p_group_id);
  if v_coach then
    v_player_id:=p_player_id;
  else
    select a.player_id into v_player_id from public.coaching_player_accounts a
    where a.group_id=p_group_id and a.user_id=auth.uid();
    if p_player_id is not null and p_player_id is distinct from v_player_id then
      raise insufficient_privilege;
    end if;
  end if;

  return query
    select p.id,p.display_name,l.drive_folder_id,l.feedback_doc_id
    from public.coaching_group_players gp join public.players p on p.id=gp.player_id
    left join public.coaching_player_drive_links l on l.group_id=gp.group_id and l.player_id=gp.player_id
    where gp.group_id=p_group_id and gp.player_id=v_player_id and (gp.active or v_coach);
  if not found then raise insufficient_privilege; end if;
end $$;

revoke all on function public.get_player_video_config(uuid,uuid) from public, anon;
grant execute on function public.get_player_video_config(uuid,uuid) to authenticated;

-- The deployed frontend already finalizes exclusively through player-drive.
-- This retired RPC accepted an arbitrary Drive file ID without checking its parent.
revoke execute on function public.register_my_player_video(uuid,text,text,text,bigint,text,text) from public, anon, authenticated;
revoke insert, update, delete on public.coaching_player_videos from public, anon, authenticated;

create function public.get_group_video_drive_setup(p_group_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_owner boolean; v_root text;
begin
  select c.role='owner' into v_owner from public.coaching_group_coaches c
  where c.group_id=p_group_id and c.user_id=auth.uid();
  if not found then raise insufficient_privilege; end if;
  select r.folder_id into v_root from public.coaching_group_drive_roots r where r.group_id=p_group_id;
  return jsonb_build_object('can_manage',v_owner,'root_configured',v_root is not null,
    'root_id',case when v_owner then v_root end,'players',coalesce((
      select jsonb_agg(jsonb_build_object('player_id',gp.player_id,'can_reset',v_owner and s.folder_id is not null
        and l.drive_folder_id is null and v_root is distinct from s.parent_id
        and v_root is not null and (s.creating_until is null or s.creating_until<=statement_timestamp()),'state',case
        when s.issue='folder_unavailable' and l.drive_folder_id is not null then 'folder_unavailable'
        when l.drive_folder_id is not null then 'associated'
        when s.issue='legacy_folder' then 'legacy_folder'
        when s.issue='root_unavailable' and s.parent_id is not distinct from v_root then 'root_unavailable'
        when s.issue='root_unavailable' and s.folder_id is not null then 'root_unavailable'
        when v_root is null and s.folder_id is null then 'root_missing'
        else 'pending' end))
      from public.coaching_group_players gp
      left join public.coaching_player_drive_links l using (group_id,player_id)
      left join public.coaching_player_drive_setup s using (group_id,player_id)
      where gp.group_id=p_group_id and gp.active
    ),'[]'::jsonb));
end $$;

revoke all on function public.get_group_video_drive_setup(uuid) from public, anon;
grant execute on function public.get_group_video_drive_setup(uuid) to authenticated;

-- Only the Edge Function may pass a Drive ID that it obtained or verified.
create function public.write_player_video_drive_setup(
  p_action text,p_actor uuid,p_group_id uuid,p_player_id uuid default null,
  p_folder_id text default null,p_parent_id text default null,p_issue text default null,p_topology_version text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_root text; v_link text; v_name text; v_version text;
  v_setup public.coaching_player_drive_setup%rowtype;
begin
  if p_action in ('root','manual','reset') then
    if not exists (select 1 from public.coaching_group_coaches c where c.group_id=p_group_id and c.user_id=p_actor and c.role='owner')
      then raise insufficient_privilege; end if;
  elsif p_action in ('reserve','begin_create','complete','issue') then
    if not exists (select 1 from public.coaching_player_accounts a
      where a.group_id=p_group_id and a.player_id=p_player_id and a.user_id=p_actor)
      and not (p_action='issue' and exists (select 1 from public.coaching_group_coaches c
        where c.group_id=p_group_id and c.user_id=p_actor))
      then raise insufficient_privilege; end if;
  else
    raise invalid_parameter_value;
  end if;

  -- Serialize the few configuration writes, including checks crossing the three tables.
  perform pg_advisory_xact_lock(194671125,1);
  select r.folder_id into v_root from public.coaching_group_drive_roots r where r.group_id=p_group_id;

  select version::text into v_version from private.video_drive_topology_version where singleton;
  if p_action in ('root','manual','reset') and p_topology_version is distinct from v_version then
    raise exception using errcode='40001',message='drive_topology_changed';
  end if;

  if p_action='root' then
    if p_folder_id is null then raise invalid_parameter_value; end if;
    if exists (select 1 from public.coaching_player_drive_links l where l.drive_folder_id=p_folder_id)
      or exists (select 1 from public.coaching_player_drive_setup s where s.folder_id=p_folder_id or (s.parent_id=p_folder_id and s.group_id<>p_group_id))
      or exists (select 1 from public.coaching_retired_drive_folders t where t.folder_id=p_folder_id)
      then raise unique_violation; end if;
    insert into public.coaching_group_drive_roots(group_id,folder_id) values(p_group_id,p_folder_id)
    on conflict (group_id) do update set folder_id=excluded.folder_id;
    update public.coaching_player_drive_setup set issue=null
      where group_id=p_group_id and folder_id is null and issue in ('root_unavailable','legacy_folder');
    update private.video_drive_topology_version set version=version+1 where singleton;
    return '{}'::jsonb;
  end if;

  select p.display_name into v_name from public.coaching_group_players gp
  join public.players p on p.id=gp.player_id
  where gp.group_id=p_group_id and gp.player_id=p_player_id and gp.active
  for share of gp;
  if not found then raise insufficient_privilege; end if;
  select l.drive_folder_id into v_link from public.coaching_player_drive_links l where l.group_id=p_group_id and l.player_id=p_player_id;
  select * into v_setup from public.coaching_player_drive_setup s where s.group_id=p_group_id and s.player_id=p_player_id;

  if p_action='issue' then
    -- Ignore observations made before another invocation linked the folder or changed roots.
    if (p_issue in ('legacy_folder','root_unavailable') and
        (v_link is not null or p_parent_id is distinct from coalesce(v_setup.parent_id,v_root)))
      or (p_issue='folder_unavailable' and v_link is distinct from p_folder_id)
      then return '{}'::jsonb; end if;
    if p_issue is null then
      update public.coaching_player_drive_setup set issue=null
        where group_id=p_group_id and player_id=p_player_id and v_link=p_folder_id and issue is not null;
    else
      insert into public.coaching_player_drive_setup(group_id,player_id,issue) values(p_group_id,p_player_id,p_issue)
      on conflict (group_id,player_id) do update set issue=excluded.issue;
    end if;
    return '{}'::jsonb;
  end if;

  if p_action='reset' then
    if v_link is not null or v_setup.folder_id is null or v_setup.folder_id is distinct from p_folder_id
      or v_setup.parent_id is distinct from p_parent_id or v_root is null or v_root=v_setup.parent_id
      or v_setup.creating_until>clock_timestamp() then
      raise exception using errcode='40001',message='drive_reservation_changed_or_busy';
    end if;
    insert into public.coaching_retired_drive_folders(folder_id,group_id,parent_id)
      values(v_setup.folder_id,p_group_id,v_setup.parent_id);
    delete from public.coaching_player_drive_setup where group_id=p_group_id and player_id=p_player_id;
    update private.video_drive_topology_version set version=version+1 where singleton;
    return '{}'::jsonb;
  end if;

  if p_action='begin_create' then
    if v_link=p_folder_id then return jsonb_build_object('linked',v_link); end if;
    if v_link is not null or v_setup.folder_id is null or v_setup.folder_id is distinct from p_folder_id
      or v_setup.parent_id is distinct from p_parent_id then
      raise exception using errcode='40001',message='drive_reservation_changed_or_busy';
    end if;
    -- The remote POST has a 15-second deadline. Keep a longer window before reset.
    update public.coaching_player_drive_setup set creating_until=clock_timestamp()+interval '60 seconds'
      where group_id=p_group_id and player_id=p_player_id;
    return '{}'::jsonb;
  end if;

  if v_link is not null then
    if p_action='manual' and v_link<>p_folder_id then raise unique_violation; end if;
    return jsonb_build_object('linked',v_link);
  end if;

  if p_action='reserve' then
    if v_setup.folder_id is not null then return to_jsonb(v_setup); end if;
    if p_topology_version is distinct from v_version then
      raise exception using errcode='40001',message='drive_topology_changed';
    end if;
  end if;
  if p_folder_id is null then raise invalid_parameter_value; end if;
  if p_action in ('reserve','manual') and (v_root is null or v_root is distinct from p_parent_id)
    then raise exception using errcode='40001',message='drive_root_changed'; end if;
  if p_action='complete' and (v_setup.folder_id is distinct from p_folder_id or v_setup.parent_id is distinct from p_parent_id)
    then raise insufficient_privilege; end if;
  if p_action='manual' and v_setup.folder_id is not null and v_setup.folder_id<>p_folder_id
    then raise exception using errcode='40001',message='drive_reservation_exists'; end if;
  if exists (select 1 from public.coaching_group_drive_roots r where r.folder_id=p_folder_id)
    or exists (select 1 from public.coaching_player_drive_setup s where s.parent_id=p_folder_id)
    or exists (select 1 from public.coaching_player_drive_links l where l.drive_folder_id=p_folder_id)
    or exists (select 1 from public.coaching_retired_drive_folders t where t.folder_id=p_folder_id)
    or exists (select 1 from public.coaching_player_drive_setup s where s.folder_id=p_folder_id
      and (s.group_id,s.player_id)<>(p_group_id,p_player_id))
    then raise unique_violation; end if;

  if p_action='reserve' then
    insert into public.coaching_player_drive_setup(group_id,player_id,folder_id,parent_id,folder_name)
      values(p_group_id,p_player_id,p_folder_id,p_parent_id,v_name)
    on conflict (group_id,player_id) do update
      set folder_id=excluded.folder_id,parent_id=excluded.parent_id,folder_name=excluded.folder_name,issue=null
    returning * into v_setup;
    update private.video_drive_topology_version set version=version+1 where singleton;
    return to_jsonb(v_setup);
  end if;

  -- Existing feedback metadata survives if a link row has no folder yet.
  insert into public.coaching_player_drive_links(group_id,player_id,drive_folder_id)
    values(p_group_id,p_player_id,p_folder_id)
  on conflict (group_id,player_id) do update set drive_folder_id=excluded.drive_folder_id
    where public.coaching_player_drive_links.drive_folder_id is null
  returning drive_folder_id into v_link;
  if v_link is null then raise unique_violation; end if;
  delete from public.coaching_player_drive_setup where group_id=p_group_id and player_id=p_player_id;
  update private.video_drive_topology_version set version=version+1 where singleton;
  return jsonb_build_object('linked',v_link);
end $$;

revoke all on function public.write_player_video_drive_setup(text,uuid,uuid,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.write_player_video_drive_setup(text,uuid,uuid,uuid,text,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;

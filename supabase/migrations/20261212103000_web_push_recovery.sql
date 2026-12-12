begin;

-- Keep the queue's existing seven-day retention. Historical finished rows
-- have unknown outcomes and must never be treated as failed deliveries.
alter table private.web_push_deliveries
  add column last_outcome text check(last_outcome in ('accepted','expired','missed','skip','retry')),
  add column last_result_at timestamptz,
  add column last_provider_status smallint check(last_provider_status between 100 and 599),
  add column recovery_checked_at timestamptz;

create index web_push_recovery_pending on private.web_push_deliveries(device_id,event_id)
  where last_outcome in ('expired','missed') and recovery_checked_at is null;

create or replace function public.claim_web_push()
returns jsonb language plpgsql security definer set search_path='' as $$
declare item private.web_push_events; result jsonb; claim uuid:=gen_random_uuid(); cutoff timestamptz;
begin
  select greatest(enabled_since,now()-interval '2 hours') into cutoff
  from private.web_push_configuration where enabled;
  if not found then return '[]'::jsonb; end if;
  for item in select * from private.web_push_events
    where not expanded and created_at>=cutoff
    order by created_at limit 30 for update skip locked
  loop
    -- Record eligible missed deliveries at expansion, not by guessing past rights
    -- upon renewal. Expired devices never receive a lease for these rows.
    insert into private.web_push_deliveries(event_id,device_id,done,last_outcome)
    select item.id,d.id,d.disabled_at is not null,
      case when d.disabled_at is not null then 'missed' end from private.web_push_targets(item) t
    join private.web_push_devices d on d.user_id=t.user_id
      and (d.disabled_at is null or (d.disabled_reason='provider_expired' and item.kind<>'test'))
    left join public.web_push_preferences p on p.user_id=t.user_id
    where (item.kind<>'test' or d.id=item.source_id)
      and d.created_at<=item.created_at and private.web_push_allowed(item.kind,p)
      and private.web_push_rollout_allows(t.user_id,item.created_at)
    on conflict do nothing;
    update private.web_push_events set expanded=true where id=item.id;
  end loop;
  with ready as (
    select q.event_id,q.device_id from private.web_push_deliveries q
    join private.web_push_events e on e.id=q.event_id
    where not q.done and q.next_at<=now() and e.created_at>=cutoff
    order by q.next_at limit 15 for update of q skip locked
  ), picked as (
    update private.web_push_deliveries q set lease=claim,next_at=now()+interval '2 minutes',attempts=q.attempts+1
    from ready r where q.event_id=r.event_id and q.device_id=r.device_id
    returning q.event_id,q.device_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('event',event_id,'device',device_id,'lease',claim)), '[]'::jsonb)
  into result from picked;
  return result;
end $$;

create or replace function public.finish_web_push(p_results jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare item record; affected uuid; diagnostic text;
begin
  for item in select * from jsonb_to_recordset(p_results)
    as r(event uuid,device uuid,lease uuid,outcome text,retry_after integer,
      subscription_version text,provider_status integer,detail text)
  loop
    update private.web_push_deliveries
    set done=item.outcome<>'retry' or attempts>=4,lease=null,
        last_result_at=now(),last_provider_status=item.provider_status,
        last_outcome=case
          when item.outcome='sent' then 'accepted'
          when item.outcome='expired' and item.provider_status in (404,410) then 'expired'
          -- Jobs leased before another batch expired this subscription may
          -- subsequently be skipped at preparation.
          when item.outcome='skip' and item.subscription_version is null and exists(
            select 1 from private.web_push_devices d where d.id=item.device and d.disabled_reason='provider_expired'
          ) then 'missed'
          when item.outcome='retry' then 'retry'
          else 'skip' end,
        next_at=now()+make_interval(secs=>greatest(60*(2^attempts)::integer,
          least(1800,coalesce(item.retry_after,0))))
    where event_id=item.event and device_id=item.device and lease=item.lease;
    if not found then continue; end if;
    if item.outcome='expired' and item.provider_status in (404,410) then
      update private.web_push_devices set disabled_at=now(),disabled_reason='provider_expired',revision=revision+1
      where id=item.device and disabled_at is null and revision::text=item.subscription_version
      returning user_id into affected;
      if found then
        insert into private.web_push_lifecycle(user_id,device_id,kind,provider_status)
        values(affected,item.device,'provider_expired',item.provider_status);
        continue;
      end if;
    end if;
    if item.provider_status between 400 and 599 or item.detail in ('provider_network','provider_configuration','invalid_endpoint') then
      diagnostic:=case when item.detail in ('provider_network','provider_configuration','invalid_endpoint') then item.detail
        when item.provider_status in (401,403) then 'provider_configuration' else 'provider_http' end;
      insert into private.web_push_lifecycle(user_id,device_id,kind,provider_status)
      select user_id,id,diagnostic,case when item.provider_status between 400 and 599 then item.provider_status end
      from private.web_push_devices where id=item.device
        and not exists(select 1 from private.web_push_lifecycle l where l.device_id=item.device
          and l.kind=diagnostic and l.at>now()-interval '10 minutes'
          and l.provider_status is not distinct from
            case when item.provider_status between 400 and 599 then item.provider_status end);
    end if;
  end loop;
end $$;

create or replace function public.web_push_device_state(p_proof uuid,p_endpoint text)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when c.public_key is null then jsonb_build_object('state','unavailable')
    else jsonb_build_object('state',case when d.id is not null and d.disabled_at is null then 'active'
      when coalesce(d.disabled_reason,r.reason)='provider_expired' then 'expired'
      when coalesce(d.disabled_reason,r.reason)='revoked' then 'revoked'
      when d.disabled_at is not null or r.reason='unknown_disabled' then 'unknown_disabled'
      else 'missing' end,
      'recovery_pending',exists(
        select 1 from private.web_push_deliveries q
        join private.web_push_events e on e.id=q.event_id
        where q.device_id=d.id and q.last_outcome in ('expired','missed') and q.recovery_checked_at is null
          and e.created_at>now()-interval '48 hours' and e.kind<>'test'
      ),
      'key',c.public_key,'id',d.id,'matches',case when d.id is not null then d.endpoint=p_endpoint
        else r.endpoint_hash=sha256(convert_to(p_endpoint,'UTF8')) end)
    end
  from (select public.web_push_public_key() as public_key) c
  left join private.web_push_devices d on d.user_id=auth.uid() and d.proof=p_proof
  left join private.web_push_retired_subscriptions r on d.id is null and r.user_id=auth.uid()
    and r.proof_hash=sha256(convert_to(p_proof::text,'UTF8')) and r.retired_at>now()-interval '30 days'
$$;

-- At most one local catch-up per account and event. A claim is not proof of
-- display. Preserve the normal delivery path on other devices until it settles.
create function public.claim_web_push_recovery(p_proof uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); device uuid; result jsonb;
begin
  if uid is null or p_proof is null then raise exception 'Connexion requise' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7239));
  select d.id into device from private.web_push_devices d
  where d.user_id=uid and d.proof=p_proof and d.disabled_at is null;
  if not found or not private.web_push_rollout_allows(uid,statement_timestamp()) then
    return jsonb_build_object('videos',0,'annotations',0,'messages',0,'training',0);
  end if;

  -- Use one snapshot for the barrier and all claims. A second repaired
  -- device must not consume a partial summary while a sibling is waiting.
  with unsettled as materialized (
    select 1
    from private.web_push_devices owner_device
    join private.web_push_deliveries missed on missed.device_id=owner_device.id
    join private.web_push_events e on e.id=missed.event_id
    join private.web_push_deliveries pending on pending.event_id=e.id
    join private.web_push_devices peer on peer.id=pending.device_id
    where owner_device.user_id=uid and peer.user_id=uid
      and (owner_device.disabled_at is null or owner_device.disabled_reason='provider_expired')
      and missed.last_outcome in ('expired','missed') and missed.recovery_checked_at is null
      and e.kind<>'test' and not pending.done
      and (e.created_at>now()-interval '2 hours' or (pending.lease is not null and pending.next_at>now()))
    limit 1
  ), checked as (
    update private.web_push_deliveries q set recovery_checked_at=now()
    from private.web_push_events e
    where q.event_id=e.id and q.device_id=device
      and q.last_outcome in ('expired','missed') and q.recovery_checked_at is null
      and e.created_at>now()-interval '48 hours' and e.kind<>'test'
      and not exists(select 1 from unsettled)
    returning q.event_id
  ), eligible as (
    select e.kind
    from checked c join private.web_push_events e on e.id=c.event_id
    left join public.web_push_preferences p on p.user_id=uid
    where private.web_push_rollout_allows(uid,e.created_at)
      and private.web_push_allowed(e.kind,p)
      and not exists(
        select 1 from private.web_push_deliveries other
        join private.web_push_devices d on d.id=other.device_id
        where other.event_id=e.id and other.device_id<>device and d.user_id=uid
          and (other.last_outcome='accepted' or other.recovery_checked_at is not null)
      )
      -- Reuse the normal message read, membership and collection checks.
      and exists(
        select 1 from private.web_push_targets(e) t where t.user_id=uid
          and (e.kind<>'collection' or not exists(
            select 1 from public.training_player_declarations x
            where x.occurrence_id=e.source_id and x.player_id=t.player_id
          ))
      )
      and (e.kind not in ('video','analysis','annotation') or not exists(
        select 1 from public.coaching_player_video_reads r
        where r.user_id=uid and r.seen_at>=e.created_at and r.video_id=
          case when e.kind='annotation' then (
            select n.video_id from public.coaching_player_video_notes n where n.id=e.source_id
          ) else e.source_id end
      ))
  )
  select case when exists(select 1 from unsettled) then jsonb_build_object('deferred',true)
  else jsonb_build_object(
    'videos',count(*) filter(where kind='video'),
    'annotations',count(*) filter(where kind in ('annotation','analysis')),
    'messages',count(*) filter(where kind='message'),
    'training',count(*) filter(where kind='collection')
  ) end into result from eligible;
  return result;
end $$;

revoke all on function public.claim_web_push_recovery(uuid) from public,anon,authenticated;
grant execute on function public.claim_web_push_recovery(uuid) to authenticated;
commit;

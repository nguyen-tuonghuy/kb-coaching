-- Claim once per device and event. A provider accepting a delivery on
-- another device does not imply the user read it. Keep prior claims intact.
begin;
create or replace function public.claim_web_push_recovery(p_proof uuid)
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

  with checked as (
    update private.web_push_deliveries q set recovery_checked_at=now()
    from private.web_push_events e
    where q.event_id=e.id and q.device_id=device
      and q.last_outcome in ('expired','missed') and q.recovery_checked_at is null
      and e.created_at>now()-interval '48 hours' and e.kind<>'test'
    returning q.event_id
  ), eligible as (
    select e.kind
    from checked c join private.web_push_events e on e.id=c.event_id
    left join public.web_push_preferences p on p.user_id=uid
    where private.web_push_rollout_allows(uid,e.created_at)
      and private.web_push_allowed(e.kind,p)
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
  select jsonb_build_object(
    'videos',count(*) filter(where kind='video'),
    'annotations',count(*) filter(where kind in ('annotation','analysis')),
    'messages',count(*) filter(where kind='message'),
    'training',count(*) filter(where kind='collection')
  ) into result from eligible;
  return result;
end $$;

revoke all on function public.claim_web_push_recovery(uuid) from public,anon,authenticated;
grant execute on function public.claim_web_push_recovery(uuid) to authenticated;
commit;

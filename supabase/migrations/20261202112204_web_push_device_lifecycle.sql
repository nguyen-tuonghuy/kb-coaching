begin;

alter table private.web_push_devices
  add column revision bigint not null default 1,
  add column disabled_reason text check (disabled_reason in ('revoked','provider_expired'));

create table private.web_push_lifecycle (
  at timestamptz not null default now(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid,
  kind text not null check (kind in ('registered','renewed','revoked','provider_expired',
    'repair_succeeded','repair_deferred','provider_http','provider_network','provider_configuration','invalid_endpoint')),
  provider_status smallint check (provider_status between 100 and 599)
);
alter table private.web_push_lifecycle enable row level security;
revoke all on private.web_push_lifecycle from public,anon,authenticated;
create index web_push_lifecycle_retention on private.web_push_lifecycle(at);
create index web_push_lifecycle_device_recent on private.web_push_lifecycle(device_id,kind,at);
create index web_push_lifecycle_account_recent on private.web_push_lifecycle(user_id,kind,at);

-- Keep a minimal, private reason after the seven-day purge. These fingerprints
-- are used for matching only and are excluded from the diagnostic journal.
create table private.web_push_retired_subscriptions (
  user_id uuid not null references auth.users(id) on delete cascade,
  proof_hash bytea not null,
  endpoint_hash bytea,
  reason text not null check (reason in ('revoked','provider_expired','unknown_disabled')),
  retired_at timestamptz not null,
  primary key(user_id,proof_hash)
);
alter table private.web_push_retired_subscriptions enable row level security;
revoke all on private.web_push_retired_subscriptions from public,anon,authenticated;
create index web_push_retired_subscriptions_retention on private.web_push_retired_subscriptions(retired_at);

create function private.keep_web_push_retirement()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.disabled_at > now()-interval '30 days' and exists(select 1 from auth.users where id=old.user_id) then
    insert into private.web_push_retired_subscriptions(user_id,proof_hash,endpoint_hash,reason,retired_at)
    values(old.user_id,sha256(convert_to(old.proof::text,'UTF8')),sha256(convert_to(old.endpoint,'UTF8')),
      coalesce(old.disabled_reason,'unknown_disabled'),old.disabled_at)
    on conflict(user_id,proof_hash) do update set endpoint_hash=excluded.endpoint_hash,
      reason=excluded.reason,retired_at=excluded.retired_at;
  end if;
  return old;
end $$;
revoke all on function private.keep_web_push_retirement() from public,anon,authenticated;
create trigger web_push_keep_retirement before delete on private.web_push_devices
  for each row execute function private.keep_web_push_retirement();

create or replace function public.register_web_push(
  p_owner uuid,p_proof uuid,p_endpoint text,p_p256dh text,p_auth text
) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); result uuid; current_device private.web_push_devices; changed boolean; retired private.web_push_retired_subscriptions;
begin
  if uid is null or uid is distinct from p_owner then raise exception 'Connexion requise' using errcode='42501'; end if;
  if not private.web_push_rollout_allows(uid,statement_timestamp()) then
    raise exception 'Notifications indisponibles' using errcode='55000';
  end if;
  if p_proof is null or p_endpoint is null or length(p_endpoint)>2048 or
     p_endpoint !~ '^https://(fcm[.]googleapis[.]com|([a-z0-9-]+[.])?push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]push[.]apple[.]com|[a-z0-9-]+[.]notify[.]windows[.]com|android[.]googleapis[.]com)/[A-Za-z0-9_/?=%.&:+~-]+$' or
     p_p256dh is null or p_p256dh !~ '^B[A-Za-z0-9_-]{86}$' or
     p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    raise exception 'Abonnement invalide' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7239));
  select * into current_device from private.web_push_devices where proof=p_proof and user_id=uid for update;
  if found then
    if current_device.disabled_at is not null and
       (current_device.disabled_reason is distinct from 'provider_expired' or current_device.endpoint=p_endpoint) then
      raise exception 'Appareil désactivé' using errcode='55000';
    end if;
    changed := (current_device.endpoint,current_device.p256dh,current_device.auth_key)
      is distinct from (p_endpoint,p_p256dh,p_auth);
    if not changed then return current_device.id; end if;
  end if;
  if current_device.id is null then
    select * into retired from private.web_push_retired_subscriptions
    where user_id=uid and proof_hash=sha256(convert_to(p_proof::text,'UTF8'))
      and retired_at>now()-interval '30 days';
    if found and (retired.reason<>'provider_expired' or retired.endpoint_hash=sha256(convert_to(p_endpoint,'UTF8'))) then
      raise exception 'Appareil désactivé' using errcode='55000';
    end if;
  end if;
  if current_device.disabled_at is not null or current_device.id is null then
    if (select count(*) from private.web_push_devices where user_id=uid and disabled_at is null)>=10 then
      raise exception 'Limite de dix appareils atteinte' using errcode='54000';
    end if;
  end if;
  if current_device.id is not null then
    update private.web_push_devices set endpoint=p_endpoint,p256dh=p_p256dh,auth_key=p_auth,
      refreshed_at=now(),disabled_at=null,disabled_reason=null,revision=revision+1
    where id=current_device.id returning id into result;
    insert into private.web_push_lifecycle(user_id,device_id,kind) values(uid,result,'renewed');
  else
    insert into private.web_push_devices(user_id,proof,endpoint,p256dh,auth_key)
      values(uid,p_proof,p_endpoint,p_p256dh,p_auth) returning id into result;
    if retired.user_id is not null then
      delete from private.web_push_retired_subscriptions
      where user_id=uid and proof_hash=retired.proof_hash;
    end if;
    insert into private.web_push_lifecycle(user_id,device_id,kind) values(uid,result,'registered');
  end if;
  return result;
exception when unique_violation then
  -- Keep the ownership constraint without exposing its endpoint or proof in the error detail.
  raise exception 'Abonnement déjà enregistré' using errcode='23505';
end $$;

create or replace function public.disable_web_push(p_proof uuid)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); affected uuid;
begin
  if uid is null or p_proof is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7239));
  update private.web_push_devices set disabled_at=now(),disabled_reason='revoked',revision=revision+1
  where user_id=uid and proof=p_proof and
    (disabled_at is null or disabled_reason is distinct from 'revoked') returning id into affected;
  if found then
    insert into private.web_push_lifecycle(user_id,device_id,kind) values(uid,affected,'revoked');
  elsif not exists(select 1 from private.web_push_devices where user_id=uid and proof=p_proof) then
    update private.web_push_retired_subscriptions set reason='revoked',retired_at=now()
    where user_id=uid and proof_hash=sha256(convert_to(p_proof::text,'UTF8'))
      and (reason<>'revoked' or retired_at<=now()-interval '30 days');
    if not exists(select 1 from private.web_push_retired_subscriptions
                  where user_id=uid and proof_hash=sha256(convert_to(p_proof::text,'UTF8'))) then
      -- Bound proof-only records while guarding against a late registration.
      if (select count(*) from private.web_push_retired_subscriptions
          where user_id=uid and endpoint_hash is null and retired_at>now()-interval '30 days')>=20 then
        raise exception 'Limite de révocations sans appareil atteinte' using errcode='54000';
      end if;
      insert into private.web_push_retired_subscriptions(user_id,proof_hash,reason,retired_at)
      values(uid,sha256(convert_to(p_proof::text,'UTF8')),'revoked',now());
    end if;
  end if;
end $$;

create function public.web_push_device_state(p_proof uuid,p_endpoint text)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when c.public_key is null then jsonb_build_object('state','unavailable')
    else jsonb_build_object('state',case when d.id is not null and d.disabled_at is null then 'active'
      when coalesce(d.disabled_reason,r.reason)='provider_expired' then 'expired'
      when coalesce(d.disabled_reason,r.reason)='revoked' then 'revoked'
      when d.disabled_at is not null or r.reason='unknown_disabled' then 'unknown_disabled'
      else 'missing' end,
      'key',c.public_key,'id',d.id,'matches',case when d.id is not null then d.endpoint=p_endpoint
        else r.endpoint_hash=sha256(convert_to(p_endpoint,'UTF8')) end)
    end
  from (select public.web_push_public_key() as public_key) c
  left join private.web_push_devices d on d.user_id=auth.uid() and d.proof=p_proof
  left join private.web_push_retired_subscriptions r on d.id is null and r.user_id=auth.uid()
    and r.proof_hash=sha256(convert_to(p_proof::text,'UTF8')) and r.retired_at>now()-interval '30 days'
$$;

-- An unsuccessful report also records that repair was attempted. Limit reports per account.
create function public.report_web_push_repair(p_succeeded boolean)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); kind_name text:=case when p_succeeded then 'repair_succeeded' else 'repair_deferred' end;
begin
  if uid is null or not private.web_push_rollout_allows(uid,statement_timestamp()) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7239));
  insert into private.web_push_lifecycle(user_id,kind)
  select uid,kind_name where not exists(
    select 1 from private.web_push_lifecycle where user_id=uid and kind=kind_name and at>now()-interval '10 minutes'
  );
end $$;

revoke all on function public.web_push_device_state(uuid,text),public.report_web_push_repair(boolean) from public,anon,authenticated;
grant execute on function public.web_push_device_state(uuid,text),public.report_web_push_repair(boolean) to authenticated;

create or replace function public.prepare_web_push(p_jobs jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('event',r.event,'device',r.device,'lease',r.lease,'send',v.kind is not null)
      || case when v.kind is null then '{}'::jsonb else to_jsonb(v) end
  ),'[]'::jsonb)
  from jsonb_to_recordset(p_jobs) as r(event uuid,device uuid,lease uuid)
  left join lateral (
    select e.kind,d.endpoint,d.p256dh,d.auth_key as auth,t.group_id as "group",
      t.player_id as player,t.staff,d.revision::text as subscription_version
    from private.web_push_deliveries q
    join private.web_push_events e on e.id=q.event_id
    join private.web_push_devices d on d.id=q.device_id
    join lateral (
      select * from private.web_push_targets(e) t where t.user_id=d.user_id
      order by t.group_id,t.player_id limit 1
    ) t on true
    left join public.web_push_preferences p on p.user_id=d.user_id
    where q.event_id=r.event and q.device_id=r.device and q.lease=r.lease
      and not q.done and q.next_at>now() and q.attempts<=4
      and d.disabled_at is null and e.created_at>now()-interval '2 hours'
      and private.web_push_allowed(e.kind,p)
      and private.web_push_rollout_allows(d.user_id,e.created_at)
  ) v on true
$$;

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

-- In environments with the existing Push cron, keep diagnostics independent of the delivery queue.
do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.schedule('kc-web-push-lifecycle-cleanup','29 3 * * *',
      $job$delete from private.web_push_lifecycle where at<now()-interval '30 days';
        delete from private.web_push_retired_subscriptions where retired_at<now()-interval '30 days';$job$);
  end if;
end $$;

commit;

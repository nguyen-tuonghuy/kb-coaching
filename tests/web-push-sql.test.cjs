const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migration = name => readFileSync(join(__dirname, '../supabase/migrations', name), 'utf8');
const uuid = n => '12345678-0000-4000-8000-' + String(n).padStart(12, '0');
const [coach, player, absent, outsider, group, otherGroup, athlete, bench, unrelated, session, occurrence, exercise] =
  Array.from({ length: 12 }, (_, i) => uuid(i + 1));

test('Web Push reuses business access, isolates devices and leases delivery', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create table coaching_group_coaches(group_id uuid,user_id uuid);
    create table coaching_group_players(group_id uuid,player_id uuid,active boolean);
    create table coaching_player_accounts(group_id uuid,player_id uuid,user_id uuid);
    create table coaching_player_videos(id uuid,group_id uuid,player_id uuid,status text,uploaded_by uuid,reviewed_by uuid);
    create table coaching_player_video_reads(video_id uuid,user_id uuid,seen_at timestamptz);
    create table training_player_declarations(session_id uuid,occurrence_id uuid,player_id uuid);
    create table coaching_player_video_notes(id uuid,group_id uuid,video_id uuid,author_user_id uuid);
    create table coaching_player_message_history(id uuid,group_id uuid,player_id uuid,created_by uuid,sender_role text);
    create table coaching_player_message_reads(message_id uuid,user_id uuid,viewer_role text);
    create table training_sessions(id uuid,group_id uuid);
    create table exercises(id uuid,measurement_type text);
    create table training_session_exercises(session_id uuid,occurrence_id uuid,exercise_id uuid);
    create table training_exercise_occurrences(session_id uuid,id uuid,exercise_id uuid,active boolean,collects_stats boolean);
    create table training_attendance(session_id uuid,player_id uuid,present boolean);
    create table training_player_collections(session_id uuid,occurrence_id uuid,measurement_type text,
      opened_by uuid,state text default 'open', unique(session_id,occurrence_id));
    create table training_player_collection_players(session_id uuid,occurrence_id uuid,player_id uuid,user_id uuid,
      unique(session_id,occurrence_id,player_id));
    insert into auth.users values ('${coach}'),('${player}'),('${absent}'),('${outsider}');
    insert into coaching_group_coaches values ('${group}','${coach}'),('${otherGroup}','${outsider}');
    insert into coaching_group_players values ('${group}','${athlete}',true),
      ('${group}','${bench}',true),('${otherGroup}','${unrelated}',true),('${group}','${unrelated}',false);
    insert into coaching_player_accounts values ('${group}','${athlete}','${player}'),
      ('${group}','${bench}','${absent}'),('${otherGroup}','${unrelated}','${outsider}'),
      ('${group}','${unrelated}','${outsider}');
    insert into training_sessions values ('${session}','${group}');
    insert into exercises values ('${exercise}','count');
    insert into training_exercise_occurrences values ('${session}','${occurrence}','${exercise}',true,true);
    insert into training_session_exercises values ('${session}','${occurrence}','${exercise}');
    insert into training_attendance values ('${session}','${athlete}',true),('${session}','${bench}',false),
      ('${session}','${unrelated}',true);
  `);
  const actualTrainingMigration = migration('20261124231719_player_training_results.sql');
  await db.exec(actualTrainingMigration.slice(
    actualTrainingMigration.indexOf('create or replace function public.open_training_player_collection('),
    actualTrainingMigration.indexOf('create or replace function public.get_training_player_collection_details(')
  ));
  await db.exec(migration('20261125131535_web_push.sql'));
  await db.exec(migration('20261125153000_web_push_video_coaches.sql'));
  const key = 'B' + 'a'.repeat(86), auth = 'a'.repeat(22);
  const endpoint = n => 'https://fcm.googleapis.com/fcm/send/demo-' + n;
  await db.query('insert into private.web_push_configuration(vapid_public_key) values ($1)', [key]);
  await db.query(`insert into private.web_push_devices(id,user_id,proof,endpoint,p256dh,auth_key,disabled_at)
    values ($1,$2,$3,$4,$5,$6,now())`,[uuid(76),player,uuid(36),endpoint(6),key,auth]);
  await db.exec(migration('20261202112204_web_push_device_lifecycle.sql'));

  await db.exec(migration('20261212103000_web_push_recovery.sql'));

  await db.exec(migration('20261213130000_web_push_coach_upload.sql'));

  await db.exec(migration('20261216010000_web_push_device_recovery.sql'));

  async function as(user, role = 'authenticated') {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || '']);
    await db.exec('set role ' + role);
  }
  const register = (user, n, address = endpoint(n)) => db.query(
    'select public.register_web_push($1,$2,$3,$4,$5) as id', [user, uuid(30 + n), address, key, auth]);
  const prepare = async jobs =>
    (await db.query('select public.prepare_web_push($1) as jobs', [JSON.stringify(jobs)])).rows[0].jobs;
  const claimLeases = async () => {
    await as(null, 'service_role');
    return (await db.query('select public.claim_web_push() as jobs')).rows[0].jobs;
  };
  const claim = async () => prepare(await claimLeases());
  const finish = async (jobs, outcome, status=null) =>
    db.query('select public.finish_web_push($1)', [JSON.stringify(jobs.map(job => ({ ...job, outcome, provider_status:status })))]);
  const capture = async (uid, sql) => { await as(uid, 'postgres'); await db.exec(sql); };

  await as(player);
  await assert.rejects(register(player, 1), /indisponibles/);
  await capture(coach, `
    insert into coaching_player_videos values ('${uuid(87)}','${group}','${athlete}','new','${coach}',null);
    update private.web_push_configuration set enabled=true,pilot_only=false;
  `);
  assert.deepEqual(await claim(), []);
  await as(player);
  const first = (await register(player, 1)).rows[0].id;
  const second = (await register(player, 2)).rows[0].id;
  assert.equal((await register(player, 1)).rows[0].id, first);
  await assert.rejects(register(player, 3, 'https://fcm.googleapis.com.evil.test/path'), /invalide/);
  await assert.rejects(db.query('select * from private.web_push_devices'), /permission denied/);
  await assert.rejects(db.query('select public.claim_web_push()'), /permission denied/);
  await assert.rejects(db.query("select public.prepare_web_push('[]')"), /permission denied/);
  await assert.rejects(db.query("select public.finish_web_push('[]')"), /permission denied/);
  await assert.rejects(db.query('select * from private.web_push_pilots'), /permission denied/);
  await as(outsider);
  await register(outsider, 3);
  await assert.rejects(register(player, 1), /Connexion requise/);
  await assert.rejects(register(outsider, 1), /déjà enregistré/);
  await assert.rejects(db.query('select public.test_web_push($1)', [uuid(31)]), /inactif/);
  await as(absent);
  const peerDevice = (await register(absent, 4)).rows[0].id;
  await as(coach);
  const coachDevice = (await register(coach, 5)).rows[0].id;
  await assert.rejects(db.query('select public.open_training_player_collection($1,$2)', [session, uuid(90)]), /introuvable/);
  await as(outsider);
  await assert.rejects(db.query('select public.open_training_player_collection($1,$2)', [session, occurrence]), /entraineur/);
  await as(coach);
  await db.query('select public.open_training_player_collection($1,$2)', [session, occurrence]);
  await db.query('select public.open_training_player_collection($1,$2)', [session, occurrence]);
  let jobs = await claim();
  assert.deepEqual(jobs.map(job => job.device).sort(), [first, second].sort());
  assert.ok(jobs.every(job => job.kind === 'collection' && job.send && job.group === group));
  assert.deepEqual(await claim(), []);
  await finish(jobs, 'sent');

  await t.test('coach uploads reach the player and other group coaches once per device', async () => {
    await capture(coach, `
      begin;
      insert into coaching_group_coaches values ('${group}','${absent}'),('${group}','${player}');
      insert into coaching_player_videos values
        ('${uuid(200)}','${group}','${athlete}','new','${coach}',null),
        ('${uuid(201)}','${group}','${athlete}','new',null,null),
        ('${uuid(202)}','${group}','${unrelated}','new','${coach}',null);
    `);
    const batch = await claim();
    assert.ok(batch.every(j => j.send && j.kind === 'video' && j.group === group && j.player === athlete));
    assert.deepEqual(batch.filter(j => j.staff).map(j => j.device), [peerDevice]);
    assert.deepEqual(batch.filter(j => !j.staff).map(j => j.device).sort(), [first, second].sort());
    await finish(batch, 'sent');

    await capture(coach, `
      delete from coaching_player_accounts where player_id='${athlete}';
      insert into coaching_player_videos values ('${uuid(203)}','${group}','${athlete}','new','${coach}',null);
    `);
    const leases = await claimLeases();
    assert.deepEqual(leases.map(j => j.device).sort(), [first, second, peerDevice].sort());
    await capture(coach, `
      delete from coaching_group_coaches where user_id='${absent}';
      insert into web_push_preferences(user_id,videos) values ('${player}',false);
    `);
    await as(null, 'service_role');
    const blocked = await prepare(leases);
    assert.equal(blocked.length, 3);
    assert.ok(blocked.every(j => !j.send));
    await db.exec('rollback');
  });

  await capture(coach, `
    insert into coaching_player_videos values ('${uuid(60)}','${group}','${athlete}','new','${coach}',null);
    insert into coaching_player_video_notes values ('${uuid(61)}','${group}','${uuid(60)}','${coach}');
  `);
  await capture(player, `
    insert into coaching_player_videos values ('${uuid(66)}','${group}','${athlete}','new','${player}',null);
    insert into coaching_player_videos values ('${uuid(68)}','${otherGroup}','${unrelated}','new','${player}',null);
    insert into coaching_player_videos values ('${uuid(69)}','${group}','${unrelated}','new','${outsider}',null);
  `);
  jobs = await claim();
  assert.equal(jobs.length, 3);
  assert.ok(jobs.every(job => job.kind === 'video' && job.send && job.group === group && job.player === athlete));
  assert.deepEqual(jobs.filter(job => job.staff).map(job => job.device), [coachDevice]);
  assert.deepEqual(jobs.filter(job => !job.staff).map(job => job.device).sort(), [first, second].sort());
  await finish(jobs, 'sent');
  await capture(coach, `
    update coaching_player_videos set status='reviewed',reviewed_by='${coach}' where id='${uuid(60)}';
    update coaching_player_videos set status='reviewed' where id='${uuid(60)}';
    insert into coaching_player_video_notes values ('${uuid(62)}','${group}','${uuid(60)}','${coach}');
    insert into coaching_player_message_history values ('${uuid(63)}','${group}','${athlete}','${coach}','coach');
  `);
  await as(player);
  await db.query('insert into public.web_push_preferences(user_id,messages) values ($1,false)', [player]);
  await assert.rejects(db.query('insert into public.web_push_preferences(user_id) values ($1)', [outsider]), /row-level security/);
  jobs = await claim();
  assert.deepEqual(jobs.map(job => job.kind).sort(), ['analysis','analysis','annotation','annotation']);
  await finish(jobs, 'sent');

  await capture(player, `insert into coaching_player_message_history values
    ('${uuid(64)}','${group}','${athlete}','${player}','player'),
    ('${uuid(65)}','${otherGroup}','${unrelated}','${player}','player');`);
  jobs = await claim();
  assert.equal(jobs.length, 1);
  assert.ok(jobs[0].staff && jobs[0].kind === 'message');
  await finish(jobs, 'sent');

  await capture(player, `
    insert into coaching_player_message_history values ('${uuid(67)}','${group}','${athlete}','${player}','player');
    insert into coaching_player_message_reads values ('${uuid(67)}','${coach}','coach');
  `);
  assert.deepEqual(await claim(), []);

  await as(player);
  await db.query('select public.test_web_push($1)', [uuid(31)]);
  await assert.rejects(db.query('select public.test_web_push($1)', [uuid(31)]), /trop récent/);
  jobs = await claim();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].device, first);
  await finish(jobs, 'retry',429);
  assert.deepEqual(await claim(), []);
  await as(null, 'postgres');
  await db.exec('update private.web_push_deliveries set next_at=now() where not done');
  const retried = await claim();
  assert.equal(retried.length, 1);
  assert.notEqual(retried[0].lease, jobs[0].lease);
  await finish(jobs, 'expired',410);
  await as(player);
  assert.equal((await db.query('select public.web_push_device_active($1) as active', [uuid(31)])).rows[0].active, true);
  await as(null, 'service_role');
  await finish(retried, 'expired',410);
  await as(player);
  assert.equal((await db.query('select public.web_push_device_active($1) as active', [uuid(31)])).rows[0].active, false);
  const status=async(proof=subProof)=> (await db.query('select public.web_push_device_state($1,$2) as result',[proof,endpoint(1)])).rows[0].result;
  const subProof=uuid(31);
  assert.equal((await status()).state,'expired');
  await assert.rejects(register(player,1),/désactivé/);
  // The seven-day cleanup preserves the reason and the endpoint match, not its keys.
  await as(null,'postgres');
  await db.query("update private.web_push_devices set disabled_at=now()-interval '8 days' where id=$1",[first]);
  await db.exec("delete from private.web_push_devices where disabled_at<now()-interval '7 days'");
  await as(player);
  assert.equal((await status()).state,'expired');
  assert.equal((await status()).matches,true);
  await assert.rejects(register(player,1),/désactivé/);
  assert.notEqual((await register(player,1,endpoint(22))).rows[0].id,first);
  await as(null,'postgres');
  assert.ok((await db.query("select kind from private.web_push_lifecycle where kind in ('provider_expired','provider_http')")).rows.length>=2);
  await as(player);
  await assert.rejects(db.query('select * from private.web_push_lifecycle'),/permission denied/);
  await db.query('select public.disable_web_push($1)', [subProof]);
  assert.equal((await status()).state,'revoked');
  await assert.rejects(register(player,1,endpoint(13)),/désactivé/);

  await db.query('select public.disable_web_push($1)',[uuid(32)]);
  assert.equal((await db.query('select public.web_push_device_active($1) as active',[uuid(32)])).rows[0].active,false);
  assert.equal((await status(uuid(36))).state,'unknown_disabled');
  await assert.rejects(register(player,6,endpoint(29)),/désactivé/);
  await as(null,'postgres');
  await db.query('delete from private.web_push_devices where id=$1',[uuid(76)]);
  await as(player);
  assert.equal((await status(uuid(36))).state,'unknown_disabled');
  await assert.rejects(register(player,6),/désactivé/);
  await db.query('select public.disable_web_push($1)',[uuid(36)]);
  assert.equal((await status(uuid(36))).state,'revoked');
  await assert.rejects(db.query('select * from private.web_push_retired_subscriptions'),/permission denied/);


  await db.query('select public.disable_web_push($1)',[uuid(38)]);
  assert.equal((await status(uuid(38))).state,'revoked');
  await assert.rejects(register(player,8),/désactivé/);

  const removedActive=(await register(player,7)).rows[0].id;
  await as(null,'postgres');
  await db.query('delete from private.web_push_devices where id=$1',[removedActive]);
  await as(player);
  assert.equal((await status(uuid(37))).state,'missing');
  assert.notEqual((await register(player,7)).rows[0].id,removedActive);
  await db.query('select public.disable_web_push($1)',[uuid(37)]);

  // Lease an old subscription, then replace it before the provider's 410 arrives.
  await as(coach);
  await db.query('select public.test_web_push($1)',[uuid(35)]);
  const oldSubscription = await claim();
  assert.equal(oldSubscription[0].device,coachDevice);
  await as(coach);
  assert.equal((await register(coach,5,endpoint(15))).rows[0].id,coachDevice);
  await as(null,'service_role');
  await finish(oldSubscription,'expired',410);
  await as(coach);
  assert.equal((await status(uuid(35))).state,'active');
  await as(null,'postgres');
  await db.query('update private.web_push_devices set tested_at=null where id=$1',[coachDevice]);
  await as(coach);
  await db.query('select public.test_web_push($1)',[uuid(35)]);
  const temporary = await claim();
  await finish(temporary,'retry',403);
  await as(coach);
  assert.equal((await status(uuid(35))).state,'active');

  const summary = async n => (await db.query('select public.claim_web_push_recovery($1) as value',
    [uuid(30+n)])).rows[0].value;
  const empty = {videos:0,annotations:0,messages:0,training:0};
  const upload = (...ids) => capture(player,ids.map(n =>
    `insert into coaching_player_videos values ('${uuid(n)}','${group}','${athlete}','new','${player}',null);`
  ).join('\n'));
  await t.test('recover three expired and five missed videos once, only on the repaired account', async () => {
    await capture(coach, 'update private.web_push_deliveries set done=true where not done');
    await upload(101,102,103);
    const failed = await claim();
    assert.equal(failed.length,3);
    await finish(failed,'expired',410);
    await upload(104,105,106,107,108);
    assert.deepEqual(await claim(),[]);
    await as(null,'postgres');
    assert.deepEqual((await db.query(`select last_outcome,attempts,last_provider_status,count(*)::int as n
      from private.web_push_deliveries q join private.web_push_events e on e.id=q.event_id
      where e.source_id between $1 and $2 group by 1,2,3 order by 1`,[uuid(101),uuid(108)])).rows,[
      {last_outcome:'expired',attempts:1,last_provider_status:410,n:3},
      {last_outcome:'missed',attempts:0,last_provider_status:null,n:5}
    ]);
    await as(null,'anon');
    await assert.rejects(summary(5),/permission denied/);
    await as(coach);
    assert.deepEqual(await summary(5),empty);
    assert.equal((await status(uuid(35))).recovery_pending,true);
    await register(coach,5,endpoint(115));
    await as(outsider);
    assert.deepEqual(await summary(5),empty);
    await as(coach);
    assert.deepEqual(await summary(5),{...empty,videos:8});
    assert.equal((await status(uuid(35))).recovery_pending,false);
    assert.deepEqual(await summary(5),empty);
  });

  await t.test('recover unread events independently despite accepted, pending and recovered deliveries on another device', async () => {
    await as(coach);
    const alternate=(await register(coach,10)).rows[0].id;
    await upload(110,111,112);
    const batch=await claim();
    assert.equal(batch.length,6);
    await finish(batch.filter(j=>j.device===coachDevice),'expired',404);
    const others=batch.filter(j=>j.device===alternate);
    await finish([others[0]],'sent');
    await finish([others[1]],'expired',410);
    await as(coach);
    await register(coach,5,endpoint(116));
    // One sibling delivery was accepted, one expired and one remains in flight.
    assert.deepEqual(await summary(5),{...empty,videos:3});
    assert.equal((await status(uuid(35))).recovery_pending,false);
    assert.deepEqual(await summary(5),empty);
    await as(null,'service_role');
    await finish([others[2]],'expired',410);
    await as(coach);
    await register(coach,10,endpoint(117));
    assert.equal((await status(uuid(40))).recovery_pending,true);
    assert.deepEqual(await summary(10),{...empty,videos:2});
    assert.deepEqual(await summary(10),empty);
    assert.deepEqual(await summary(5),empty);
    await db.query('select public.disable_web_push($1)',[uuid(40)]);
  });

  await t.test('recheck reads, age, category, membership and revocation before recovery', async () => {
    await upload(120,121,122);
    await finish(await claim(),'expired',410);
    await capture(player,`
      insert into coaching_player_video_reads values ('${uuid(120)}','${coach}',now());
      update private.web_push_events set created_at=now()-interval '49 hours' where source_id='${uuid(121)}';
      insert into coaching_player_message_history values
        ('${uuid(123)}','${group}','${athlete}','${player}','player'),
        ('${uuid(124)}','${group}','${athlete}','${player}','player');`);
    assert.deepEqual(await claim(),[]);
    await capture(coach,`insert into coaching_player_message_reads values ('${uuid(123)}','${coach}','coach');`);
    await as(coach);
    await register(coach,5,endpoint(118));
    assert.deepEqual(await summary(5),{...empty,videos:1,messages:1});

    await upload(125);
    await finish(await claim(),'expired',410);
    await as(coach);
    await register(coach,5,endpoint(119));
    await db.query('insert into public.web_push_preferences(user_id,videos) values ($1,false)',[coach]);
    assert.deepEqual(await summary(5),empty);
    await db.query('update public.web_push_preferences set videos=true where user_id=$1',[coach]);
    assert.deepEqual(await summary(5),empty);

    await upload(126);
    await finish(await claim(),'expired',410);
    await capture(coach,`delete from coaching_group_coaches where user_id='${coach}'`);
    await as(coach);
    await register(coach,5,endpoint(120));
    assert.deepEqual(await summary(5),empty);
    await capture(coach,`insert into coaching_group_coaches values ('${group}','${coach}');`);
    await upload(127);
    await finish(await claim(),'expired',410);
    await as(coach);
    await db.query('select public.disable_web_push($1)',[uuid(35)]);
    assert.deepEqual(await summary(5),empty);
    await register(coach,11);
    assert.deepEqual(await summary(11),empty);
  });

  await t.test('recover only unread notes and open collections still requiring input', async () => {
    await as(player);
    await register(player,12);
    await capture(coach,`insert into coaching_player_video_notes values
      ('${uuid(130)}','${group}','${uuid(60)}','${coach}');`);
    const notes=await claim();
    assert.deepEqual(notes.map(j=>j.kind),['annotation']);
    await finish(notes,'expired',404);
    await capture(player,`
      update private.web_push_events set created_at=now()-interval '2 minutes' where source_id='${uuid(130)}';
      insert into coaching_player_video_reads values ('${uuid(60)}','${player}',now()-interval '1 minute');`);
    await capture(coach,`insert into coaching_player_video_notes values
      ('${uuid(131)}','${group}','${uuid(60)}','${coach}');`);
    for(const n of [132,133,134]){
      await capture(coach,`
        insert into training_exercise_occurrences values ('${session}','${uuid(n)}','${exercise}',true,true);
        insert into training_session_exercises values ('${session}','${uuid(n)}','${exercise}');`);
      await as(coach);
      await db.query('select public.open_training_player_collection($1,$2)', [session,uuid(n)]);
    }
    assert.deepEqual(await claim(),[]);
    await capture(coach,`
      update training_player_collections set state='closed' where occurrence_id='${uuid(132)}';
      insert into training_player_declarations values ('${session}','${uuid(133)}','${athlete}');`);
    await as(player);
    await register(player,12,endpoint(135));
    assert.deepEqual(await summary(12),{...empty,annotations:1,training:1});
    await db.query('select public.disable_web_push($1)',[uuid(42)]);
  });

  await capture(coach, `
    update private.web_push_deliveries set done=true where not done;
    update private.web_push_configuration set pilot_only=true;
    insert into private.web_push_pilots(user_id) values ('${player}');
  `);
  await as(outsider);
  assert.equal((await db.query('select public.web_push_public_key() as key')).rows[0].key, null);
  await assert.rejects(register(outsider, 8), /indisponibles/);
  await assert.rejects(db.query('select public.test_web_push($1)', [uuid(33)]), /indisponibles/);
  await as(player);
  const pilotDevice = (await register(player, 9)).rows[0].id;

  await capture(coach, `
    insert into coaching_player_videos values ('${uuid(80)}','${group}','${athlete}','new','${coach}',null);
  `);
  const allowed = await claimLeases();
  assert.deepEqual(allowed.map(job => job.device), [pilotDevice]);
  assert.equal((await prepare(allowed))[0].send, true);
  await capture(coach, `
    update coaching_group_players set active=false where group_id='${group}' and player_id='${athlete}';
  `);
  await as(null, 'service_role');
  assert.equal((await prepare(allowed))[0].send, false);
  await finish(allowed, 'skip');
  await capture(coach, `
    update coaching_group_players set active=true where group_id='${group}' and player_id='${athlete}';
    insert into coaching_player_videos values ('${uuid(81)}','${group}','${athlete}','new','${coach}',null);
  `);
  const halted = await claimLeases();
  assert.equal(halted.length, 1);
  await capture(coach, 'update private.web_push_configuration set enabled=false');
  assert.equal((await db.query('select private.web_push_work_due() as due')).rows[0].due, false);
  await as(null, 'service_role');
  assert.equal((await prepare(halted))[0].send, false);
  await capture(coach, 'update private.web_push_configuration set enabled=true');
  await db.exec("update private.web_push_deliveries set next_at=now() where not done");
  assert.equal((await db.query('select private.web_push_work_due() as due')).rows[0].due, false);
  assert.deepEqual(await claim(), []);

  await capture(coach, `
    alter table private.web_push_events add constraint test_failure check (false) not valid;
    insert into coaching_player_message_history values ('${uuid(82)}','${group}','${athlete}','${coach}','coach');
  `);
  assert.equal((await db.query('select count(*)::int as count from coaching_player_message_history where id=$1',
    [uuid(82)])).rows[0].count, 1);
});

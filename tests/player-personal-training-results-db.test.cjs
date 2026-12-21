const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');

const root=path.resolve(__dirname,'..');
const mainTrainingStatsMigration=fs.readFileSync(path.join(root,'supabase/migrations/20261220155612_player_training_stats.sql'),'utf8');
const personalMigration=fs.readFileSync(path.join(root,'supabase/migrations/20261221120000_player_personal_training_results.sql'),'utf8');

const COACH_A='11111111-1111-4111-8111-111111111111';
const COACH_B='17171717-1717-4717-8717-171717171717';
const ALICE_USER='22222222-2222-4222-8222-222222222222';
const BOB_USER='33333333-3333-4333-8333-333333333333';
const CHARLIE_USER='44444444-4444-4444-8444-444444444444';
const OUTSIDER='55555555-5555-4555-8555-555555555555';
const GROUP_A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GROUP_B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ALICE='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BOB='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const CHARLIE='ffffffff-ffff-4fff-8fff-ffffffffffff';
const SESSION='12121212-1212-4212-8212-121212121212';
const EX_COUNTS='13131313-1313-4313-8313-131313131313';
const EX_TIME='14141414-1414-4414-8414-141414141414';
const EX_RATING='15151515-1515-4515-8515-151515151515';

const fixture=`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;

create schema private;
-- Ancien schema minimal (sans hidden_from_stats) pour verifier la compatibilite.
create table private.training_stats_player_aliases (
  group_id uuid not null,
  player_id uuid not null,
  alias_number integer not null,
  created_at timestamptz not null default now(),
  primary key (group_id, player_id),
  unique (group_id, alias_number)
);
create table public.coaching_groups(id uuid primary key,name text);
create table public.players(id uuid primary key,display_name text);
create table public.coaching_group_coaches(group_id uuid,user_id uuid,primary key(group_id,user_id));
create table public.coaching_group_players(
  group_id uuid,player_id uuid,active boolean not null default true,
  stats_access text not null default 'personal',primary key(group_id,player_id));
create table public.coaching_player_accounts(group_id uuid,player_id uuid,user_id uuid,primary key(group_id,player_id));
create table public.exercises(id uuid primary key,name text,measurement_type text);
create table public.training_sessions(id uuid primary key,group_id uuid,trained_on date);
create table public.training_attendance(session_id uuid,player_id uuid,present boolean,primary key(session_id,player_id));
create table public.training_results(
  id uuid primary key default gen_random_uuid(),session_id uuid,exercise_id uuid,player_id uuid,
  successes integer,attempts integer,numeric_value numeric,note text);

grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
alter table public.training_sessions enable row level security;
alter table public.training_attendance enable row level security;
alter table public.training_results enable row level security;
alter table public.coaching_group_players enable row level security;
alter table public.players enable row level security;
create policy training_sessions_read on public.training_sessions for select to authenticated using (true);
create policy training_attendance_read on public.training_attendance for select to authenticated using (true);
create policy training_results_read on public.training_results for select to authenticated using (true);
create policy group_players_read on public.coaching_group_players for select to authenticated using (true);
create policy players_read on public.players for select to authenticated using (true);

insert into public.coaching_groups values ('${GROUP_A}','Groupe A'),('${GROUP_B}','Groupe B');
insert into public.players values
  ('${ALICE}','Alice'),
  ('${BOB}','Bob'),
  ('${CHARLIE}','Charlie');
insert into public.coaching_group_coaches values
  ('${GROUP_A}','${COACH_A}'),
  ('${GROUP_B}','${COACH_B}');
insert into public.coaching_group_players values
   ('${GROUP_A}','${ALICE}',true,'group'),
   ('${GROUP_A}','${BOB}',true,'group'),
   ('${GROUP_B}','${ALICE}',true,'group'),
   ('${GROUP_B}','${CHARLIE}',true,'group');
insert into public.coaching_player_accounts values
   ('${GROUP_A}','${ALICE}','${ALICE_USER}'),
   ('${GROUP_A}','${BOB}','${BOB_USER}'),
   ('${GROUP_B}','${ALICE}','${ALICE_USER}'),
   ('${GROUP_B}','${CHARLIE}','${CHARLIE_USER}');
insert into public.exercises values
  ('${EX_COUNTS}','Passes','success_attempts'),
  ('${EX_TIME}','Vitesse','time_seconds'),
  ('${EX_RATING}','Note technique','rating_5');
insert into public.training_sessions values
  ('${SESSION}','${GROUP_A}','2026-11-20');
insert into public.training_attendance values ('${SESSION}','${ALICE}',true);
insert into public.training_results values
  ('99999999-9999-4999-8999-999999999991','${SESSION}','${EX_COUNTS}','${ALICE}',8,10,null,null);
`;

async function makeDB(t,{personal=true}={}){
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(fixture);
  if(personal)await db.exec(personalMigration);
  return db;
}
async function makeCompatibilityDB(t){
  const db=await makeDB(t,{personal:false});
  await db.exec(`
    alter table public.training_sessions add column attendance_planned boolean not null default false;
    alter table public.training_sessions add column attendance_started_at timestamptz;
    alter table public.training_results add column direct_faults integer;
    alter table public.training_results add column variant text;
    alter table public.training_results add column created_at timestamptz not null default now();
    alter table private.training_stats_player_aliases add column hidden_from_stats boolean not null default false;
  `);
  return db;
}
async function asUser(db,userId){
  await db.exec(`set role authenticated; set request.jwt.claim.sub='${userId}'`);
}
async function asAdmin(db){
  await db.exec('reset role');
}
async function rpc(db,name,args){
  const keys=Object.keys(args);
  const placeholders=keys.map((key,index)=>`${key} => $${index+1}`).join(',');
  const result=await db.query(`select public.${name}(${placeholders}) as value`,Object.values(args));
  return result.rows[0].value;
}
const requestId=n=>`aaaaaaaa-0000-4000-8000-${String(n).padStart(12,'0')}`;

test('get_player_training_stats conserve le contrat historique de main',async t=>{
  const db=await makeCompatibilityDB(t);
  await db.exec(mainTrainingStatsMigration);
  await asUser(db,ALICE_USER);
  const before=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  await asAdmin(db);
  await db.exec(personalMigration);
  const after=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  const historicalResults=rows=>rows.map(row=>({
    trained_on:row.trained_on,exercise_id:row.exercise_id,exercise_name:row.exercise_name,
    measurement_type:row.measurement_type,successes:row.successes,attempts:row.attempts,
    direct_faults:row.direct_faults,numeric_value:row.numeric_value
  }));
  assert.deepEqual({
    player_name:after.player_name,group_name:after.group_name,
    attendance:after.attendance,results:historicalResults(after.results)
  },{
    player_name:before.player_name,group_name:before.group_name,
    attendance:before.attendance,results:historicalResults(before.results)
  });
  assert.equal(after.personal_results.length,0);
});

test('CRUD personnel, series multiples, variantes, idempotence et resultats officiels intacts',async t=>{
  const db=await makeDB(t);
  await asUser(db,ALICE_USER);
  const officialBefore=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  const create=(overrides={})=>rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:'  Série A  ',p_successes:53,p_attempts:60,p_direct_faults:2,p_numeric_value:null,
    p_note:'  Bonne séance  ',p_client_request_id:requestId(1),p_expected_version:null,...overrides
  });
  const first=await create();
  assert.equal(first.status,'saved');
  assert.equal(first.result.variant,'Série A');
  assert.equal(first.result.note,'Bonne séance');
  assert.equal(first.result.version,1);
  assert.equal(first.result.source,'personal');
  assert.equal(first.result.declared_by_player,true);

  const replay=await create();
  assert.equal(replay.status,'saved');
  assert.equal(replay.result.id,first.result.id);

  const second=await create({p_successes:2,p_attempts:3,p_direct_faults:0,p_note:null,p_client_request_id:requestId(2)});
  const otherVariant=await create({p_variant:'Série B',p_successes:1,p_attempts:2,p_direct_faults:null,p_client_request_id:requestId(3)});
  assert.notEqual(second.result.id,first.result.id);
  assert.notEqual(otherVariant.result.id,second.result.id);

  const stats=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  assert.equal(stats.player_name,'Alice');
  assert.equal(stats.results.length,1);
  assert.equal(stats.results[0].source,'group');
  assert.deepEqual(stats.results,officialBefore.results);
  assert.deepEqual(stats.attendance,officialBefore.attendance);
  assert.equal(stats.personal_results.length,3);
  assert.equal(stats.personal_results.filter(row=>row.variant==='Série A').length,2);
  assert.equal(stats.personal_results.filter(row=>row.variant==='Série B').length,1);
  assert.equal(stats.exercises.length,3);
  assert.equal(stats.attendance.length,1);

  const updated=await rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:first.result.id,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-22',
    p_variant:'Série C',p_successes:9,p_attempts:10,p_direct_faults:0,p_numeric_value:null,
    p_note:'Mise à jour',p_client_request_id:requestId(4),p_expected_version:1
  });
  assert.equal(updated.status,'saved');
  assert.equal(updated.result.version,2);
  assert.equal(updated.result.trained_on,'2026-11-22');
  assert.equal(updated.result.variant,'Série C');
  const replayAfterEdit=await create({p_client_request_id:requestId(1),p_successes:999,p_attempts:1000,p_direct_faults:0});
  assert.equal(replayAfterEdit.status,'saved');
  assert.equal(replayAfterEdit.result.id,first.result.id);
  assert.equal(replayAfterEdit.result.successes,9);
  const sameRequestOtherGroup=await rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_B,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-22',
    p_variant:null,p_successes:1,p_attempts:2,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(1),p_expected_version:null
  });
  assert.notEqual(sameRequestOtherGroup.result.id,first.result.id);

  const conflict=await rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:first.result.id,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-22',
    p_variant:'Série C',p_successes:1,p_attempts:10,p_direct_faults:0,p_numeric_value:null,
    p_note:'Ancienne version',p_client_request_id:requestId(5),p_expected_version:1
  });
  assert.equal(conflict.status,'conflict');
  assert.equal(conflict.version,2);

  const deleteConflict=await rpc(db,'delete_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:second.result.id,p_expected_version:99
  });
  assert.equal(deleteConflict.status,'conflict');
  const deleted=await rpc(db,'delete_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:second.result.id,p_expected_version:1
  });
  assert.equal(deleted.status,'deleted');
  const afterDelete=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  assert.equal(afterDelete.personal_results.length,2);

  await asAdmin(db);
  const official=await db.query('select successes,attempts,numeric_value from public.training_results order by id');
  assert.deepEqual(official.rows,[{successes:8,attempts:10,numeric_value:null}]);
  const remaining=await db.query('select count(*)::int as count from public.training_personal_results');
  assert.equal(remaining.rows[0].count,3);
});

test('validation serveur des compteurs, mesures numeriques et limites',async t=>{
  const db=await makeDB(t);
  await asUser(db,ALICE_USER);
  const save=(overrides={})=>rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:1,p_attempts:2,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(10),p_expected_version:null,...overrides
  });
  await assert.rejects(save({p_successes:-1}),{code:'22023'});
  await assert.rejects(save({p_successes:5,p_attempts:5,p_direct_faults:1}),{code:'22023'});
  await assert.rejects(save({p_successes:null,p_attempts:null,p_direct_faults:null}),{code:'22023'});
  await assert.rejects(save({p_numeric_value:3}),{code:'22023'});
  await assert.rejects(save({p_exercise_id:EX_TIME,p_successes:1,p_attempts:2}),{code:'22023'});
  await assert.rejects(save({p_exercise_id:EX_TIME,p_successes:null,p_attempts:null,p_direct_faults:null,p_numeric_value:null}),{code:'22023'});
  await assert.rejects(save({p_exercise_id:EX_RATING,p_successes:null,p_attempts:null,p_direct_faults:null,p_numeric_value:6}),{code:'22023'});
  await assert.rejects(save({p_variant:'x'.repeat(121)}),{code:'22023'});
  await assert.rejects(save({p_note:'x'.repeat(2001)}),{code:'22023'});

  const time=await save({
    p_exercise_id:EX_TIME,p_successes:null,p_attempts:null,p_direct_faults:null,
    p_numeric_value:12.5,p_client_request_id:requestId(11)
  });
  assert.equal(time.status,'saved');
  assert.equal(Number(time.result.numeric_value),12.5);
  const rating=await save({
    p_exercise_id:EX_RATING,p_successes:null,p_attempts:null,p_direct_faults:null,
    p_numeric_value:4.5,p_client_request_id:requestId(12)
  });
  assert.equal(rating.status,'saved');

  const staleUpdate=await save({
    p_result_id:time.result.id,p_exercise_id:EX_TIME,p_successes:null,p_attempts:null,
    p_direct_faults:null,p_numeric_value:13,p_client_request_id:requestId(13),
    p_expected_version:null
  });
  assert.equal(staleUpdate.status,'conflict');
  const staleDelete=await rpc(db,'delete_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:time.result.id,p_expected_version:null
  });
  assert.equal(staleDelete.status,'conflict');

  await asAdmin(db);
  await db.query('alter table public.exercises add column active boolean not null default true');
  await db.query('update public.exercises set active=false where id=$1',[EX_RATING]);
  await asUser(db,ALICE_USER);
  await assert.rejects(save({
    p_exercise_id:EX_RATING,p_successes:null,p_attempts:null,p_direct_faults:null,
    p_numeric_value:4,p_client_request_id:requestId(14)
  }),{code:'P0002'});
  const filteredExercises=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  assert.ok(!filteredExercises.exercises.some(exercise=>exercise.id===EX_RATING));
});

test('acces proprietaire, coach autorise, joueur tiers, autre groupe et RLS directe',async t=>{
  const db=await makeDB(t);
  await asUser(db,ALICE_USER);
  const created=await rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:9,p_attempts:10,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(20),p_expected_version:null
  });
  const resultId=created.result.id;

  await asUser(db,BOB_USER);
  const bobStats=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  assert.equal(bobStats.personal_results.length,0);
  assert.equal(bobStats.results.length,0);
  await assert.rejects(rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:ALICE}),{code:'42501'});
  await assert.rejects(rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:resultId,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:1,p_attempts:2,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(21),p_expected_version:1
  }),{code:'42501'});
  await assert.rejects(rpc(db,'delete_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:resultId,p_expected_version:1
  }),{code:'42501'});
  const bobDirect=await db.query('select * from public.training_personal_results');
  assert.equal(bobDirect.rows.length,0);
  await assert.rejects(db.query(
    `insert into public.training_personal_results(group_id,player_id,exercise_id,client_request_id)
     values ($1,$2,$3,$4)`,[GROUP_A,ALICE,EX_COUNTS,requestId(22)]
  ));

  await asUser(db,COACH_A);
  const coachStats=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:ALICE});
  assert.equal(coachStats.viewer_role,'coach');
  assert.equal(coachStats.personal_results.length,1);
  assert.equal(coachStats.personal_results[0].declared_by_player,true);
  assert.equal(coachStats.results.length,1);
  await assert.rejects(rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:1,p_attempts:2,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(23),p_expected_version:null
  }),{code:'42501'});

  await asUser(db,COACH_B);
  await assert.rejects(rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:ALICE}),{code:'42501'});
  await asUser(db,CHARLIE_USER);
  await assert.rejects(rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:1,p_attempts:2,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(24),p_expected_version:null
  }),{code:'42501'});
  const charlieDirect=await db.query('select * from public.training_personal_results');
  assert.equal(charlieDirect.rows.length,0);

  await asUser(db,OUTSIDER);
  await assert.rejects(rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null}),{code:'42501'});
  await assert.rejects(rpc(db,'delete_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:resultId,p_expected_version:1
  }),{code:'42501'});
});

test('changement d’appartenance preserve l’historique et les stats collectives restent separees',async t=>{
  const db=await makeDB(t);
  await asUser(db,BOB_USER);
  const created=await rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:4,p_attempts:5,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(30),p_expected_version:null
  });
  await asAdmin(db);
  await db.query('update public.coaching_group_players set active=false where group_id=$1 and player_id=$2',[GROUP_A,BOB]);
  const preserved=await db.query('select id from public.training_personal_results where id=$1',[created.result.id]);
  assert.equal(preserved.rows.length,1);
  const account=await db.query(
    'select user_id from public.coaching_player_accounts where group_id=$1 and player_id=$2',
    [GROUP_A,BOB]
  );
  assert.deepEqual(account.rows,[{user_id:BOB_USER}]);

  await asUser(db,BOB_USER);
  await assert.rejects(rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:1,p_attempts:2,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(31),p_expected_version:null
  }),{code:'42501'});
  const ownHistory=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  assert.equal(ownHistory.personal_results.length,1);
  assert.equal(ownHistory.results.length,0);
  assert.equal(ownHistory.attendance.length,0);
  await asUser(db,COACH_A);
  await assert.rejects(rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:BOB}),{code:'42501'});

  await asAdmin(db);
  await db.query('update public.coaching_group_players set active=true where group_id=$1 and player_id=$2',[GROUP_A,BOB]);
  await asUser(db,COACH_A);
  const stats=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:BOB});
  assert.equal(stats.personal_results.length,1);
  assert.equal(stats.personal_results[0].id,created.result.id);

  assert.doesNotMatch(personalMigration,/get_training_statistics_dataset/);
  assert.doesNotMatch(personalMigration,/insert\s+into\s+public\.training_results/i);
  assert.doesNotMatch(personalMigration,/update\s+public\.training_results/i);
  assert.doesNotMatch(personalMigration,/delete\s+from\s+public\.training_results/i);
  const statistics=fs.readFileSync(path.join(root,'js/shared/statistics.js'),'utf8');
  assert.doesNotMatch(statistics,/training_personal_results|personal_results/);
});

test('suppression de l’appartenance conserve l’accès joueur à son historique personnel',async t=>{
  const db=await makeDB(t);
  await asUser(db,BOB_USER);
  const created=await rpc(db,'save_my_training_personal_result',{
    p_group_id:GROUP_A,p_result_id:null,p_exercise_id:EX_COUNTS,p_trained_on:'2026-11-21',
    p_variant:null,p_successes:4,p_attempts:5,p_direct_faults:0,p_numeric_value:null,
    p_note:null,p_client_request_id:requestId(40),p_expected_version:null
  });
  await asAdmin(db);
  await db.query('delete from public.coaching_group_players where group_id=$1 and player_id=$2',[GROUP_A,BOB]);
  const account=await db.query(
    'select user_id from public.coaching_player_accounts where group_id=$1 and player_id=$2',
    [GROUP_A,BOB]
  );
  assert.deepEqual(account.rows,[{user_id:BOB_USER}]);
  await asUser(db,BOB_USER);
  const ownHistory=await rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:null});
  assert.equal(ownHistory.personal_results[0].id,created.result.id);
  assert.deepEqual(ownHistory.results,[]);
  assert.deepEqual(ownHistory.attendance,[]);
  await asUser(db,COACH_A);
  await assert.rejects(rpc(db,'get_player_training_stats',{p_group_id:GROUP_A,p_player_id:BOB}),{code:'42501'});
});

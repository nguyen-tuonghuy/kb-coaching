const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {setup, login, group, player, user, trainer, coach, other, peer, second, replacement} =
  require('./physical-fixture.cjs');

const migration = name => readFileSync(join(__dirname,'../supabase/migrations',name),'utf8');

test('V1.2 · référence 14 jours, historique des composantes et rôles de consultation', async t => {
  const db = await setup();
  t.after(() => db.close());
  const admin = async (sql,args=[]) => {
    await db.exec('reset role');
    await db.query(sql,args);
  };
  const rpc = async (name,...args) => {
    const placeholders = args.map((_,i) => '$'+(i+1)).join(',');
    return (await db.query('select public.physical_'+name+'('+placeholders+') as result', args)).rows[0].result;
  };
  const denied = promise => assert.rejects(promise,{code:'42501'});
  const invalid = promise => assert.rejects(promise,{code:'22023'});
  const day = '2024-04-22';
  const empty = {count:0,sleep:null,stress:null,fatigue:null,soreness:null,hooper:null};
  const expectBaseline = {count:3,sleep:3,stress:4,fatigue:5,soreness:4,hooper:16};
  const baseline = (id=player, date=day, g=group) => rpc('hooper_baseline',g,id,date);
  const access = async () => (await db.query('select * from public.physical_access() order by group_id, is_trainer')).rows;
  const week = (id=null,g=group) => rpc('week',g,id,day);
  const history = (g=group) => rpc('history',g,day,3);
  const setPlan = () => rpc('set_plan',group,day,null);
  const hooper = (date,values,id=player) => rpc('save_hooper',group,id,date,...values);

  await db.exec(migration('20261221060000_physical_history.sql'));
  // Historic data and existing plan from the published schema.
  await login(db,user);
  await hooper('2024-04-07',[7,7,7,7]); // one day too early
  await hooper('2024-04-08',[1,2,3,2]); // first day of window
  await hooper('2024-04-18',[3,4,5,4]);
  await hooper('2024-04-21',[5,6,7,6]); // Sunday, declared rest
  await rpc('set_rest',group,player,'2024-04-21',true);
  await hooper(day,[7,7,7,7]); // excluded from baseline
  await hooper('2024-04-23',[6,5,4,3]); // excluded in historical lookup
  const logged = await rpc('save_activity',group,player,null,day,'Course',20,2,null,'task-1','adapted');
  await rpc('set_rest',group,player,'2024-04-24',true); // no Hooper
  await login(db,peer);
  await hooper('2024-04-18',[7,7,7,7],other);
  await login(db,trainer);
  await setPlan();
  await login(db,coach);
  await denied(history());
  await db.exec('reset role');
  await db.exec(migration('20261221080000_physical_hooper_baseline.sql'));

  await db.exec('set role anon');
  await denied(db.query('select * from public.physical_access()'));
  await denied(baseline());
  await denied(history());
  await denied(setPlan());
  await login(db,user);
  assert.deepEqual((await access()).map(a=>[a.is_trainer,a.can_manage_plan]),[[false,false]]);
  assert.deepEqual(await baseline(),expectBaseline);
  assert.deepEqual(await baseline(player,'2024-04-07'),empty);
  await denied(history());
  await denied(week(other));
  await denied(baseline(other));
  await denied(baseline(null));
  await denied(baseline(player,day,second));
  await denied(setPlan());
  for(const date of [null,'3000-04-22','infinity','-infinity']) await invalid(baseline(player,date));
  await denied(db.query('select * from public.physical_hoopers'));

  await login(db,coach);
  assert.deepEqual((await access()).map(a=>[a.is_trainer,a.can_manage_plan]),[[true,false]]);
  assert.deepEqual(await baseline(),expectBaseline);
  assert.deepEqual(await baseline(other),{count:1,sleep:7,stress:7,fatigue:7,soreness:7,hooper:28});
  const data = await week();
  assert.equal(data.activities[0].id,logged);
  assert.equal(data.activities[0].status,'adapted');
  assert.equal(data.plan.start_day,day);
  const rows = await history();
  const entry = date => rows.find(r=>r.player_id===player && r.day===date);
  assert.deepEqual(entry('2024-04-21'),{player_id:player,day:'2024-04-21',minutes:0,charge:0,
    hooper:24,rest:true,sleep:5,stress:6,fatigue:7,soreness:6});
  assert.deepEqual(entry(day),{player_id:player,day,minutes:20,charge:40,
    hooper:28,rest:false,sleep:7,stress:7,fatigue:7,soreness:7});
  assert.deepEqual(entry('2024-04-24'),{player_id:player,day:'2024-04-24',minutes:0,charge:0,
    hooper:null,rest:true,sleep:null,stress:null,fatigue:null,soreness:null});
  await denied(setPlan());
  await denied(hooper(day,[1,1,1,1]));
  await denied(rpc('set_rest',group,player,day,true));
  await denied(rpc('delete_activity',group,player,logged));
  await denied(rpc('save_activity',group,player,null,day,'Autre',15,1,null,null,'free'));
  await denied(rpc('rests',group,player,day));
  await denied(week(player));
  await denied(baseline(player,day,second));
  await denied(history(second));
  await denied(week(null,second));

  await login(db,trainer);
  assert.deepEqual((await access()).map(a=>[a.is_trainer,a.can_manage_plan]),[[true,true]]);
  await setPlan();
  assert.deepEqual(await history(),rows);

  // The renewed read permission is still subject to the gate and staffing.
  await admin('update public.physical_groups set pilot=true where group_id=$1',[group]);
  await admin('insert into public.physical_pilot_accounts values ($1,$2),($1,$3)',[group,trainer,user]);
  await login(db,coach);
  assert.deepEqual(await access(),[]);
  await denied(history());
  await denied(baseline());
  await admin('insert into public.physical_pilot_accounts values ($1,$2)',[group,coach]);
  await login(db,coach);
  assert.deepEqual(await access(),[]);
  await denied(history());
  await denied(baseline());
  // An approved pilot player who is also a coach must retain the player-only context.
  await admin('insert into public.coaching_group_coaches values ($1,$2)',[group,user]);
  await login(db,user);
  assert.deepEqual((await access()).map(a=>[a.is_trainer,a.can_manage_plan]),[[false,false]]);
  assert.deepEqual(await baseline(),expectBaseline);
  await denied(history());
  await denied(setPlan());
  // An explicit preparator designation may enable the staff context for either account.
  await admin('insert into public.physical_trainers values ($1,$2),($1,$3)',[group,user,coach]);
  await login(db,user);
  assert.deepEqual((await access()).map(a=>[a.is_trainer,a.can_manage_plan]),[[false,false],[true,true]]);
  await setPlan();
  await admin('delete from public.physical_trainers where group_id=$1 and user_id=$2',[group,user]);
  await login(db,user);
  assert.deepEqual((await access()).map(a=>[a.is_trainer,a.can_manage_plan]),[[false,false]]);
  await denied(history());
  await admin('delete from public.coaching_group_coaches where group_id=$1 and user_id=$2',[group,user]);
  await login(db,coach);
  assert.deepEqual((await access()).map(a=>[a.is_trainer,a.can_manage_plan]),[[true,true]]);
  await denied(baseline(other));
  assert.deepEqual(await baseline(),expectBaseline);
  assert.ok((await history()).every(row=>row.player_id===player));
  await admin('update public.coaching_group_players set active=false where group_id=$1 and player_id=$2',[group,player]);
  await login(db,coach);
  await denied(baseline());
  assert.deepEqual(await history(),[]);
  await admin('update public.coaching_group_players set active=true where group_id=$1 and player_id=$2',[group,player]);
  await admin('delete from public.coaching_group_coaches where group_id=$1 and user_id=$2',[group,coach]);
  await login(db,coach);
  assert.deepEqual(await access(),[]);
  await denied(history());
  await denied(baseline());

  // A new linked account does not inherit the previous account's historic Hooper.
  await admin('update public.physical_groups set pilot=false where group_id=$1',[group]);
  await admin('update public.coaching_player_accounts set user_id=$1 where group_id=$2 and player_id=$3',
    [replacement,group,player]);
  await login(db,replacement);
  assert.deepEqual(await baseline(),empty);
  await login(db,trainer);
  assert.deepEqual(await baseline(),empty);
  assert.ok((await history()).every(row=>row.player_id!==player));
  await login(db,user);
  await denied(baseline());
  await admin('update public.physical_groups set enabled=false where group_id=$1',[group]);
  await login(db,trainer);
  await denied(baseline());
  await denied(history());
  await denied(setPlan());
});

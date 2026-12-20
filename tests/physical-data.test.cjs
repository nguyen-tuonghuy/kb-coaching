const test = require('node:test');
const assert = require('node:assert/strict');
const {setup, login, group, player, user, trainer, coach, other, peer, second, replacement} =
  require('./physical-fixture.cjs');

test('Préparation physique · acteurs et mutations sur PostgreSQL isolé', async t => {
  const db = await setup();
  t.after(() => db.close());
  async function rpc(name, ...args) {
    const placeholders = args.map((_, i) => '$' + (i + 1)).join(',');
    const res = await db.query('select public.physical_' + name + '(' + placeholders + ') as value', args);
    return res.rows[0]?.value;
  }
  const access = async () => (await db.query('select * from public.physical_access()')).rows;
  const monday = '2024-04-22';
  const week = (id, g = group, day = monday) => rpc('week', g, id, day);
  const hooper = (id, n = 2, day = monday) => rpc('save_hooper', group, id, day, n, 3, 4, 5);
  const save = (id, task, status, rpe = 7.5, day = monday, owner = player) =>
    rpc('save_activity', group, owner, id, day, 'Natation', 55, rpe, 1200, task, status);
  const denied = promise => assert.rejects(promise, {code:'42501'});
  const invalid = promise => assert.rejects(promise, {code:'23514'});

  await db.exec('set role anon');
  await denied(access());
  await login(db, user);
  for (const table of ['trainers', 'plans', 'activities', 'hoopers']) {
    await denied(db.query('select * from public.physical_' + table));
  }
  await denied(db.query('insert into public.physical_trainers values ($1,$2)', [group,user]));
  assert.deepEqual(await access(), [{
    group_id:group, group_name:'Équipe exemple', player_id:player, player_name:'Camille', is_trainer:false
  }]);
  assert.equal((await week(player)).players.length, 1);
  await denied(week(other));
  await denied(week(null));
  await denied(week(player,second));
  await denied(hooper(other));
  await denied(rpc('set_plan', group, monday, null));
  await assert.rejects(week(player,group,'2024-04-23'), {code:'22023'});
  await assert.rejects(hooper(player,1,'3000-04-01'), {code:'22023'});
  await invalid(hooper(player, 8));
  await hooper(player);
  await hooper(player, 7);
  const day = (await week(player)).hoopers;
  assert.deepEqual(day, [{player_id:player, day:monday, sleep:7, stress:3, fatigue:4, soreness:5}]);
  await invalid(save(null, null, 'free', 10.1));
  await invalid(save(null, 'rsa', 'free'));
  await invalid(save(null, null, 'done'));
  const id = await save(null, 'rsa', 'done');
  await assert.rejects(save(null, 'rsa', 'adapted', 4, '2024-04-28'), {code:'23505'});
  await save(id, 'rsa', 'substituted', 5.5);
  const free = await save(null, null, 'free');
  await save(null, null, 'free', 0);
  await save(null, 'rsa', 'done', 3, '2024-04-29');
  const logged = (await week(player)).activities;
  assert.equal(logged.length, 3);
  assert.deepEqual(logged.find(x => x.id === id), {id, player_id:player, day:monday,
    name:'Natation', minutes:55, rpe:5.5, distance:1200, task:'rsa', status:'substituted'});
  await rpc('delete_activity', group, player, free);
  assert.equal((await week(player)).activities.length, 2);

  await login(db, peer);
  await denied(save(id, 'rsa', 'adapted', 5, monday, other));
  await denied(rpc('delete_activity', group, other, id));
  assert.deepEqual((await week(other)).hoopers, []);
  await login(db, coach);
  assert.deepEqual(await access(), []);
  await denied(week(null));
  await denied(rpc('set_plan', group, monday, null));

  await login(db, trainer);
  assert.equal((await access())[0].is_trainer, true);
  await denied(week(player));
  await denied(week(null, second));
  await denied(hooper(player));
  await denied(rpc('delete_activity', group, player, id));
  await invalid(rpc('set_plan', group, '2024-04-23', null));
  await rpc('set_plan', group, monday, null);
  const team = await week(null);
  assert.equal(team.players.length, 2);
  assert.equal(team.activities.length, 2);
  assert.deepEqual(team.hoopers, day);
  await login(db, user);
  assert.deepEqual((await week(player)).plan, {start_day:monday, cycle_day:null});

  await db.exec('reset role');
  await db.query('update public.coaching_player_accounts set user_id=$1 where player_id=$2', [replacement, player]);
  await login(db, user);
  await denied(week(player));
  await login(db, replacement);
  assert.deepEqual((await week(player)).activities, []);
  await denied(rpc('delete_activity', group, player, id));
  await login(db, trainer);
  assert.deepEqual((await week(null)).hoopers, []);
  await db.exec('reset role');
  await db.query('delete from public.coaching_group_players where player_id=$1', [player]);
  await db.query('delete from public.coaching_group_coaches where user_id=$1', [trainer]);
  await db.query('insert into public.coaching_group_coaches values ($1,$2)', [group,trainer]);
  await login(db, trainer);
  await denied(week(null));
  await login(db, replacement);
  await denied(hooper(player));
});

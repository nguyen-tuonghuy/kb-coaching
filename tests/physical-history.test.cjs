const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {setup, login, group, player, user, trainer, coach, other, peer, second, replacement} =
  require('./physical-fixture.cjs');

test('Historique physique · repos, charges, droits et conservation du journal V1', async t => {
  const db = await setup();
  t.after(() => db.close());
  const rpc = async (name, ...args) => {
    const placeholders = args.map((_, i) => '$' + (i + 1)).join(',');
    return (await db.query('select public.physical_' + name + '(' + placeholders + ') as result', args)).rows[0].result;
  };
  const mon = '2024-04-22', tue = '2024-04-23', wed = '2024-04-24', sun = '2024-04-28';
  const rest = (day, value = true, id = player) => rpc('set_rest', group, id, day, value);
  const rests = (id = player) => rpc('rests', group, id, mon);
  const week = (n = 1, g = group, start = mon) => rpc('history', g, start, n);
  const save = (day, id = null, rpe = 7.5) =>
    rpc('save_activity', group, player, id, day, 'Activité', 35, rpe, null, null, 'free');
  const drop = id => rpc('delete_activity', group, player, id);
  const hooper = day => rpc('save_hooper', group, player, day, 2, 4, 5, 6);
  const denied = promise => assert.rejects(promise, {code:'42501'});
  const conflict = promise => assert.rejects(promise, {code:'23514'});
  const invalid = promise => assert.rejects(promise, {code:'22023'});

  // Existing activities (including multiple entries on a day) survive migration.
  await login(db, user);
  const first = await save(mon);
  const secondId = await save(mon, null, 2);
  await db.exec('reset role');
  await db.exec(readFileSync(join(__dirname,'../supabase/migrations/20261221060000_physical_history.sql'),'utf8'));
  await db.exec('set role anon');
  await denied(week());
  await denied(rest(tue));
  await denied(rests());
  await login(db, user);
  await denied(db.query('select * from public.physical_days'));
  await denied(week());
  await denied(rest(tue, true, other));
  await denied(rests(other));
  await invalid(rest('3000-04-22'));
  await invalid(rest(tue, null));
  await invalid(rpc('rests', group, player, tue));
  await conflict(rest(mon));
  await rest(tue);
  await rest(tue);
  await rest(sun);
  await rest('2024-04-21');
  await rest('2024-04-29');
  await conflict(save(tue));
  await conflict(save(tue, first));
  await hooper(mon);
  await hooper(tue);
  await hooper(wed);
  await save('2024-04-25', null, 0);
  assert.deepEqual(await rests(), [tue, sun]);

  await login(db, coach);
  await denied(week());
  await denied(rests());
  await login(db, peer);
  await denied(rest(tue, false));
  assert.deepEqual(await rests(other), []);
  await login(db, trainer);
  await denied(rest(tue));
  await denied(rests());
  await denied(week(1, second));
  await invalid(week(1, group, tue));
  for (const n of [0, null, 22]) await invalid(week(n));
  const row = (day, minutes, charge, hooper, rest) => ({player_id:player, day, minutes, charge, hooper, rest});
  assert.deepEqual(await week(), [
    row(mon, 70, 332.5, 17, false), row(tue, 0, 0, 17, true),
    row(wed, null, null, 17, false), row('2024-04-25', 35, 0, null, false),
    row(sun, 0, 0, null, true)
  ]);
  assert.equal((await week(21)).length, 6);
  assert.equal((await week(2))[0].day, '2024-04-21');

  await login(db, user);
  await drop(secondId);
  await conflict(rest(mon));
  await rest(tue, false);
  await save(tue, first);
  await rest(mon);
  await conflict(rest(tue));
  await drop(first);
  assert.deepEqual(await rests(), [mon, sun]); // deleting an activity never implies rest
  await rest(tue);
  await db.exec('reset role');
  await db.query('update public.coaching_player_accounts set user_id=$1 where player_id=$2', [replacement, player]);
  await login(db, replacement);
  assert.deepEqual(await rests(), []);
  await login(db, user);
  await denied(rests());
  await login(db, trainer);
  assert.deepEqual(await week(), []);
  await db.exec('reset role');
  await db.query('delete from auth.users where id=$1', [user]);
  assert.deepEqual((await db.query('select * from public.physical_days')).rows, []);
});

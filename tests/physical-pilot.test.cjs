const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {setup, login, group, player, user, trainer, coach, other, peer, second, replacement} =
  require('./physical-fixture.cjs');

test('Pilote · groupe fermé par défaut et habilitations distinctes pour le suivi', async t => {
  const db = await setup({enabled:false});
  t.after(() => db.close());
  const admin = async (sql, args=[]) => {
    await db.exec('reset role');
    await db.query(sql, args);
  };
  const denied = promise => assert.rejects(promise, {code:'42501'});
  const monday = '2024-04-22';
  const access = async () => (await db.query('select * from public.physical_access()')).rows;
  const week = async id => (await db.query('select public.physical_week($1,$2,$3) as data',
    [group,id,monday])).rows[0].data;
  const history = async () => (await db.query('select public.physical_history($1,$2,4) as data',
    [group,monday])).rows[0].data;
  const permit = uid => admin('insert into public.physical_pilot_accounts values ($1,$2)', [group,uid]);

  // Even the first migration alone must not open the module.
  for (const uid of [trainer,user]) {
    await login(db,uid);
    assert.deepEqual(await access(), []);
    await denied(week(uid === trainer ? null : player));
  }
  await db.exec('reset role');
  await db.exec(readFileSync(join(__dirname,'../supabase/migrations/20261221060000_physical_history.sql'),'utf8'));
  await admin('insert into public.physical_groups(group_id) values ($1),($2)', [group,second]);
  await permit(user);
  await permit(trainer);
  await login(db,user);
  assert.deepEqual(await access(), []);
  await denied(week(player));
  await admin('update public.physical_groups set enabled=true where group_id=$1', [group]);
  await login(db,user);
  assert.equal((await week(player)).pilot,true);
  await denied(history());
  await denied(db.query('select * from public.physical_roster($1)',[group]));
  await denied(db.query('select public.physical_allowed($1,$2)',[group,peer]));
  await denied(db.query('select * from public.physical_pilot_accounts'));
  await denied(db.query('update public.physical_groups set pilot=false'));
  await denied(db.query('insert into public.physical_pilot_accounts values ($1,$2)',[group,peer]));
  await db.query('select public.physical_save_hooper($1,$2,$3,2,3,4,5)',[group,player,monday]);
  const id = (await db.query("select public.physical_save_activity($1,$2,null,$3,'Vélo',30,5,null,null,'free') id",
    [group,player,monday])).rows[0].id;

  // A trainer assignment or an approval in a different group never grants access.
  await admin('insert into public.physical_trainers values ($1,$2)', [group,coach]);
  await admin('insert into public.physical_pilot_accounts values ($1,$2)',[second,peer]);
  await login(db,coach);
  assert.deepEqual(await access(), []);
  await denied(history());
  await login(db,peer);
  assert.deepEqual(await access(), []);
  await denied(week(other));
  await login(db,trainer);
  assert.deepEqual((await week(null)).players.map(p=>p.player_id),[player]);
  assert.equal((await history()).length,1);

  // Exclude the inactive or unapproved account from both roster and history.
  async function hidden() {
    await login(db,user);
    assert.deepEqual(await access(), []);
    await denied(week(player));
    await login(db,trainer);
    const team = await week(null);
    for (const key of ['players','activities','hoopers']) assert.deepEqual(team[key], []);
    assert.deepEqual(await history(), []);
  }
  await admin('update public.players set active=false where id=$1',[player]);
  await hidden();
  await admin('update public.players set active=true where id=$1',[player]);
  await admin('update public.coaching_group_players set active=false where group_id=$1',[group]);
  await hidden();
  await admin('update public.coaching_group_players set active=true where group_id=$1',[group]);
  await admin('delete from public.physical_pilot_accounts where group_id=$1 and user_id=$2',[group,user]);
  await hidden();
  await permit(user);

  await admin('update public.physical_groups set enabled=false where group_id=$1',[group]);
  await login(db,user);
  await denied(week(player));
  await denied(db.query('select public.physical_save_hooper($1,$2,$3,1,1,1,1)',[group,player,monday]));
  await denied(db.query("select public.physical_save_activity($1,$2,$3,$4,'Test',20,2,null,null,'free')",
    [group,player,id,monday]));
  await denied(db.query('select public.physical_delete_activity($1,$2,$3)',[group,player,id]));
  await denied(db.query('select public.physical_set_rest($1,$2,$3,true)',[group,player,monday]));
  await denied(db.query('select public.physical_rests($1,$2,$3)',[group,player,monday]));
  await login(db,trainer);
  await denied(db.query('select public.physical_set_plan($1,$2,null)',[group,monday]));
  await denied(week(null));
  await denied(history());

  await admin('update public.physical_groups set enabled=true where group_id=$1',[group]);
  await login(db,trainer);
  assert.equal((await history())[0].charge,150);
  await admin('update public.coaching_player_accounts set user_id=$1 where player_id=$2',[replacement,player]);
  await login(db,replacement);
  assert.deepEqual(await access(), []);
  await hidden();
  await admin('update public.physical_groups set pilot=false where group_id=$1',[group]);
  await login(db,peer);
  assert.equal((await week(other)).pilot,false);
});

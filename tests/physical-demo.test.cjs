const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {window:{}};
for (const module of ['physical-demo','physical-metrics']) {
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/'+module+'.js'),'utf8'), context);
}
const {week, history} = context.window.PhysicalDemo;
const {series} = context.window.PhysicalMetrics;
const monday = '2027-01-04';
const today = '2027-01-06';
const shift = n => new Date(Date.parse(monday) + n * 86400000).toISOString().slice(0,10);

test('Pilote · exemples limités aux 18 semaines civiles, sans données futures', () => {
  const rows = history(monday,21,today);
  assert.equal(rows[0].day, shift(-17*7));
  assert.equal(rows.at(-1).day, today);
  assert.equal(history(shift(7),1,today).length,0);
  assert.equal(history(shift(-18*7),1,today).length,0);
  assert.deepEqual(history(monday,4,today),rows.filter(r=>r.day>=shift(-21)));
  assert.deepEqual(rows, history(monday,21,shift(3)).filter(r=>r.day<=today));
  const players = week(monday,today).players;
  assert.equal(new Set(players.map(p=>p.player_id)).size,3);
  for (const p of players) {
    assert.match(p.player_name,/^Démo · /);
    assert.match(p.player_id,/^demo-/);
  }
  const metrics = players.map(p => series(p.player_id,rows,monday,18,today));
  for (const profile of metrics.slice(0,2)) {
    assert.ok(profile.at(-2).acwr>0);
    assert.ok(profile.at(-2).complete);
    assert.ok(new Set(profile.map(w=>w.charge)).size>3);
    assert.ok(new Set(profile.map(w=>w.hooper)).size>3);
  }
  assert.ok(metrics[2].at(-2).missing.length>0);
  assert.ok(metrics[2].at(-2).missingHooper.length>0);
});

test('Pilote · détail quotidien et historique cohérents, y compris les repos', () => {
  for (let i=0;i<18;i++) {
    const start = shift(-7*i);
    const rows = history(start,1,today);
    const {players, activities, hoopers} = week(start,today);
    assert.equal(new Set(rows.map(r=>r.day+r.player_id)).size,rows.length);
    assert.ok(rows.some(r=>r.rest));
    for (const r of rows) {
      assert.ok(players.some(p=>p.player_id===r.player_id));
      const matches = x=>x.player_id===r.player_id && x.day===r.day;
      const a = activities.find(matches);
      const h = hoopers.find(matches);
      assert.equal(r.hooper,h ? h.sleep+h.stress+h.fatigue+h.soreness : null);
      for(const key of ['sleep','stress','fatigue','soreness']) assert.equal(r[key],h?.[key] ?? null);
      assert.equal(r.minutes,a ? a.minutes : r.rest ? 0 : null);
      assert.equal(r.charge,a ? a.minutes*a.rpe : r.rest ? 0 : null);
      if (r.rest) assert.equal(a,undefined);
    }
    assert.equal(rows.filter(r=>r.minutes>0).length,activities.length);
    assert.equal(rows.filter(r=>r.hooper!=null).length,hoopers.length);
  }
});

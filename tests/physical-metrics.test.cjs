const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {window:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('../js/physical-metrics.js'), 'utf8'), context);
const {series} = context.window.PhysicalMetrics;
const monday = '2026-03-23';
const sunday = '2026-03-29';
const date = n => new Date(Date.UTC(2026, 2, 23 + n)).toISOString().slice(0, 10);
const row = (n, charge, extra = {}) => ({
  player_id:'A', day:date(n), minutes:charge === null ? null : 30,
  charge, rest:false, hooper:null, ...extra
});
const flat = (start, length, charge) => Array.from({length}, (_, i) => row(start+i, charge));
const weeks = (rows, today = sunday) => series('A', rows, monday, 4, today);
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' ≠ ' + y);

test('Sept charges journalières, écart-type échantillon et fenêtre de quatre semaines', () => {
  const rows = [...flat(-21, 7, 10), ...flat(-14, 7, 20), ...flat(-7, 7, 30),
    ...[10,20,30,40,50,60,70].map((charge, i) => row(i, charge))];
  const history = weeks(rows.reverse());
  const w = history.at(-1);
  assert.equal(w.minutes, 210);
  assert.equal(w.charge, 280);
  assert.equal(w.complete, true);
  assert.equal(w.hooper, null);
  assert.equal(w.missingHooper.length, 7);
  assert.equal(w.chronic, 175);
  close(w.acwr, 1.6);
  close(w.monotony, 40 / Math.sqrt(2800 / 6));
  close(w.fatigue, 280 * 40 / Math.sqrt(2800 / 6));
  close(w.form, 280 - w.fatigue);
  assert.equal(history[2].chronic, null);
  const first = weeks([...flat(-42, 21, 10), ...rows])[0];
  assert.equal(first.chronic, 70);
  assert.equal(first.acwr, 1);
});

test('Repos, Hooper seul, RPE nul, joueur tiers et dates futures restent distincts', () => {
  const rows = [
    row(0, 0, {minutes:0, rest:true, hooper:8}),
    row(1, null, {hooper:13}),
    row(2, 0),
    row(3, '22.5', {minutes:'15'}),
    row(4, 500, {player_id:'B', hooper:27}),
    row(5, 400, {hooper:28}),
    row(6, 0, {rest:true})
  ];
  const w = weeks(rows, date(4)).at(-1);
  assert.deepEqual([...w.missing], [date(1),date(4)]);
  assert.deepEqual([...w.missingHooper], [date(2),date(3),date(4)]);
  assert.equal(w.days[0].rest, true);
  assert.equal(w.days[2].rest, false);
  assert.equal(w.days[5].future, true);
  assert.equal(w.days[6].rest, false);
  assert.equal(w.hooper, 10.5);
  assert.equal(w.charge, 22.5);
  assert.equal(w.minutes, 45);
  assert.equal(w.complete, false);
  for (const key of ['monotony','fatigue','form','chronic','acwr']) assert.equal(w[key], null);
  const absent = weeks([row(1, null, {hooper:14})]).at(-1);
  assert.equal(absent.minutes, null);
  assert.equal(absent.charge, null);
  assert.equal(absent.hooper, 14);
  assert.equal(absent.missing.length, 7);
  const future = weeks([], date(-1)).at(-1);
  assert.equal(future.missing.length + future.missingHooper.length, 0);
  assert.equal(future.complete, false);
});

test('Un jour manquant invalide quatre fenêtres, puis le recalcul restaure le ratio', () => {
  const rows = flat(-42,49,10);
  const [removed] = rows.splice(21,1);
  const partial = weeks(rows);
  assert.ok(partial.every(w => w.chronic === null && w.acwr === null));
  assert.equal(partial[0].charge, 60);
  assert.equal(partial[3].complete, true);
  const next = series('A',[...rows,...flat(7,7,10)],date(7),4,date(13));
  assert.equal(next.at(-1).acwr, 1);
  assert.ok(weeks([...rows, removed]).every(w => w.acwr === 1));
});

test('Repos intégral, charge constante décimale et dénominateurs nuls', () => {
  const rest = flat(-21, 28, 0).map(r => ({...r,rest:true,minutes:0}));
  const w = weeks(rest).at(-1);
  assert.equal(w.complete, true);
  for (const key of ['minutes','charge','chronic']) assert.equal(w[key], 0);
  for (const key of ['monotony','fatigue','form','acwr']) assert.equal(w[key], null);
  const after = weeks([...flat(-21,21,30),...rest.slice(-7)]).at(-1);
  assert.equal(after.acwr, 0);
  assert.equal(weeks(flat(0,7,0.1)).at(-1).monotony, null);
});

test('Semaines calendaires continues, y compris au changement d’heure et d’année', () => {
  for (const length of [4,8,12,18]) {
    const history = series('A',[],monday,length,sunday);
    assert.equal(history.length, length);
    const days = history.flatMap(w => w.days.map(d => d.day));
    assert.equal(days.length, length*7);
    days.forEach((value,i) => assert.equal(value,date((1-length)*7+i)));
  }
  assert.equal(series('A', [], '2026-02-30', 4, sunday).length, 0);
  assert.equal(series('A', [], sunday, 4, sunday).length, 0);
  assert.equal(series('A', [], monday, 19, sunday).length, 0);
});

test('Référence Hooper quotidienne sur 14 jours civils antérieurs, composantes et absence', () => {
  const rows = [
    row(-15, null, {hooper:28,sleep:7,stress:7,fatigue:7,soreness:7}),
    row(-14, null, {hooper:10,sleep:1,stress:2,fatigue:3,soreness:4}),
    row(-1, 0, {rest:true,hooper:14,sleep:2,stress:3,fatigue:4,soreness:5}),
    row(0, null, {hooper:18,sleep:3,stress:4,fatigue:5,soreness:6}),
    row(1, null, {hooper:27,sleep:7,stress:7,fatigue:7,soreness:6}),
    row(-2, null, {player_id:'B',hooper:28,sleep:7,stress:7,fatigue:7,soreness:7})
  ];
  const days = weeks(rows,date(0)).at(-1).days;
  assert.equal(days[0].baseline.count,2);
  assert.equal(days[0].baseline.hooper,12);
  for (const [k,v] of Object.entries({sleep:1.5,stress:2.5,fatigue:3.5,soreness:4.5}))
    assert.equal(days[0].baseline[k],v);
  assert.equal(days[0].hooper,18);
  assert.equal(days[0].sleep,3);
  assert.equal(days[1].hooper,null);
  assert.equal(days[1].baseline,undefined);
  const next=weeks(rows,date(1)).at(-1).days[1];
  assert.equal(next.baseline.count,2);
  assert.equal(next.baseline.hooper,16);
  const empty=weeks([],date(0)).at(-1).days[0];
  assert.equal(empty.baseline.count,0);
  assert.equal(empty.baseline.sleep,null);
  assert.equal(empty.baseline.hooper,null);
});

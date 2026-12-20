const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {window: {}};
vm.runInNewContext(fs.readFileSync(require.resolve('../js/physical-programs.js'), 'utf8'), context);
const {list, reduction} = context.window.PhysicalPrograms;
const start = '2026-04-20';
const monday = i => new Date(Date.UTC(2026, 3, 20 + 7 * i)).toISOString().slice(0, 10);

test('18 semaines cardio/frappe, volumes, fractionné et identifiants', () => {
  const ids = new Set();
  const zone = [30,35,40,25,45,50,45,30,40,40,45,30,40,40,40,30,30,30];
  const sprints = [12,14,18,10,18,21,24,12,18,21,24,10,24,28,32,18,10,10];
  for (let i = 0; i < 18; i++) {
    const tasks = list(monday(i), start, start);
    const get = kind => tasks.find(t => t.kind === kind);
    assert.equal(get('zone').phases[0][1], zone[i] * 60);
    assert.equal(get('rsa').phases.filter(p => p[1] === 10).length, sprints[i]);
    assert.equal(tasks.filter(t => t.kind === 'frappe').length, i === 14 ? 3 : 2);
    assert.equal(tasks.filter(t => t.kind === 'renfo').length, i < 8 ? 3 : 0);
    assert.equal(!!get('frac'), i >= 11 && i <= 15);
    if (get('frac')) assert.equal(get('frac').phases.reduce((v, p) => v + p[1], 0), 960);
    for (const task of tasks) {
      assert.ok(task.id.startsWith(monday(i) + ':'));
      assert.ok(!ids.has(task.id));
      assert.ok(!/undefined|NaN/.test(task.detail));
      ids.add(task.id);
    }
    assert.deepEqual(tasks, list(monday(i), start, start));
  }
  assert.match(list(monday(5), start)[2].sub, /3 × 6 \+ 2 × 4/);
});

test('bornes, départs absents, invalides, indépendants et changement d’année', () => {
  for (const invalid of [null, undefined, '2026-04-21', '2026-02-30', '2026-04-20<script>']) {
    assert.equal(list(invalid, start, start).length, 0);
    assert.equal(list(start, invalid, invalid).length, 0);
  }
  assert.equal(list(monday(-1), start, start).length, 0);
  assert.equal(list(monday(18), start, start).length, 0);
  assert.equal(list(monday(18), start, monday(18)).length, 3);
  assert.equal(list('2027-01-04', '2026-12-28', null)[0].sub, '35 min + gainage');
  assert.equal(list('2026-03-30', '2026-03-23', null)[0].sub, '35 min + gainage');
  assert.notEqual(list(monday(1), start)[0].id, list(monday(1), monday(1))[0].id);
});

test('rotation des mouvements, fin de cycle et conservation des prescriptions', () => {
  const tasks = list(monday(2), null, start);
  assert.match(tasks[1].detail, /Press · Force.*4 × \(3, 6, 3\).*Pull · Puissance.*Squat · Hypertrophie.*MYOREP 10 RM/);
  assert.match(list(monday(6), null, start)[2].detail, /Pull · Force.*3 × \(4, 4, 6\)/);
  assert.ok(list(monday(7), null, start).every(t => t.detail.includes('TEST RM') && t.detail.includes('LIBRE')));
});

test('aucune adaptation implicite, validation et bornes inclusives avec règles fictives', () => {
  const rules = {enabled: true, at20: 10, at30: 20};
  assert.equal(reduction(28), null);
  for (const opts of [{enabled:false}, {at20:3}, {at30:29}, {at30:10}, {at20:21}, {at30:null}]) {
    assert.equal(reduction(28, {...rules, ...opts}), null);
  }
  for (const score of [null, 3, 4.5, '20', NaN, 29]) assert.equal(reduction(score, rules), null);
  assert.deepEqual([4,9,10,19,20,28].map(x => reduction(x, rules)), [0,0,20,20,30,30]);
});

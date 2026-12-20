const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../js/shared/statistics.js'), 'utf8');
const exerciseMap = {a:{measurement_type:'success_attempts'}, b:{measurement_type:'success_attempts'}, time:{measurement_type:'time_seconds'}};
const sessions = ['01','02','03','04','05'].map(id=>({id,group_id:id==='05'?'other':'g',trained_on:'2026-01-'+id}));
const result = (session_id,direct_faults,overrides={})=>({
  session_id,player_id:'p',exercise_id:'a',successes:3,attempts:5,direct_faults,...overrides
});

function setup(results){
  const nodes = {};
  const app = {
    $:id=>nodes[id]??={},
    escapeHtml:String,
    statsState:{results,sessions,exerciseMap,groupId:'g',players:[],attendance:[],sessionExercises:[],
      sessionMap:Object.fromEntries(sessions.map(s=>[s.id,s]))}
  };
  vm.runInNewContext(source,{window:{KinballCoach:{app,calculations:{}}}});
  return app;
}

test('Cumul filtré, sans doublons, pondéré sur les seules tentatives renseignées avec fautes',()=>{
  const row=result('02',2,{id:'one'});
  const results=[row,row,result('02',null),result('03',0,{exercise_id:'b',attempts:15}),
    result('03',3,{attempts:null,successes:null}),result('04',2,{player_id:'q',successes:1}),
    result('01',2),result('05',2),result('03',2,{exercise_id:'time'})];
  const app=setup(results);
  const options={...app.statsState,periodStart:'2026-01-02',minAttempts:5};
  const [first,second]=app.aggregateLeaderboard(options);
  assert.equal(first.player_id,'p');
  assert.equal(second.rank,2);
  assert.equal(first.sessionsCount,2);
  assert.equal(first.rate,9/25);
  assert.equal(first.directFaults.total,5);
  assert.equal(first.directFaults.rate,10);
  assert.equal(first.directFaults.rateAttempts,20);
  const filtered=app.aggregateLeaderboard({...options,selectedExerciseIds:['a'],periodEnd:'2026-01-02',minAttempts:6});
  assert.equal(filtered.length,1);
  assert.equal(filtered[0].directFaults.rate,40);
});

test('Classement cumulé, distinction entre faute non saisie et zéro explicite',()=>{
  const app=setup([result('02',null),result('02',0,{player_id:'q'})]);
  app.$('#statsLeaderboardExercises').selectedOptions=[];
  app.computeStatsLeaderboard();
  const html=app.$('#statsLeaderboardTable').innerHTML;
  assert.match(html,/<td>—<\/td>\s*<td>—<\/td>/);
  assert.match(html,/<td>0<\/td>\s*<td>0 % \(0\/5\)<\/td>/);
});

test('Exercice récent et global, groupe hors exercices chronométrés',()=>{
  const rows=[result('01',2),result('02',null),result('03',0),result('04',1)];
  const app=setup([...rows,result('01',2,{exercise_id:'time'})]);
  app.statsState.leaderMode='recent';
  app.renderStatsLeaderboard(rows,exerciseMap.a);
  assert.match(app.$('#statsLeaderboard').innerHTML,/10 % \(1\/10\)/);
  app.statsState.leaderMode='global';
  app.renderStatsLeaderboard(rows,exerciseMap.a);
  assert.match(app.$('#statsLeaderboard').innerHTML,/20 % \(3\/15\)/);
  app.renderStatsGroup();
  assert.match(app.$('#statsGroupMetrics').innerHTML,/20 %.*3 fautes \/ 15 tentatives/);
  app.renderStatsLeaderboard([result('01',null,{numeric_value:25})],exerciseMap.time);
  assert.doesNotMatch(app.$('#statsLeaderboard').innerHTML,/Fautes/);
});

test('Séances non consécutives, même date et combinaison avec les autres filtres',()=>{
  const app=setup([result('01',2),result('02',2),result('03',0,{attempts:15}),
    result('bis',1),result('03',1,{exercise_id:'b'}),result('05',2)]);
  const options={...app.statsState,sessions:[...sessions,{...sessions[2],id:'bis'}],
    selectedExerciseIds:['a'],selectedSessionIds:['01','03','05'],minAttempts:20};
  const [entry]=app.aggregateLeaderboard(options);
  assert.equal(entry.sessionsCount,2);
  assert.equal(entry.rate,6/20);
  assert.equal(entry.directFaults.rate,10);
  assert.equal(app.aggregateLeaderboard({...options,minAttempts:21}).length,0);
  assert.equal(app.aggregateLeaderboard({...options,selectedSessionIds:[]}).length,0);
});

test('Le choix vide efface le classement, les autres périodes ignorent les cases cochées',()=>{
  const app=setup([result('01',2),result('02',1),result('03',0)]);
  app.$('#statsLeaderboardExercises').selectedOptions=[];
  const period=app.$('#statsLeaderboardPeriod');
  const checked=[{value:'01'},{value:'03'}];
  app.$$=selector=>selector==='#statsLeaderboardSessions input:checked'?checked:[];
  app.$('#statsLeaderboardStart').value='2026-01-02';
  app.$('#statsLeaderboardEnd').value='2026-01-02';
  for(const [mode,count] of [['all',3],['range',1],['sessions',2]]){
    period.value=mode;
    app.computeStatsLeaderboard();
    assert.equal(app.statsState.leaderboardCache[0].sessionsCount,count);
  }
  checked.length=0;
  app.computeStatsLeaderboard();
  assert.equal(app.statsState.leaderboardCache,null);
  assert.equal(app.$('#statsLeaderboardTable').innerHTML,'');
  assert.match(app.$('#statsLeaderboardSummary').textContent,/au moins une séance/);
});

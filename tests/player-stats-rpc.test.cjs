const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const html=fs.readFileSync(require.resolve('../player-stats.html'),'utf8');
assert.match(html,/<script src="js\/player-stats.js"><\/script>/);
const script=new vm.Script(fs.readFileSync(require.resolve('../js/player-stats.js'),'utf8'),{filename:'player-stats.js'});

async function openStats(matchAccess,{training='personal',accessError=null,search='?view=match',dataset={},coach=false,multiple=false}={}){
  const nodes={},warnings=[],errors=[],calls=[];
  const get=id=>nodes[id]??={
    classList:{add(){},remove(){},toggle(name,value){this[name]=value;}},
    querySelectorAll:()=>[]
  };
  const document={querySelector:get,querySelectorAll:()=>[],getElementById:()=>null,addEventListener(){}};
  const accesses=[{group_id:'g',player_id:'p',stats_access:training}];
  if(multiple)accesses.push({group_id:'b',player_id:'q'});
  const db={
    auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}})},
    from(table){
      assert.equal(table,'coaching_group_coaches');
      return {eq(){return this},select(){return this},maybeSingle(){return {data:coach?{group_id:'g'}:null}}};
    },
    rpc(name,args){
      calls.push({name,args});
      // Like a Supabase query builder, this object has then(), but no catch().
      return {then(resolve,reject){
        switch(name){
          case 'get_my_player_access':
            return resolve({data:accesses,error:accessError});
          case 'get_my_player_match_stats_access':
            return matchAccess instanceof Error?reject(matchAccess):resolve(matchAccess);
          case 'get_player_training_stats': return resolve({data:dataset});
          case 'get_player_portal_metrics': return resolve({data:{player_name:'Joueur test'}});
          case 'get_player_portal_opponent_metrics': return resolve({data:[]});
          default: return reject(new Error(name));
        }
      }};
    }
  };
  const window={supabase:{createClient:()=>db},addEventListener(){}};
  await script.runInNewContext({window,document,URLSearchParams,location:{search},history:{replaceState(){}},
    console:{warn:(...args)=>warnings.push(args),error:e=>errors.push(e)}});
  return {db,get,content:get('#content').innerHTML,hidden:get('#teamStatsLink').classList.hidden,warnings,errors,calls};
}

test('Mes statistiques accepte les requêtes sans catch et limite le lien au groupe autorisé',async()=>{
  for(const [group_id,enabled,hidden] of [['g',true,false],['other',true,true],['g',false,true]]){
    const page=await openStats({data:[{group_id,enabled}]});
    assert.deepEqual(page.errors,[]);
    assert.match(page.content,/Joueur test/);
    assert.equal(page.hidden,hidden);
    assert.equal(page.calls.find(c=>c.name==='get_player_portal_metrics').args.p_player_id,null);
  }
});

test('Un échec secondaire préserve la vue personnelle sans accorder de droit de match',async()=>{
  for(const failure of [new Error('réseau'),{error:{message:'refus'},data:[{group_id:'g',enabled:true}]}]){
    const page=await openStats(failure);
    assert.deepEqual(page.errors,[]);
    assert.equal(page.warnings.length,1);
    assert.match(page.content,/Joueur test/);
    assert.equal(page.hidden,true);
  }
  const training=await openStats(new Error('réseau'),{training:'group'});
  assert.equal(training.hidden,false);
});

test('Un refus de l’accès principal bloque les métriques même si les matchs sont autorisés',async()=>{
  const page=await openStats({data:[{group_id:'g',enabled:true}]},{accessError:{message:'Accès refusé'}});
  assert.match(page.content,/Accès refusé/);
  assert.equal(page.calls.length,2);
});

test('Le choix initial conserve le groupe sans charger de résultats',async()=>{
  const {calls,get,errors}=await openStats({data:[]},{search:'?group=g'});
  assert.deepEqual(errors,[]);
  assert.equal(calls.length,2);
  assert.equal(get('#trainingStatsLink').href,'player-stats.html?group=g&view=training');
  assert.equal(get('#matchStatsLink').href,'player-stats.html?group=g&view=match');
});

test('Entraînement personnel sans accès collectif, avec dénominateurs indépendants et valeurs manquantes',async()=>{
  const row={exercise_id:'a',exercise_name:'<Attaque>',measurement_type:'success_attempts',trained_on:'2026-01-02'};
  const dataset={
    attendance:[{present:true,trained_on:'2026-01-02'},{present:false},{present:null}],
    results:[
      {...row,attempts:5,successes:0,direct_faults:2},
      {...row,attempts:15,successes:null,direct_faults:0},
      {...row,attempts:10,successes:6,direct_faults:null},
      {...row,attempts:null,successes:null,direct_faults:1},
      {...row,exercise_id:'b',exercise_name:'Vitesse',measurement_type:'time_seconds',numeric_value:0}
    ]
  };
  const page=await openStats({data:[]},{search:'?view=training',dataset});
  assert.deepEqual(page.errors,[]);
  assert.equal(page.hidden,true);
  assert.equal(page.calls.length,3);
  assert.equal(page.calls[2].name,'get_player_training_stats');
  assert.equal(page.calls[2].args.p_player_id,null);
  assert.match(page.content,/1\/2/);
  assert.match(page.content,/&lt;Attaque&gt;/);
  const details=page.get('#trainingDetails').innerHTML;
  assert.match(details,/40 %.*6 sur 15 tentatives/);
  assert.match(details,/10 %.*Total · 3.*2 sur 20 tentatives/);
  assert.match(details,/Fautes directes · —/);
  const select=page.get('#trainingExercise');
  select.value='b';
  select.onchange();
  assert.match(page.get('#trainingDetails').innerHTML,/0 s/);
});

test('Seul le coach peut ouvrir un aperçu ciblé, avec retour au même joueur',async()=>{
  const search='?group=g&player=p&view=training';
  const refused=await openStats(null,{search});
  assert.equal(refused.calls.length,0);
  assert.match(refused.content,/refusé/);
  const page=await openStats(null,{search,coach:true});
  assert.deepEqual(page.errors,[]);
  assert.equal(page.calls.length,1);
  assert.deepEqual({...page.calls[0].args},{p_group_id:'g',p_player_id:'p'});
  assert.equal(page.get('#statsBackChoice').href,'player-stats.html?group=g&player=p');
  assert.match(page.content,/Aucun résultat/);
});

test('Une réponse tardive ne remplace pas les statistiques du nouveau groupe',async()=>{
  const {db,get}=await openStats({data:[]},{search:'?view=training',multiple:true});
  const select=get('#groupSelect');
  let rejectOld;
  db.rpc=(_,args)=>args.p_group_id==='b'
    ?new Promise((resolve,reject)=>{rejectOld=reject})
    :Promise.resolve({data:{group_name:'Actuel'}});
  select.value='b';
  const previous=select.onchange();
  select.value='g';
  await select.onchange();
  rejectOld(new Error('Ancien groupe'));
  await previous;
  assert.equal(get('#subtitle').textContent,'Actuel');
  assert.match(get('#content').innerHTML,/Aucun résultat/);
  assert.equal(get('#statsBackChoice').href,'player-stats.html?group=g');
});

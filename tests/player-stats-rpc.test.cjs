const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const html=fs.readFileSync(require.resolve('../player-stats.html'),'utf8');
const script=new vm.Script(html.match(/<script>([\s\S]*?)<\/script>/)[1],{filename:'player-stats.html'});

async function openStats(matchAccess,{training='personal',accessError=null}={}){
  const nodes={},warnings=[],errors=[],calls=[];
  const get=id=>nodes[id]??={
    classList:{add(){},toggle(name,value){this[name]=value;}},
    querySelectorAll:()=>[]
  };
  const document={querySelector:get,querySelectorAll:()=>[],getElementById:()=>null,addEventListener(){}};
  const db={
    auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}})},
    rpc(name,args){
      calls.push({name,args});
      // Like a Supabase query builder, this object has then(), but no catch().
      return {then(resolve,reject){
        switch(name){
          case 'get_my_player_access':
            return resolve({data:[{group_id:'g',player_id:'p',stats_access:training}],error:accessError});
          case 'get_my_player_match_stats_access':
            return matchAccess instanceof Error?reject(matchAccess):resolve(matchAccess);
          case 'get_player_portal_metrics': return resolve({data:{player_name:'Joueur test'}});
          case 'get_player_portal_opponent_metrics': return resolve({data:[]});
          default: return reject(new Error(name));
        }
      }};
    }
  };
  const window={supabase:{createClient:()=>db},addEventListener(){}};
  await script.runInNewContext({window,document,URLSearchParams,location:{search:''},
    console:{warn:(...args)=>warnings.push(args),error:e=>errors.push(e)}});
  return {content:get('#content').innerHTML,hidden:get('#teamStatsLink').classList.hidden,warnings,errors,calls};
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

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync(require.resolve('../js/player-stats.js'),'utf8');
const script=new vm.Script(source,{filename:'player-stats.js'});
const html=fs.readFileSync(require.resolve('../player-stats.html'),'utf8');

const EX_PASSES='11111111-1111-4111-8111-111111111111';
const EX_SPEED='22222222-2222-4222-8222-222222222222';
const EX_SQUATS='33333333-3333-4333-8333-333333333333';

function baseDataset(){
  return {
    player_name:'Joueur test',group_name:'Groupe test',
    attendance:[{trained_on:'2026-11-20',present:true},{trained_on:'2026-11-19',present:false},{trained_on:'2026-11-18',present:null}],
    results:[
      {trained_on:'2026-11-20',exercise_id:EX_PASSES,exercise_name:'Passes',measurement_type:'success_attempts',
        successes:40,attempts:60,direct_faults:2,variant:'A',source:'group'},
      {trained_on:'2026-11-20',exercise_id:EX_PASSES,exercise_name:'Passes',measurement_type:'success_attempts',
        successes:5,attempts:10,direct_faults:1,variant:'B',source:'group'}
    ],
    personal_results:[
      {id:'p1',trained_on:'2026-11-21',exercise_id:EX_PASSES,exercise_name:'Passes',measurement_type:'success_attempts',
        successes:53,attempts:60,direct_faults:3,variant:'A',note:'Série perso',version:1,
        created_at:'2026-11-21T10:00:00Z',updated_at:'2026-11-21T10:00:00Z',source:'personal',declared_by_player:true},
      {id:'p2',trained_on:'2026-11-21',exercise_id:EX_SPEED,exercise_name:'Vitesse',measurement_type:'time_seconds',
        successes:null,attempts:null,direct_faults:null,numeric_value:10.5,variant:null,note:null,version:1,
        created_at:'2026-11-21T11:00:00Z',updated_at:'2026-11-21T11:00:00Z',source:'personal',declared_by_player:true}
    ],
    exercises:[
      {id:EX_PASSES,name:'Passes',measurement_type:'success_attempts'},
      {id:EX_SPEED,name:'Vitesse',measurement_type:'time_seconds'},
      {id:EX_SQUATS,name:'Squats',measurement_type:'success_attempts'}
    ]
  };
}

function parseButtons(markup,selector){
  const match=selector.match(/^\[data-([a-z-]+)\]$/);
  if(!match)return[];
  const attr=match[1];
  const key=attr.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase());
  const pattern=new RegExp(`<button\\b[^>]*data-${attr}="([^"]*)"[^>]*>`,'g');
  const buttons=[];
  let found;
  while((found=pattern.exec(markup)))buttons.push({dataset:{[key]:found[1]},onclick:null});
  return buttons;
}

async function openPage({dataset=baseDataset(),coach=false,search='?view=training',rpcHandler=null}={}){
  const nodes={},calls=[],warnings=[],errors=[],prompts=[];
  const state={confirmResult:true,uuid:0,pending:[]};
  const get=id=>{
    if(!nodes[id])nodes[id]={
      innerHTML:'',textContent:'',value:'',href:'',disabled:false,
      classList:{add(){},remove(){},toggle(){}},
      _listeners:{},_lastButtons:{},
      addEventListener(type,handler){(this._listeners[type]??=[]).push(handler)},
      querySelectorAll(selector){
        if(id==='#content'){
          const markup=this.innerHTML+(nodes['#trainingDetails']?.innerHTML||'');
          const buttons=parseButtons(markup,selector);
          this._lastButtons[selector]=buttons;
          return buttons;
        }
        return [];
      },
      focus(){},scrollIntoView(){}
    };
    return nodes[id];
  };
  const document={querySelector:get,querySelectorAll:()=>[],getElementById:()=>null,addEventListener(){}};
  const db={
    auth:{getSession:async()=>({data:{session:{user:{id:'user'}}}})},
    from(table){
      assert.equal(table,'coaching_group_coaches');
      return {eq(){return this},select(){return this},maybeSingle(){return {data:coach?{group_id:'g'}:null}}};
    },
    rpc(name,args){
      calls.push({name,args});
      if(rpcHandler){
        const handled=rpcHandler(name,args,state);
        if(handled!==undefined)return handled;
      }
      return {then(resolve,reject){
        switch(name){
          case 'get_my_player_access': return resolve({data:[{group_id:'g',player_id:'p',group_name:'Groupe test',player_name:'Joueur test'}]});
          case 'get_my_player_match_stats_access': return resolve({data:[]});
          case 'get_player_training_stats': return resolve({data:dataset});
          case 'get_player_portal_metrics': return resolve({data:{player_name:'Joueur test'}});
          case 'get_player_portal_opponent_metrics': return resolve({data:[]});
          default: return reject(new Error(name));
        }
      }};
    }
  };
  const window={
    supabase:{createClient:()=>db},
    addEventListener(){},
    confirm:message=>{prompts.push(message);return state.confirmResult},
    crypto:{randomUUID:()=>`00000000-0000-4000-8000-${String(++state.uuid).padStart(12,'0')}`}
  };
  await script.runInNewContext({
    window,document,URLSearchParams,location:{search},history:{replaceState(){}},
    console:{warn:(...args)=>warnings.push(args),error:error=>errors.push(error)}
  });
  return {db,get,content:get('#content'),calls,warnings,errors,prompts,state};
}

test('consolidation ponderee, variantes, provenance et trois filtres appliques partout',async()=>{
  const page=await openPage();
  assert.deepEqual(page.errors,[]);
  const content=page.content.innerHTML;
  assert.match(content,/Tous les résultats/);
  assert.match(content,/Entraînements du groupe/);
  assert.match(content,/Entraînements personnels/);
  assert.match(content,/Présences[\s\S]*1\/2/);
  assert.match(content,/Résultats[\s\S]*4/);
  assert.match(content,/Taux de réussite[\s\S]*75,4/);
  assert.match(content,/e1|variant:A/);
  assert.match(content,/Passes · A/);
  assert.match(content,/Passes · B/);
  assert.match(content,/Vitesse/);

  const details=page.get('#trainingDetails').innerHTML;
  assert.match(details,/77,5 %/);
  assert.match(details,/93 sur 120 tentatives/);
  assert.match(details,/Entraînement officiel du groupe/);
  assert.match(details,/Entraînement personnel/);
  assert.match(details,/Série perso/);
  assert.doesNotMatch(details,/EDF/);
  const editButtons=page.get('#content')._lastButtons['[data-personal-edit]']||[];
  const deleteButtons=page.get('#content')._lastButtons['[data-personal-delete]']||[];
  assert.deepEqual(editButtons.map(button=>button.dataset.personalEdit),['p1']);
  assert.deepEqual(deleteButtons.map(button=>button.dataset.personalDelete),['p1']);
  assert.doesNotMatch(page.content.innerHTML,/Déclaré par le joueur/i);

  const filters=page.get('#content')._lastButtons['[data-training-filter]'];
  filters.find(button=>button.dataset.trainingFilter==='group').onclick();
  const groupDetails=page.get('#trainingDetails').innerHTML;
  assert.match(page.content.innerHTML,/Présences[\s\S]*1\/2/);
  assert.match(page.content.innerHTML,/Résultats[\s\S]*2/);
  assert.match(groupDetails,/66,7 %/);
  assert.match(groupDetails,/40 sur 60 tentatives/);
  assert.match(groupDetails,/Entraînement officiel du groupe/);
  assert.doesNotMatch(groupDetails,/Entraînement personnel/);
  assert.deepEqual(page.get('#content')._lastButtons['[data-personal-edit]']||[],[]);

  const personalFilters=page.get('#content')._lastButtons['[data-training-filter]'];
  personalFilters.find(button=>button.dataset.trainingFilter==='personal').onclick();
  assert.match(page.content.innerHTML,/Présences[\s\S]*—/);
  assert.match(page.content.innerHTML,/Résultats[\s\S]*2/);
  const personalDetails=page.get('#trainingDetails').innerHTML;
  assert.match(personalDetails,/88,3 %/);
  assert.match(personalDetails,/53 sur 60 tentatives/);
  assert.match(personalDetails,/Entraînement personnel/);
  assert.doesNotMatch(personalDetails,/Entraînement officiel du groupe/);
  assert.deepEqual((page.get('#content')._lastButtons['[data-personal-edit]']||[]).map(button=>button.dataset.personalEdit),['p1']);

  const allFilters=page.get('#content')._lastButtons['[data-training-filter]'];
  allFilters.find(button=>button.dataset.trainingFilter==='all').onclick();
  assert.match(page.get('#trainingDetails').innerHTML,/77,5 %/);
});

test('saisie mobile, validation, anti-double-soumission, modification et suppression confirmee',async()=>{
  const page=await openPage();
  assert.match(page.content.innerHTML,/Ajouter des résultats personnels/);
  const openControl=page.get('#content').innerHTML.includes('id="openPersonalForm"');
  assert.equal(openControl,true);
  page.get('#openPersonalForm').onclick();
  const form=page.get('#personalResultForm');
  assert.equal(typeof form.onsubmit,'function');
  page.get('#personalCancel').onclick();
  assert.doesNotMatch(page.content.innerHTML,/id="personalResultForm"/);
  page.get('#openPersonalForm').onclick();
  const today=(()=>{const date=new Date();return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`})();
  assert.match(page.content.innerHTML,new RegExp(`id="personalDate" type="date" value="${today}"`));

  page.get('#personalVariant').value='A';
  page.get('#personalExercise').value=EX_SPEED;
  page.get('#personalExercise').onchange();
  assert.equal(page.get('#personalVariant').value,'');
  assert.equal(page.get('#personalVariantOptions').innerHTML,'');
  page.get('#personalExercise').value=EX_PASSES;
  page.get('#personalDate').value='2026-11-22';
  page.get('#personalVariant').value='A';
  page.get('#personalSuccesses').value='8';
  page.get('#personalAttempts').value='5';
  page.get('#personalDirectFaults').value='0';
  page.get('#personalNote').value='Essai';
  page.get('#personalExercise').onchange();
  page.get('#content')._lastButtons['[data-training-filter]']
    .find(button=>button.dataset.trainingFilter==='group').onclick();
  assert.match(page.content.innerHTML,/value="2026-11-22"/);
  assert.match(page.content.innerHTML,/value="A"/);
  page.get('#content')._lastButtons['[data-training-filter]']
    .find(button=>button.dataset.trainingFilter==='all').onclick();
  await form.onsubmit({preventDefault(){}});
  assert.equal(page.calls.filter(call=>call.name==='save_my_training_personal_result').length,0);
  assert.match(page.get('#personalStatus').textContent,/ne peuvent pas dépasser/);

  let saveResolve=null;
  let saveReject=null;
  let deleteResolve=null;
  page.db.rpc=(name,args)=>{
    page.calls.push({name,args});
    if(name==='save_my_training_personal_result'){
      return new Promise((resolve,reject)=>{saveResolve=resolve;saveReject=reject});
    }
    if(name==='delete_my_training_personal_result'){
      return new Promise((resolve,reject)=>{deleteResolve=resolve;deleteReject=reject});
    }
    return {then(resolve){
      if(name==='get_player_training_stats')return resolve({data:baseDataset()});
      return resolve({data:[]});
    }};
  };
  page.get('#personalSuccesses').value='5';
  page.get('#personalAttempts').value='10';
  page.get('#personalDirectFaults').value='1';
  const firstSubmit=form.onsubmit({preventDefault(){}});
  assert.equal(page.calls.filter(call=>call.name==='save_my_training_personal_result').length,1);
  const saveCall=page.calls.find(call=>call.name==='save_my_training_personal_result');
  assert.deepEqual({...saveCall.args},{
    p_group_id:'g',p_result_id:null,p_exercise_id:EX_PASSES,p_trained_on:'2026-11-22',
    p_variant:'A',p_successes:5,p_attempts:10,p_direct_faults:1,p_numeric_value:null,
    p_note:'Essai',p_client_request_id:saveCall.args.p_client_request_id,p_expected_version:null
  });
  assert.match(saveCall.args.p_client_request_id,/^[0-9a-f-]{36}$/);
  const filterDuringSave=page.get('#content')._lastButtons['[data-training-filter]']
    .find(button=>button.dataset.trainingFilter==='personal');
  filterDuringSave.onclick();
  assert.match(page.content.innerHTML,/id="personalResultForm"/);
  assert.match(page.content.innerHTML,/class="trainingFilter active"[^>]*data-training-filter="all"/);
  await form.onsubmit({preventDefault(){}});
  assert.equal(page.calls.filter(call=>call.name==='save_my_training_personal_result').length,1);
  assert.equal(page.get('#personalSubmit').disabled,true);
  saveResolve({data:{status:'saved',result:{
    id:'p3',trained_on:'2026-11-22',exercise_id:EX_PASSES,exercise_name:'Passes',
    measurement_type:'success_attempts',successes:5,attempts:10,direct_faults:1,variant:'A',
    note:'Essai',version:1,created_at:'2026-11-22T10:00:00Z',updated_at:'2026-11-22T10:00:00Z',
    source:'personal',declared_by_player:true
  }}});
  await firstSubmit;
  assert.match(page.get('#trainingDetails').innerHTML,/data-personal-edit="p3"/);
  assert.equal(page.get('#personalStatus').textContent,'Résultat personnel enregistré.');

  const editButton=(page.get('#content')._lastButtons['[data-personal-edit]']||[]).find(button=>button.dataset.personalEdit==='p3');
  assert.ok(editButton);
  editButton.onclick();
  assert.match(page.get('#personalResultTitle').textContent||page.content.innerHTML,/Modifier un résultat personnel/);
  assert.match(page.content.innerHTML,/value="2026-11-22"/);
  assert.match(page.content.innerHTML,/id="personalNote"[^>]*>Essai<\/textarea>/);
  page.get('#personalSuccesses').value='6';
  page.get('#content')._lastButtons['[data-training-filter]']
    .find(button=>button.dataset.trainingFilter==='group').onclick();
  assert.match(page.content.innerHTML,/value="6"/);
  page.get('#content')._lastButtons['[data-training-filter]']
    .find(button=>button.dataset.trainingFilter==='all').onclick();
  saveResolve=null;
  const editForm=page.get('#personalResultForm');
  const editPromise=editForm.onsubmit({preventDefault(){}});
  const editCall=page.calls.filter(call=>call.name==='save_my_training_personal_result').at(-1);
  assert.equal(editCall.args.p_result_id,'p3');
  assert.equal(editCall.args.p_expected_version,1);
  assert.equal(editCall.args.p_successes,6);
  saveResolve({data:{status:'saved',result:{
    id:'p3',trained_on:'2026-11-22',exercise_id:EX_PASSES,exercise_name:'Passes',
    measurement_type:'success_attempts',successes:6,attempts:10,direct_faults:1,variant:'A',
    note:'Essai',version:2,created_at:'2026-11-22T10:00:00Z',updated_at:'2026-11-22T10:05:00Z',
    source:'personal',declared_by_player:true
  }}});
  await editPromise;
  assert.match(page.get('#trainingDetails').innerHTML,/6\/10/);

  const deleteButton=(page.get('#content')._lastButtons['[data-personal-delete]']||[]).find(button=>button.dataset.personalDelete==='p3');
  assert.ok(deleteButton);
  page.state.confirmResult=false;
  await deleteButton.onclick();
  assert.equal(page.calls.filter(call=>call.name==='delete_my_training_personal_result').length,0);
  assert.match(page.prompts[0],/Supprimer ce résultat personnel/);
  page.state.confirmResult=true;
  const deletePromise=deleteButton.onclick();
  const deleteCall=page.calls.find(call=>call.name==='delete_my_training_personal_result');
  assert.deepEqual({...deleteCall.args},{p_group_id:'g',p_result_id:'p3',p_expected_version:2});
  deleteResolve({data:{status:'deleted',id:'p3'}});
  await deletePromise;
  assert.doesNotMatch(page.get('#trainingDetails').innerHTML,/data-personal-edit="p3"/);
  assert.equal(page.get('#personalStatus').textContent,'Résultat personnel supprimé.');
});

test('vue entraineur : consultation, mention declare par le joueur et aucune action personnelle',async()=>{
  const page=await openPage({coach:true,search:'?group=g&player=p&view=training'});
  assert.deepEqual(page.errors,[]);
  const trainingCall=page.calls.find(call=>call.name==='get_player_training_stats');
  assert.deepEqual({...trainingCall.args},{p_group_id:'g',p_player_id:'p'});
  assert.doesNotMatch(page.content.innerHTML,/personalResultForm|Ajouter un résultat personnel/);
  assert.doesNotMatch(page.content.innerHTML,/data-personal-edit|data-personal-delete/);
  const details=page.get('#trainingDetails').innerHTML;
  assert.match(details,/Déclaré par le joueur/);
  const items=details.split('<li').slice(1);
  const personalItem=items.find(item=>item.includes('Entraînement personnel'));
  const officialItem=items.find(item=>item.includes('Entraînement officiel du groupe'));
  assert.ok(personalItem&&officialItem);
  assert.match(personalItem,/Déclaré par le joueur/);
  assert.doesNotMatch(officialItem,/Déclaré par le joueur/);
});

test('le bundle partage et les statistiques collectives ne mentionnent pas les resultats personnels',()=>{
  assert.match(html,/<link rel="stylesheet" href="css\/player-stats.css">[\s\S]*<link rel="stylesheet" href="css\/common.css">/);
  const css=fs.readFileSync(require.resolve('../css/player-stats.css'),'utf8');
  assert.match(css,/\.trainingFilters/);
  assert.match(css,/\.trainingPersonalEntry/);
  assert.match(css,/@media\(max-width:680px\)[\s\S]*\.trainingHistoryActions/);
  const statistics=fs.readFileSync(require.resolve('../js/shared/statistics.js'),'utf8');
  assert.doesNotMatch(statistics,/training_personal_results|personal_results/);
});

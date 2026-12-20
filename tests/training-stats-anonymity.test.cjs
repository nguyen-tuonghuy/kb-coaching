const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync(require.resolve('../js/shared/groups.js'),'utf8');
const read='get_training_stats_anonymity';
const write='set_training_stats_anonymity';

function setup(){
  const input={},status={},calls=[],prompts=[];
  const app={
    currentUser:{id:'coach'},groupState:{},
    $:id=>({'#groupTrainingStatsAnonymity':input,'#groupTrainingStatsAnonymityStatus':status})[id],
    db:{rpc:(name,args)=>new Promise(resolve=>calls.push({name,args,resolve}))}
  };
  const window={KinballCoach:{app},confirm:text=>{prompts.push(text);return window.accept;}};
  vm.runInNewContext(source,{window});
  function open(id){
    app.groupState.currentGroupId=id;
    return app.loadTrainingStatsAnonymity({id,name:'Groupe '+id});
  }
  return {app,input,status,calls,prompts,window,open};
}

test('Annulation sans écriture, confirmation explicite, puis réactivation sans confirmation',async()=>{
  const {input,calls,prompts,window,open}=setup();
  const load=open('A');
  assert.equal(input.disabled,true);
  assert.equal(calls[0].name,read);
  calls[0].resolve({data:true});
  await load;
  assert.equal(input.checked,true);
  input.checked=false;
  await input.onchange();
  assert.equal(input.checked,true);
  assert.equal(calls.length,1);
  assert.match(prompts[0],/Groupe A/);
  window.accept=true;
  input.checked=false;
  const save=input.onchange();
  assert.equal(input.disabled,true);
  await input.onchange();
  assert.equal(calls.length,2);
  assert.equal(calls[1].name,write);
  assert.deepEqual({...calls[1].args},{p_group_id:'A',p_anonymized:false});
  calls[1].resolve({data:false});
  await save;
  assert.equal(input.disabled,false);
  input.checked=true;
  const enable=input.onchange();
  assert.equal(prompts.length,2);
  assert.equal(calls[2].args.p_anonymized,true);
  calls[2].resolve({data:true});
  await enable;
  assert.equal(input.checked,true);
});

test('Les lectures tardives et changements de compte ne pilotent pas le groupe courant',async()=>{
  const {app,input,calls,open}=setup();
  const first=open('A'),second=open('B');
  calls[1].resolve({data:true});
  await second;
  calls[0].resolve({data:false});
  await first;
  assert.equal(input.checked,true);
  app.currentUser={id:'other'};
  input.checked=false;
  await input.onchange();
  assert.equal(calls.length,2);
});

test('Une réouverture attend une écriture du même groupe sans bloquer les autres groupes',async()=>{
  const {input,calls,open}=setup();
  const load=open('A');
  calls[0].resolve({data:false});
  await load;
  input.checked=true;
  const pending=input.onchange();
  const other=open('B');
  calls[2].resolve({data:false});
  await other;
  assert.equal(input.checked,false);
  const reopened=open('A');
  assert.equal(calls.length,3);
  calls[1].resolve({data:true});
  await pending;
  assert.equal(input.disabled,true);
  assert.equal(calls[3].args.p_group_id,'A');
  calls[3].resolve({data:true});
  await reopened;
  assert.equal(input.checked,true);
  assert.equal(input.disabled,false);
});

test('Un échec de lecture ou écriture ne présente pas un réglage non vérifié',async()=>{
  const {input,calls,status,open}=setup();
  const load=open('A');
  calls[0].resolve({error:{code:'42501'}});
  await load;
  assert.equal(input.disabled,true);
  assert.equal(input.indeterminate,true);
  assert.match(status.textContent,/indisponible/);
  const reload=open('A');
  calls[1].resolve({data:false});
  await reload;
  input.checked=true;
  const save=input.onchange();
  calls[2].resolve({error:{code:'42501'}});
  await save;
  assert.equal(input.disabled,true);
  assert.equal(input.indeterminate,true);
  assert.match(status.textContent,/non confirmé/);
});

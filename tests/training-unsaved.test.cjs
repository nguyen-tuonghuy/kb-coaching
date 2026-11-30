// Unsaved-work protection of the training session editor. Runs against the
// current page/scripts through the shared JSDOM harness. The store is an
// in-memory fake: the default one refuses every write (no Supabase at all), the
// writable one keeps writes in memory. Neither proves RLS or real persistence.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {loadPage,settle}=require('./helpers/page-harness.cjs');
const TacticalModel=require('../js/tactical-editor-model.js');
const root=path.resolve(__dirname,'..');

const GROUP_ID='g1';
const TEAM_NAME='Groupe Test';
const PLAYERS=[
  {id:'p1',display_name:'Ana Ruiz'},
  {id:'p2',display_name:'Bo Martin'}
];
const EXERCISE={
  id:'ex1',name:'Passage',category:'Attaque',category_id:'c1',copied_from_exercise_id:null,
  measurement_type:'success_attempts',description:'',objective:'',
  attack_instruction:'',defense_instruction:'',created_by:'u1',updated_by:null,active:true
};

function store({writable=false}={}){
  const tables={
    exercise_categories:[{id:'c1',name:'Attaque',slug:'attaque',active:true,is_native:true,is_dual_focus:false}],
    exercises:[{...EXERCISE}],
    user_profiles:[{user_id:'u1',first_name:'Lucas'}],
    teams:[{id:'t1',workspace_id:'w1',name:TEAM_NAME},{id:'t2',workspace_id:'w2',name:TEAM_NAME}],
    coaching_group_coaches:[{user_id:'u1',role:'coach',group:{id:GROUP_ID,name:TEAM_NAME,club:'KC',invite_code:'ABC'}}],
    coaching_group_players:PLAYERS.map((p,i)=>({
      player_id:p.id,group_id:GROUP_ID,active:true,preferred_role:i?'AP':'P',stats_access:'personal',
      player:{id:p.id,display_name:p.display_name}
    })),
    coaching_group_selections:[],
    training_attendance:[],
    training_exercise_occurrences:[],
    training_session_exercises:[],
    training_results:[],
    training_tactical_diagrams:[],
    training_sessions:[],
    training_session_leases:[],
    exercise_usage:{}
  };
  const mutations=[];
  let nextId=1;
  const clone=value=>JSON.parse(JSON.stringify(value));
  const client={
    from(table){
      const filters=[];let mode='select',values,single=false,columns='';
      const query=new Proxy({}, {get(_,method){
        if(method==='then')return async(resolve,reject)=>{
          try{
            mutations.push({table,mode,values:clone(values??null)});
            if(['insert','update','delete','upsert'].includes(mode)&&!writable){
              // No test may reach a real write.
              resolve({data:null,error:{message:`store refuses ${mode} on ${table}`}});
              return;
            }
            if(!Object.hasOwn(tables,table))throw new Error('Unexpected fixture table '+table);
            if(mode==='insert'){
              const rows=(Array.isArray(values)?values:[values]).map(v=>({id:v.id||`${table}-${nextId++}`,...v}));
              tables[table].push(...rows);
              resolve({data:clone(single?rows[0]:rows),error:null});
              return;
            }
            const rows=tables[table].filter(row=>filters.every(f=>f(row)));
            if(mode==='delete'){
              const keep=tables[table].filter(row=>!rows.includes(row));
              tables[table]=keep;
              resolve({data:null,error:null});
              return;
            }
            if(mode==='update')rows.forEach(row=>Object.assign(row,values));
            const projected=table==='training_results'&&columns.includes('training_sessions!inner')
              ?rows.map(row=>({...row,session:{version:tables.training_sessions.find(s=>s.id===row.session_id)?.version}})):rows;
            resolve({data:clone(single?projected[0]||null:projected),error:null});
          }catch(e){reject(e)}
        };
        return (...args)=>{
          if(method==='select')columns=args[0];
          if(method==='eq')filters.push(row=>row[args[0]]===args[1]);
          if(method==='in')filters.push(row=>args[1].includes(row[args[0]]));
          if(method==='single'||method==='maybeSingle')single=true;
          if(['insert','update','delete','upsert'].includes(method)){mode=method;values=args[0];single=false}
          return query;
        };
      }});
      return query;
    },
    rpc:async(name,params)=>{
      mutations.push({table:'rpc',mode:name,values:clone(params??null)});
      if(!writable)return {data:null,error:{message:'store refuses rpc '+name}};
      const req=(name==='save_training_session_with_attendance_choices'?params.p_save:params)||{};
      if(name==='get_training_group_transfer_blocker')return {data:null,error:null};
      if(name==='acquire_training_session_lease'){
        const current=tables.training_session_leases.find(row=>row.session_id===req.p_session_id);
        if(current)return {data:[{status:'held',holder_user_id:current.user_id,holder_name:'Lucas',lease_token:null,expires_at:current.expires_at}],error:null};
        const token=`lease-${nextId++}`,expiresAt='2026-03-04T10:01:30.000Z';
        tables.training_session_leases.push({session_id:req.p_session_id,user_id:'u1',instance_id:req.p_instance_id,lease_token:token,expires_at:expiresAt});
        return {data:[{status:'acquired',holder_user_id:'u1',holder_name:'Lucas',lease_token:token,expires_at:expiresAt}],error:null};
      }
      if(name==='renew_training_session_lease'){
        const current=tables.training_session_leases.find(row=>row.session_id===req.p_session_id&&row.user_id==='u1'&&row.instance_id===req.p_instance_id&&row.lease_token===req.p_lease_token);
        return {data:[{status:current?'renewed':'lost',expires_at:current?current.expires_at:null}],error:null};
      }
      if(name==='get_training_session_lease'){
        const current=tables.training_session_leases.find(row=>row.session_id===req.p_session_id);
        return {data:[current?{status:'held',holder_user_id:current.user_id,holder_name:'Lucas',expires_at:current.expires_at}:{status:'free',holder_user_id:null,holder_name:null,expires_at:null}],error:null};
      }
      if(name==='release_training_session_lease'){
        const index=tables.training_session_leases.findIndex(row=>row.session_id===req.p_session_id&&row.user_id==='u1'&&row.instance_id===req.p_instance_id&&row.lease_token===req.p_lease_token);
        if(index<0)return {data:false,error:null};tables.training_session_leases.splice(index,1);return {data:true,error:null};
      }
      if(name==='delete_training_session_with_lease'){
        const valid=tables.training_session_leases.some(row=>row.session_id===req.p_session_id&&row.user_id==='u1'&&row.instance_id===req.p_instance_id&&row.lease_token===req.p_lease_token);
        if(!valid)return {data:null,error:{code:'55000',message:'Bail d édition absent'}};
        tables.training_sessions=tables.training_sessions.filter(row=>row.id!==req.p_session_id);
        tables.training_session_leases=tables.training_session_leases.filter(row=>row.session_id!==req.p_session_id);
        return {data:true,error:null};
      }
      if(name==='get_exercise_usage'){
        const usage=(tables.exercise_usage||{})[req.p_exercise_id]||{used:false,has_results:false,has_history:false};
        return {data:usage,error:null};
      }
      if(name==='get_training_player_collection_details')return {data:[],error:null};
      if(name==='save_training_tactical_diagram'){
        const validLease=tables.training_session_leases.some(lease=>lease.session_id===req.p_session_id&&lease.user_id==='u1'&&lease.instance_id===req.p_editor_instance_id&&lease.lease_token===req.p_lease_token);
        if(!validLease)return {data:null,error:{code:'55000',message:'Bail d édition absent'}};
        const occurrence=tables.training_exercise_occurrences.find(row=>row.session_id===req.p_session_id&&row.id===req.p_occurrence_id&&row.active);
        if(!occurrence)return {data:null,error:{code:'23503',message:'Occurrence active introuvable'}};
        if(req.p_diagram_id){
          const row=tables.training_tactical_diagrams.find(item=>item.id===req.p_diagram_id&&item.session_id===req.p_session_id&&item.occurrence_id===req.p_occurrence_id);
          if(!row)return {data:null,error:{message:'Schéma tactique introuvable'}};
          if(req.p_expected_version!==row.version)return {data:[{status:'conflict',diagram_id:req.p_diagram_id,version:null,updated_at:row.updated_at,remote_version:row.version}],error:null};
          row.document=clone(req.p_document);row.position=req.p_position;row.version+=1;row.updated_at=`2026-03-04T11:00:00.${nextId++}Z`;
          return {data:[{status:'saved',diagram_id:row.id,version:row.version,updated_at:row.updated_at,remote_version:null}],error:null};
        }
        const row={id:`diagram-${nextId++}`,session_id:req.p_session_id,occurrence_id:req.p_occurrence_id,
          document:clone(req.p_document),position:req.p_position,version:1,updated_at:`2026-03-04T11:00:00.${nextId++}Z`};
        tables.training_tactical_diagrams.push(row);
        return {data:[{status:'saved',diagram_id:row.id,version:row.version,updated_at:row.updated_at,remote_version:null}],error:null};
      }
      if(name==='delete_training_tactical_diagram'){
        const validLease=tables.training_session_leases.some(lease=>lease.session_id===req.p_session_id&&lease.user_id==='u1'&&lease.instance_id===req.p_editor_instance_id&&lease.lease_token===req.p_lease_token);
        if(!validLease)return {data:null,error:{code:'55000',message:'Bail d édition absent'}};
        const index=tables.training_tactical_diagrams.findIndex(item=>item.id===req.p_diagram_id&&item.session_id===req.p_session_id);
        if(index<0)return {data:null,error:{message:'Schéma tactique introuvable'}};
        if(req.p_expected_version!==tables.training_tactical_diagrams[index].version)return {data:null,error:{code:'40001',message:'Conflit de version du schéma tactique'}};
        tables.training_tactical_diagrams.splice(index,1);return {data:true,error:null};
      }
      if(name!=='save_training_session_with_attendance_choices')throw new Error('Unexpected rpc '+name);
      if(!req.p_group_id)return {data:null,error:{message:'Groupe requis'}};
      if(!req.p_team_id)return {data:null,error:{message:'Équipe requise'}};
      const stamp='2026-03-04T10:00:00.'+String(nextId).padStart(3,'0')+'Z';
      // Remplacement complet des enfants, comme la RPC transactionnelle : résultats,
      // présences et plan sont réécrits pour la séance ciblée uniquement.
      const writeChildren=id=>{
        const wantedOccurrences=new Set((req.p_occurrences||[]).map(row=>row.id));
        tables.training_exercise_occurrences.forEach(row=>{if(row.session_id===id&&!wantedOccurrences.has(row.id))row.active=false});
        (req.p_occurrences||[]).forEach(row=>{
          const current=tables.training_exercise_occurrences.find(item=>item.session_id===id&&item.id===row.id);
          const value={...row,session_id:id,active:true};
          if(current)Object.assign(current,value);else tables.training_exercise_occurrences.push(value);
        });
        tables.training_attendance=(tables.training_attendance||[]).filter(row=>row.session_id!==id)
          .concat((req.p_attendance||[]).map(row=>({session_id:id,player_id:row.player_id,present:!!row.present})));
        const occurrencesByStatsPosition=new Map((req.p_occurrences||[]).filter(row=>row.stats_position!=null).map(row=>[row.stats_position,row.id]));
        tables.training_session_exercises=(tables.training_session_exercises||[]).filter(row=>row.session_id!==id)
          .concat((req.p_exercises||[]).map(row=>({session_id:id,exercise_id:row.exercise_id,position:row.position,
            variant:row.variant??null,target:row.target??null,focus:row.focus??null,
            occurrence_id:occurrencesByStatsPosition.get(row.position)||null,exercise:EXERCISE})));
        for(const row of req.p_results||[]){
          const prior=tables.training_results.find(item=>item.session_id===id&&item.variant==null&&item.player_id===row.player_id
            &&(item.occurrence_id===row.occurrence_id||(!item.occurrence_id&&item.exercise_id===row.exercise_id)));
          if(row.delete_result){
            tables.training_results=tables.training_results.filter(item=>item!==prior);
            continue;
          }
          const value={session_id:id,occurrence_id:row.occurrence_id,exercise_id:row.exercise_id,player_id:row.player_id,
            successes:row.successes??null,attempts:row.attempts??null,direct_faults:Object.hasOwn(row,'direct_faults')?row.direct_faults:prior?.direct_faults??null,
            numeric_value:row.numeric_value??null,note:row.note??null,variant:null};
          if(prior){
            if(Object.keys(value).some(key=>prior[key]!==value[key])){
              Object.assign(prior,value,{id:prior.id||`result-${nextId++}`,result_version:(prior.result_version||0)+1});
            }
          }else tables.training_results.push({...value,id:`result-${nextId++}`,result_version:1});
        }
      };
      if(!req.p_session_id){
        const teamInWorkspace=tables.teams.some(team=>team.id===req.p_team_id&&team.workspace_id===req.p_workspace_id);
        if(!teamInWorkspace)return {data:null,error:{message:'Équipe hors du workspace'}};
        const id='srv-'+(nextId++);
        tables.training_sessions.push({id,workspace_id:req.p_workspace_id,group_id:req.p_group_id,team_id:req.p_team_id,
          trained_on:req.p_trained_on||'2026-03-04',label:req.p_label,theme:req.p_theme,duration_minutes:req.p_duration_minutes,
          notes:req.p_notes,version:1,updated_at:stamp});
        const token=`lease-${nextId++}`,expiresAt='2026-03-04T10:01:30.000Z';
        tables.training_session_leases.push({session_id:id,user_id:'u1',instance_id:req.p_editor_instance_id,lease_token:token,expires_at:expiresAt});
        writeChildren(id);
        return {data:[{status:'saved',session_id:id,version:1,updated_at:stamp,remote_version:null,lease_token:token,lease_expires_at:expiresAt}],error:null};
      }
      const row=tables.training_sessions.find(session=>session.id===req.p_session_id);
      if(!row)return {data:null,error:{message:'Séance introuvable'}};
      const validLease=tables.training_session_leases.some(lease=>lease.session_id===req.p_session_id&&lease.user_id==='u1'&&lease.instance_id===req.p_editor_instance_id&&lease.lease_token===req.p_lease_token);
      if(!validLease)return {data:null,error:{code:'55000',message:'Bail d édition absent'}};
      const teamInWorkspace=tables.teams.some(team=>team.id===req.p_team_id&&team.workspace_id===row.workspace_id);
      if(!teamInWorkspace)return {data:null,error:{message:'Équipe hors du workspace de la séance'}};
      if(req.p_force!==true&&req.p_expected_version!==row.version){
        return {data:[{status:'conflict',session_id:null,version:null,updated_at:row.updated_at,remote_version:row.version}],error:null};
      }
      for(const item of req.p_results||[]){
        const prior=tables.training_results.find(value=>value.session_id===row.id&&value.variant==null
          &&value.occurrence_id===item.occurrence_id&&value.player_id===item.player_id);
        if((prior?.id??null)!==(item.expected_result_id??null)||(prior?.result_version??null)!==(item.expected_result_version??null)){
          return {data:null,error:{code:'40001',message:'Un résultat a changé'}};
        }
      }
      Object.assign(row,{group_id:req.p_group_id,team_id:req.p_team_id,trained_on:req.p_trained_on||row.trained_on,
        label:req.p_label,theme:req.p_theme,duration_minutes:req.p_duration_minutes,notes:req.p_notes});
      row.version=Number(row.version||0)+1;row.updated_at=stamp;
      writeChildren(row.id);
      return {data:[{status:'saved',session_id:row.id,version:row.version,updated_at:row.updated_at,remote_version:null,lease_token:req.p_lease_token,lease_expires_at:null}],error:null};
    },
    auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}
  };
  return {client,tables,mutations};
}

async function boot(ui){
  const app=ui.page.w.KinballCoach.app;
  app.currentUser={id:'u1'};
  app.state.workspaceId='w1';
  return app;
}

async function openNewSession(ui){
  const app=await boot(ui);
  await app.startNewTraining();
  await settle();
  return app;
}

// Plan fixture shaped exactly like a saved one: one timed block, one draft.
function planFixture(){
  return [
    {start:'13:30',duration:10,track:'both',title:'Bloc A',details:'detail A',attention:'',
      sourceType:'free',exerciseId:null,collectStats:false,focus:null,draft:false},
    {start:'',duration:0,track:'both',title:'Brouillon',details:'',attention:'',
      sourceType:'free',exerciseId:null,collectStats:false,focus:null,draft:true}
  ];
}

async function openExistingSession(ui){
  const app=await boot(ui);
  await app.startNewTraining();
  const notes=app.packTrainingNotes('Observations de la seance',planFixture());
  app.trainingState.recentSessions=[{
    id:'s1',trained_on:'2026-03-04',group_id:GROUP_ID,theme:'Theme existing',
    label:'Theme existing',duration_minutes:60,notes,version:1,updated_at:'2026-03-04T10:00:00Z',
    workspace_id:'w1',team_id:'t1'
  }];
  const tables=ui.tablesRef;
  tables.training_sessions=[{
    id:'s1',trained_on:'2026-03-04',group_id:GROUP_ID,theme:'Theme existing',
    label:'Theme existing',duration_minutes:60,notes,version:1,updated_at:'2026-03-04T10:00:00Z',
    workspace_id:'w1',team_id:'t1'
  }];
  tables.training_attendance=[{session_id:'s1',player_id:'p1',present:true}];
  tables.training_session_exercises=[{session_id:'s1',position:1,variant:null,target:null,focus:null,exercise:EXERCISE}];
  tables.training_results=[{session_id:'s1',exercise_id:'ex1',player_id:'p1',successes:4,attempts:6,numeric_value:null,note:'bon'}];
  await app.editTrainingSessionById('s1');
  await settle();
  return app;
}

async function openDuplicatedSession(ui){
  const app=await boot(ui);
  await app.startNewTraining();
  const notes=app.packTrainingNotes('Observations de la seance',planFixture());
  app.trainingState.recentSessions=[{
    id:'s1',trained_on:'2026-03-04',group_id:GROUP_ID,theme:'Theme existing',
    label:'Theme existing',duration_minutes:60,notes,version:1,updated_at:'2026-03-04T10:00:00Z',
    workspace_id:'w1',team_id:'t1'
  }];
  const tables=ui.tablesRef;
  tables.training_attendance=[{session_id:'s1',player_id:'p1',present:true}];
  tables.training_session_exercises=[{session_id:'s1',position:1,variant:null,target:null,focus:null,exercise:EXERCISE}];
  await app.duplicateTrainingSessionById('s1');
  await settle();
  return app;
}

async function open(ui,{existing=false,duplicated=false}={}){
  const {client,tables,mutations}=store({writable:true});
  ui.tablesRef=tables;ui.mutationsRef=mutations;
  ui.page=await loadPage('training',{client});
  if(existing)return openExistingSession(ui);
  if(duplicated)return openDuplicatedSession(ui);
  return openNewSession(ui);
}

async function runAutosave(ui){
  const timers=[...ui.page.timers.entries()].filter(([,timer])=>timer.kind==='timeout'&&timer.delay===750);
  for(const [id,timer] of timers){ui.page.timers.delete(id);timer.callback()}
  await settle();
}

function runTacticalThumbnailRenders(ui){
  const timers=[...ui.page.timers.entries()].filter(([,timer])=>timer.kind==='timeout'&&timer.delay===0);
  for(const [id,timer] of timers){ui.page.timers.delete(id);timer.callback()}
}

function serializedDraft(app){
  const identity=app.trainingDraftIdentity();
  const raw=app.trainingLocalState.store.read(identity);
  assert.equal(raw.ok,true);
  return JSON.parse(JSON.stringify(raw.record));
}

function attachTacticalEditor(ui,app,occurrenceId,document=TacticalModel.createDocument('Schéma test')){
  if(!ui.tablesRef.training_exercise_occurrences.some(row=>row.id===occurrenceId)){
    ui.tablesRef.training_exercise_occurrences.push({id:occurrenceId,session_id:'s1',active:true});
  }
  app.trainingState.persistedOccurrenceIds.add(occurrenceId);
  app.trainingTacticalState.occurrenceId=occurrenceId;
  const editor={
    document:TacticalModel.clone(document),dirty:true,
    root:{ownerDocument:{defaultView:{KinballTacticalModel:TacticalModel}}},
    getDiagram(){return TacticalModel.clone(this.document)},
    loadDiagram(next,{clean=false}={}){this.document=TacticalModel.clone(next);this.dirty=!clean;return this.getDiagram()},
    discardChanges(){this.dirty=false;return true}
  };
  app.trainingTacticalState.editor=editor;
  return editor;
}

test('snapshot is deterministic and ignores presentation-only state',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const first=app.trainingSessionSnapshot();
  assert.ok(JSON.parse(first).plan.length,'fixture plan is loaded');
  assert.equal(JSON.parse(first).results[0].playerId,'p1');
  // Block/occurrence ids are canonical and persisted: they must never look like an
  // edit and are no longer regenerated at load. Only presentation-only state (expanded
  // cards, organizer mode, regenerated local/draft keys) may differ.
  app.trainingState.planBlocks.forEach(b=>{b.expanded=true});
  const remapped={};
  app.trainingState.sessionExercises.forEach(ex=>{
    const oldKey=ex.localKey;
    ex.localKey='regenerated-key';
    for(const [key,draft] of Object.entries(app.trainingState.resultDraft)){
      if(key.startsWith(oldKey+'__'))remapped[ex.localKey+key.slice(oldKey.length)]=draft;
    }
  });
  app.trainingState.resultDraft=remapped;
  app.trainingState.sessionExercises.forEach(ex=>{ex.expanded=true});
  app.renderTrainingExerciseCards();
  app.renderTrainingPlan();
  app.trainingState.planOrganizerMode=true;
  app.trainingState.planOrganizerSelectedId='regenerated-id';
  assert.equal(app.trainingSessionSnapshot(),first);
});

test('new session just opened is not dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  assert.equal(app.trainingSessionIsDirty(),false);
});

test('existing session just opened is not dirty despite regenerated ids',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  assert.equal(app.trainingState.planBlocks.length,2);
  assert.ok(app.trainingState.sessionExercises.every(ex=>ex.localKey),'local keys are regenerated at load');
  assert.equal(app.trainingSessionIsDirty(),false);
});

test('duplicated session starts clean and becomes dirty after an edit',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{duplicated:true});
  assert.equal(app.trainingState.currentSessionId,null);
  assert.equal(app.trainingSessionIsDirty(),false);
  ui.page.$('#trainingTheme').value='Copie modifiée';
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('editing a simple field makes the session dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingTheme').value='Mon theme';
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('editing the plan start time makes the session dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingPlanStart').value='18:00';
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('adding a plan block makes the session dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  app.addTrainingPlanBlock({duration:10,track:'both',title:'Bloc'});
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('moving a plan block makes the session dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const [first,second]=app.trainingState.planBlocks;
  app.moveTrainingPlanBlock(second.id,-1);
  // Joined: arrays built inside the JSDOM realm fail deepStrictEqual prototypes.
  assert.equal(app.trainingState.planBlocks.map(b=>b.id).join(','),[second.id,first.id].join(','));
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('removing a session exercise makes the session dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const [ex]=app.trainingState.sessionExercises;
  app.removeSessionExercise(ex.localKey);
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('changing attendance makes the session dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingAttendance input[value="p2"]').checked=false;
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('editing a result makes the session dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.page.$('.tr-success').value='7';
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('restoring the initial value clears the dirty flag',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingTheme').value='Mon theme';
  assert.equal(app.trainingSessionIsDirty(),true);
  ui.page.$('#trainingTheme').value='';
  assert.equal(app.trainingSessionIsDirty(),false);
});

test('choosing stay keeps the session and its edits',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  // Unsyncable session: leaving asks the coach, so « Rester » can be exercised.
  ui.page.$('#trainingGroup').value='';
  ui.page.$('#trainingTheme').value='Mon theme';
  ui.page.$('#cancelTraining').click();
  await settle();
  const pending=app.confirmTrainingSessionLeave();
  await settle();
  ui.page.$('#trainingUnsavedStay').click();
  assert.equal(await pending,false);
  assert.equal(ui.page.$('#trainingTheme').value,'Mon theme');
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),false);
  assert.equal(app.trainingSessionIsDirty(),true,'staying keeps the session dirty');
});

test('choosing to quit discards the edits and leaves the editor',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  // An incomplete session cannot be synchronised: leaving must ask explicitly
  // instead of silently saving.
  ui.page.$('#trainingGroup').value='';
  ui.page.$('#trainingTheme').value='Mon theme';
  ui.page.$('#cancelTraining').click();
  await settle();
  assert.equal(ui.page.$('#trainingUnsavedPopup').classList.contains('hidden'),false);
  ui.page.$('#trainingUnsavedDiscard').click();
  await settle();
  await settle();
  assert.equal(ui.page.$('#trainingUnsavedPopup').classList.contains('hidden'),true);
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true,
    'the replayed navigation must not reopen the dialog');
  assert.equal(app.trainingSessionIsDirty(),false);
  assert.equal(app.trainingLocalState.draftId,null,'discard cancels pending local recreation');
});

test('leaving an unsyncable session can preserve the local draft without marking it as cloud-saved',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingGroup').value='';
  ui.page.$('#trainingTheme').value='À reprendre';
  ui.page.$('#trainingTheme').dispatchEvent(new ui.page.w.Event('input',{bubbles:true}));
  ui.page.$('#cancelTraining').click();await settle();
  ui.page.$('#trainingUnsavedKeep').click();await settle();await settle();
  const records=app.trainingLocalState.store.list({userId:'u1',workspaceId:'w1'}).records;
  assert.equal(records.length,1);assert.equal(records[0].document.fields.theme,'À reprendre');
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true);
});

test('leaving an untouched session never opens the dialog',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#cancelTraining').click();
  await settle();
  assert.equal(ui.page.$('#trainingUnsavedPopup').classList.contains('hidden'),true);
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true);
});

test('Escape and the close button keep the session',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingTheme').value='Mon theme';
  const viaEscape=app.confirmTrainingSessionLeave();
  await settle();
  ui.page.w.document.dispatchEvent(new ui.page.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(await viaEscape,false);
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),false);

  const viaClose=app.confirmTrainingSessionLeave();
  await settle();
  ui.page.$('#closeTrainingUnsaved').click();
  assert.equal(await viaClose,false);
  assert.equal(ui.page.$('#trainingTheme').value,'Mon theme');
});

test('a successful save clears the dirty flag, a later edit sets it again',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingTheme').value='Mon theme';
  assert.equal(app.trainingSessionIsDirty(),true);
  await app.saveTrainingSession();
  await settle();
  assert.match(ui.page.$('#trainingCloudStatus').textContent,/enregistrée/);
  assert.equal(app.trainingSessionIsDirty(),false,'a successful save refreshes the baseline');
  ui.page.$('#trainingTheme').value='Autre theme';
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('the single finish button saves and leaves without opening the leave dialog',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const finish=ui.page.$('#cancelTraining');
  assert.equal(finish.textContent,'Terminer l’édition');
  ui.page.$('#trainingTheme').value='Mon theme';
  finish.click();
  await settle();
  await settle();
  assert.match(ui.page.$('#trainingCloudStatus').textContent,/enregistrée/);
  assert.equal(ui.page.$('#trainingUnsavedPopup').classList.contains('hidden'),true,'a saveable session never shows the leave dialog');
  assert.equal(app.trainingSessionIsDirty(),false);
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true,'the editor closes after saving');
  assert.equal(rpcCalls(ui).length,1,'the finish saves exactly once');
});

test('concurrent save requests share a single submission',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingTheme').value='Mon theme';
  await Promise.all([app.saveTrainingSession(),app.saveTrainingSession(),app.saveTrainingSession()]);
  await settle();
  const saves=ui.tablesRef.training_sessions.filter(session=>session.theme==='Mon theme');
  assert.equal(saves.length,1);
  assert.equal(rpcCalls(ui).length,1,'the in-flight promise is reused');
  assert.equal(app.trainingSaveInFlight,false);
});

test('a refused save keeps the session dirty',async t=>{
  const {client,tables,mutations}=store({writable:false});
  const page=await loadPage('training',{client});t.after(()=>page.close());
  const app=await boot({page});
  await app.startNewTraining();
  await settle();
  page.$('#trainingTheme').value='Mon theme';
  await app.saveTrainingSession();
  await settle();
  assert.ok(mutations.some(m=>m.table==='rpc'&&m.mode==='save_training_session_with_attendance_choices'),'the write was attempted');
  assert.equal(tables.training_sessions.length,0);
  assert.match(page.$('#trainingCloudStatus').textContent,/refuses rpc/);
  assert.equal(app.trainingSessionIsDirty(),true,'a refused save must not clear the baseline');
});

test('beforeunload is guarded only while dirty',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const clean=new ui.page.w.Event('beforeunload',{cancelable:true});
  ui.page.w.dispatchEvent(clean);
  assert.equal(clean.defaultPrevented,false);
  ui.page.$('#trainingTheme').value='Mon theme';
  const dirty=new ui.page.w.Event('beforeunload',{cancelable:true});
  ui.page.w.dispatchEvent(dirty);
  assert.equal(dirty.defaultPrevented,true);
});

test('local draft restores three complete blocks, a long note and a drafted block after reload',async t=>{
  const first={};const second={};t.after(()=>first.page?.close());t.after(()=>second.page?.close());
  const app=await open(first);
  app.addTrainingPlanBlock({title:'Bloc 1',details:'Consigne 1',attention:'Attention 1',duration:12,track:'court1'});
  app.addTrainingPlanBlock({title:'Bloc 2',details:'Consigne 2',attention:'Attention 2',duration:18,track:'court2'});
  app.addTrainingPlanBlock({title:'Bloc 3',details:'Consigne 3',attention:'Attention 3',duration:20,track:'both'});
  const longNote=Array.from({length:80},(_,index)=>`Ligne ${index} avec accents et ponctuation.`).join('\n');
  first.page.$('#trainingNotes').value=longNote;
  first.page.$('#trainingNotes').dispatchEvent(new first.page.w.Event('input',{bubbles:true}));
  app.sendTrainingPlanBlockToDraft(app.trainingState.planBlocks[1].id);
  await runAutosave(first);
  const record=serializedDraft(app);

  const restored=await open(second);
  await restored.restoreTrainingDraftRecord(record);
  assert.equal(restored.trainingState.planBlocks.length,3);
  assert.equal(restored.trainingState.planBlocks.map(block=>block.title).join(','),'Bloc 1,Bloc 2,Bloc 3');
  assert.equal(restored.trainingState.planBlocks[1].draft,true);
  assert.equal(second.page.$('#trainingPlanDraft').textContent.includes('Bloc 2'),true);
  assert.equal(second.page.$('#trainingNotes').value,longNote);
});

test('local restoration preserves attendance and exact result values',async t=>{
  const first={};const second={};t.after(()=>first.page?.close());t.after(()=>second.page?.close());
  const app=await open(first,{existing:true});
  first.page.$('.tr-success').value='9';first.page.$('.tr-attempts').value='11';first.page.$('.tr-note').value='Note résultat exacte\nDeuxième ligne';
  first.page.$('.tr-direct-faults').value='2';
  first.page.$('.tr-note').dispatchEvent(new first.page.w.Event('input',{bubbles:true}));
  first.page.$('#trainingAttendance input[value="p2"]').checked=true;
  app.persistTrainingLocalDraft();const record=serializedDraft(app);

  const restored=await open(second,{existing:true});
  restored.beginTrainingLocalDraft({draftId:record.draftId,revision:record.revision,baseUpdatedAt:record.baseUpdatedAt});
  await restored.applyTrainingEditorDocument(record.document);
  assert.equal(second.page.$('#trainingAttendance input[value="p2"]').checked,true);
  assert.equal(second.page.$('.tr-success').value,'9');
  assert.equal(second.page.$('.tr-attempts').value,'11');
  assert.equal(second.page.$('.tr-direct-faults').value,'2');
  assert.equal(second.page.$('.tr-note').value,'Note résultat exacte\nDeuxième ligne');
});

test('direct faults validate before cloud autosave and reload as zero',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const field=ui.page.$('.tr-direct-faults');
  assert.equal(field.value,'','a historical result starts blank');
  const edit=value=>{field.value=value;field.dispatchEvent(new ui.page.w.Event('input',{bubbles:true}))};
  edit('3');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,0);
  assert.match(ui.page.$('#trainingCloudStatus').textContent,/dépasser les tentatives/);
  edit('0');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).at(-1).values.p_results[0].direct_faults,0);
  assert.equal(ui.tablesRef.training_results[0].direct_faults,0);
  await app.editTrainingSessionById('s1',{skipRecovery:true});
  assert.equal(ui.page.$('.tr-direct-faults').value,'0');
  const olderDraft=app.trainingEditorDocument();
  delete olderDraft.resultMeta;
  for(const result of Object.values(olderDraft.resultDraft))delete result.directFaults;
  await app.applyTrainingEditorDocument(olderDraft,{loadPlayers:false,reuseResultMeta:true});
  assert.equal(ui.page.$('.tr-direct-faults').value,'0','a pre-feature draft cannot reset the recorded count');
});

test('a synchronized checkpoint can restore faults using the result versions acknowledged by its own saves',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const fault=()=>ui.page.$('.tr-direct-faults');
  fault().value='0';
  await app.saveTrainingSession();
  const read=()=>ui.tablesRef.training_results.find(row=>row.player_id==='p1');
  const identity=app.trainingDraftIdentity();
  const initialVersion=read().result_version;
  assert.equal(app.checkpointTrainingLocalDraft('Avant correction').ok,true);
  fault().value='2';
  await app.saveTrainingSession();
  const updatedVersion=read().result_version;
  assert.equal(updatedVersion,initialVersion+1);
  assert.equal(app.trainingLocalState.store.read(identity).record.synchronized,true);
  assert.equal(app.trainingLocalState.store.list(identity).records.length,0);
  await app.editTrainingSessionById('s1',{skipRecovery:true});
  app.openTrainingLocalHistory();
  ui.page.$('#trainingRecoveryBody [data-restore]').click();
  await settle();
  assert.equal(fault().value,'0');
  await app.saveTrainingSession();
  const request=rpcCalls(ui).at(-1).values;
  assert.equal(request.p_force,false);
  assert.equal(request.p_results[0].expected_result_version,updatedVersion);
  assert.equal(read().direct_faults,0);
  assert.equal(read().result_version,updatedVersion+1);
});

test('undoing a cleared plan after cloud autosave uses the acknowledged result versions',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const fault=()=>ui.page.$('.tr-direct-faults');
  fault().value='0';
  await app.saveTrainingSession();
  const read=()=>ui.tablesRef.training_results.find(row=>row.player_id==='p1');
  const initialVersion=read().result_version;
  const initialBlocks=app.trainingState.planBlocks.length;
  assert.ok(initialBlocks>0);
  fault().value='1';
  ui.page.w.confirm=()=>true;
  ui.page.$('#clearTrainingPlan').click();
  assert.equal(app.trainingState.planBlocks.length,0);
  await runCloudAutosave(ui);
  const updatedVersion=read().result_version;
  assert.equal(updatedVersion,initialVersion+1);
  ui.page.$('#undoTrainingAction').click();
  assert.equal(app.trainingState.planBlocks.length,initialBlocks);
  assert.equal(fault().value,'1');
  await app.saveTrainingSession();
  const request=rpcCalls(ui).at(-1).values;
  assert.equal(request.p_force,false);
  assert.equal(app.trainingCloudState.conflict,null,'undo must not trigger a 40001 result conflict');
  assert.equal(request.p_results[0].expected_result_version,updatedVersion);
});

test('a newer cloud result blocks recovery or retry without discarding the draft or checkpoint',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const fault=()=>ui.page.$('.tr-direct-faults');
  fault().value='0';
  await app.saveTrainingSession();
  app.checkpointTrainingLocalDraft('Avant correction');
  fault().value='1';
  await app.saveTrainingSession();
  const identity=app.trainingDraftIdentity();
  const official=ui.tablesRef.training_results.find(row=>row.player_id==='p1');
  const session=ui.tablesRef.training_sessions[0];
  // An external result change after this editor read its optimistic token.
  official.direct_faults=2;
  official.result_version+=1;
  app.openTrainingLocalHistory();
  ui.page.$('#trainingRecoveryBody [data-restore]').click();
  await settle();
  assert.equal(fault().value,'0');
  await app.saveTrainingSession();
  assert.equal(rpcCalls(ui).at(-1).values.p_force,false);
  assert.equal(official.direct_faults,2);
  assert.equal(app.trainingCloudState.conflict.resultConflict,true);
  assert.equal(recoveryButton(ui,'Écraser avec ma version'),undefined);
  const pending=app.trainingLocalState.store.read(identity).record;
  assert.equal(Object.values(pending.document.resultDraft)[0].directFaults,'0');
  assert.ok(pending.history.some(entry=>entry.retained));
  const calls=rpcCalls(ui).length;
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,calls);
  session.version+=1;
  session.updated_at='2026-03-04T12:00:00Z';
  await app.restoreTrainingDraftRecord(pending);
  assert.match(ui.page.$('#trainingRecoveryTitle').textContent,/Deux versions/);
  await app.restoreTrainingDraftRecord(pending,{acceptConflict:true});
  await app.saveTrainingSession();
  assert.equal(rpcCalls(ui).at(-1).values.p_expected_version,pending.baseVersion);
  assert.equal(official.direct_faults,2);
});

test('a stale checkpoint can open as an independent copy and preserve pending edits to the original',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const fault=()=>ui.page.$('.tr-direct-faults');
  fault().value='0';
  await app.saveTrainingSession();
  assert.equal(app.checkpointTrainingLocalDraft('Avant correction').ok,true);
  fault().value='1';
  await app.saveTrainingSession();
  const original=app.trainingDraftIdentity();
  const originalOccurrence=app.trainingState.sessionExercises[0].occurrenceId;
  const session=ui.tablesRef.training_sessions.find(row=>row.id==='s1');
  const official=ui.tablesRef.training_results.find(row=>row.session_id==='s1'&&row.player_id==='p1');
  session.version+=1;
  official.direct_faults=2;
  official.result_version+=1;
  const theme=ui.page.$('#trainingTheme');
  theme.value='Modification locale de la séance originale';
  theme.dispatchEvent(new ui.page.w.Event('input',{bubbles:true}));
  assert.ok(app.trainingCloudState.timer);

  const calls=rpcCalls(ui).length;
  app.openTrainingLocalHistory();
  const copy=ui.page.$('#trainingRecoveryBody [data-restore-copy]');
  assert.ok(copy.classList.contains('hidden'));
  ui.page.$('#trainingRecoveryBody [data-restore]').click();
  await settle();
  assert.match(ui.page.$('#trainingRecoveryStatus').textContent,/autre version cloud/);
  assert.equal(fault().value,'1');
  assert.equal(copy.classList.contains('hidden'),false);
  copy.click();
  await settle();
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,calls);
  assert.equal(app.trainingState.currentSessionId,null);
  assert.notEqual(app.trainingDraftIdentity().draftId,original.draftId);
  assert.notEqual(app.trainingState.sessionExercises[0].occurrenceId,originalOccurrence);
  assert.equal(Object.keys(app.trainingState.resultMeta).length,0);
  assert.equal(fault().value,'0');
  const pending=app.trainingLocalState.store.read(original).record;
  assert.equal(pending.document.fields.theme,'Modification locale de la séance originale');
  assert.ok(pending.history.some(entry=>entry.retained));
  await app.saveTrainingSession();
  const request=rpcCalls(ui).at(-1).values;
  assert.equal(request.p_session_id,null);
  assert.equal(request.p_force,false);
  assert.equal(request.p_results[0].expected_result_id,null);
  assert.equal(request.p_results[0].direct_faults,0);
  assert.equal(official.direct_faults,2);
});

test('restoring a draft edited during a successful save uses the new result version',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.page.$('.tr-direct-faults').value='0';
  await app.saveTrainingSession();
  let release,signal;
  const delayed=new Promise(resolve=>{release=resolve});
  const sent=new Promise(resolve=>{signal=resolve});
  const rpc=app.db.rpc.bind(app.db);
  app.db.rpc=async(name,args)=>{
    if(name!=='save_training_session_with_attendance_choices')return rpc(name,args);
    signal();
    await delayed;
    return rpc(name,args);
  };
  ui.page.$('.tr-direct-faults').value='1';
  const saving=app.saveTrainingSession();
  await sent;
  ui.page.$('.tr-direct-faults').value='2';
  release();
  await saving;
  const row=ui.tablesRef.training_results[0];
  const afterSaveVersion=row.result_version;
  const draft=serializedDraft(app);
  await app.restoreTrainingDraftRecord(draft);
  assert.equal(ui.page.$('.tr-direct-faults').value,'2');
  await app.saveTrainingSession();
  assert.equal(rpcCalls(ui).at(-1).values.p_results[0].expected_result_version,afterSaveVersion);
  assert.equal(row.direct_faults,2);
});

test('a deleted block can be undone with all of its content',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  app.addTrainingPlanBlock({title:'À récupérer',details:'Texte exact',attention:'Point exact',duration:17,track:'court2'});
  const id=app.trainingState.planBlocks[0].id;
  app.removeTrainingPlanBlock(id);
  assert.equal(app.trainingState.planBlocks.length,0);
  assert.match(ui.page.$('#trainingUndoMessage').textContent,/À récupérer/);
  ui.page.$('#undoTrainingAction').click();
  assert.equal(app.trainingState.planBlocks.length,1);
  assert.equal(app.trainingState.planBlocks[0].details,'Texte exact');
  assert.equal(app.trainingState.planBlocks[0].attention,'Point exact');
  assert.equal(app.trainingState.planBlocks[0].track,'court2');
});

test('a deletion keeps a persistent pre-destructive history revision',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  app.addTrainingPlanBlock({title:'Version récupérable',details:'Avant suppression'});
  app.removeTrainingPlanBlock(app.trainingState.planBlocks[0].id);
  const record=serializedDraft(app);
  assert.equal(record.document.planBlocks.length,0);
  assert.ok(record.history.some(entry=>entry.document.planBlocks.some(block=>block.title==='Version récupérable')));
  const previous=[...record.history].reverse().find(entry=>entry.document.planBlocks.length);
  await app.applyTrainingEditorDocument(previous.document,{loadPlayers:false});
  assert.equal(app.trainingState.planBlocks[0].title,'Version récupérable');
});

test('successful cloud save closes only the matching local draft',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingTheme').value='À synchroniser';app.persistTrainingLocalDraft();
  const identity=app.trainingDraftIdentity();
  assert.ok(app.trainingLocalState.store.read(identity).record);
  await app.saveTrainingSession();await settle();
  assert.equal(app.trainingLocalState.store.read(identity).record,null);
  assert.equal(ui.page.$('#trainingCloudStatus').textContent,'Séance enregistrée sur le cloud');
});

test('cloud save preserves historical exercise variant and target fields',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui,{existing:true});
  app.trainingState.sessionExercises[0].variant='Variante conservée';
  app.trainingState.sessionExercises[0].target='Cible conservée';
  await app.saveTrainingSession();await settle();
  assert.equal(ui.tablesRef.training_session_exercises.length,1);
  assert.equal(ui.tablesRef.training_session_exercises[0].variant,'Variante conservée');
  assert.equal(ui.tablesRef.training_session_exercises[0].target,'Cible conservée');
});

test('failed cloud save preserves the complete local draft',async t=>{
  const {client}=store({writable:false});const page=await loadPage('training',{client});t.after(()=>page.close());
  const app=await boot({page});await app.startNewTraining();
  page.$('#trainingTheme').value='Conserver localement';app.addTrainingPlanBlock({title:'Bloc local'});
  await app.saveTrainingSession();await settle();
  const record=serializedDraft(app);
  assert.equal(record.document.fields.theme,'Conserver localement');
  assert.equal(record.document.planBlocks[0].title,'Bloc local');
});

test('edits made during a cloud save remain dirty and locally recoverable',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  const gate={};gate.promise=new Promise(resolve=>{gate.resolve=resolve});
  app.ensureTeam=()=>gate.promise;
  ui.page.$('#trainingTheme').value='Version envoyée';
  const saving=app.saveTrainingSession();await settle();
  ui.page.$('#trainingTheme').value='Modification pendant enregistrement';
  ui.page.$('#trainingTheme').dispatchEvent(new ui.page.w.Event('input',{bubbles:true}));
  gate.resolve('t1');await saving;await settle();
  assert.equal(app.trainingSessionIsDirty(),true);
  const record=serializedDraft(app);
  assert.equal(record.document.fields.theme,'Modification pendant enregistrement');
  assert.ok(record.sessionId,'the new local draft is linked to the inserted session');
});

test('a newer cloud version stops an existing-session save before child deletion',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui,{existing:true});
  app.trainingLocalState.baseUpdatedAt='2026-10-01T10:00:00Z';
  ui.tablesRef.training_sessions=[{id:'s1',updated_at:'2026-10-02T10:00:00Z',workspace_id:'w1',team_id:'t1',version:2}];
  ui.page.$('#trainingTheme').value='Version locale';
  await app.saveTrainingSession();await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
  assert.match(ui.page.$('#trainingRecoveryTitle').textContent,/modifiée ailleurs/);
  assert.equal(ui.tablesRef.training_attendance.length,1,'attendance was not deleted');
  assert.equal(ui.tablesRef.training_results.length,1,'results were not deleted');
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('a local revision written by another tab stops cloud save and cannot be deleted',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingTheme').value='Premier onglet';app.persistTrainingLocalDraft();
  const identity=app.trainingDraftIdentity(),current=app.trainingLocalState.store.read(identity).record;
  const foreignDocument=JSON.parse(JSON.stringify(current.document));foreignDocument.fields.theme='Second onglet';
  const foreign=app.trainingLocalState.store.write({...current,ownerTabId:'other-tab',expectedRevision:current.revision,document:foreignDocument});
  assert.equal(foreign.ok,true);
  await app.saveTrainingSession();await settle();
  assert.equal(ui.tablesRef.training_sessions.length,0,'cloud write is stopped before insertion');
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
  const removal=app.removeCurrentTrainingLocalDraft();
  assert.equal(removal.ok,false);assert.equal(removal.kind,'conflict');
  assert.equal(app.trainingLocalState.store.read(identity).record.document.fields.theme,'Second onglet');
});

test('draft storage isolates users and sessions and detects concurrent revisions',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  const repository=app.createTrainingDraftStore(ui.page.w.localStorage);
  const document=app.trainingEditorDocument();
  const base={workspaceId:'w1',ownerTabId:'tab-a',expectedRevision:0,meta:{},document};
  assert.equal(repository.write({...base,userId:'u1',draftId:'draft-a',sessionId:'session-a'}).ok,true);
  assert.equal(repository.write({...base,userId:'u1',draftId:'draft-b',sessionId:'session-b'}).ok,true);
  assert.equal(repository.list({userId:'u1',workspaceId:'w1'}).records.length,2);
  assert.equal(repository.list({userId:'u2',workspaceId:'w1'}).records.length,0);
  const conflict=repository.write({...base,userId:'u1',draftId:'draft-a',sessionId:'session-a',ownerTabId:'tab-b',expectedRevision:0});
  assert.equal(conflict.ok,false);assert.equal(conflict.kind,'conflict');
  assert.equal(repository.read({userId:'u1',workspaceId:'w1',draftId:'draft-b'}).record.sessionId,'session-b');
});

test('local storage failure is visible and never blocks editing',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  const original=app.trainingLocalState.store;
  app.trainingLocalState.store={...original,write:()=>({ok:false,kind:'storage',error:new Error('quota')})};
  ui.page.$('#trainingTheme').value='Toujours éditable';
  assert.doesNotThrow(()=>app.persistTrainingLocalDraft());
  assert.equal(ui.page.$('#trainingTheme').value,'Toujours éditable');
  assert.equal(ui.page.$('#trainingCloudStatus').textContent,'Sauvegarde locale impossible');
});

test('versioned storage bounds history and keeps incompatible data untouched',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  const repository=app.createTrainingDraftStore(ui.page.w.localStorage);
  const document=app.trainingEditorDocument();
  let revision=0;
  for(let index=0;index<14;index+=1){
    document.fields.theme=`Révision ${index}`;
    const result=repository.write({userId:'u1',workspaceId:'w1',draftId:'history',sessionId:null,ownerTabId:'tab',expectedRevision:revision,meta:{},document},{checkpointReason:`Étape ${index}`,preserveCurrent:true});
    assert.equal(result.ok,true);revision=result.record.revision;
  }
  const saved=repository.read({userId:'u1',workspaceId:'w1',draftId:'history'}).record;
  assert.equal(saved.history.length,10);

  const incompatibleKey=repository.keyFor({userId:'u1',workspaceId:'w1',draftId:'legacy'});
  const incompatible=JSON.stringify({schemaVersion:99,userId:'u1',workspaceId:'w1',draftId:'legacy'});
  ui.page.w.localStorage.setItem(incompatibleKey,incompatible);
  assert.equal(repository.list({userId:'u1',workspaceId:'w1'}).unreadable.length,1);
  assert.equal(ui.page.w.localStorage.getItem(incompatibleKey),incompatible);
});

test('archive retention bounds synchronized history while preserving pending drafts and other workspaces',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  const repository=app.createTrainingDraftStore(ui.page.w.localStorage);
  const scope={userId:'u1',workspaceId:'w1'};
  const other={...scope,workspaceId:'w2'};
  const document=app.trainingEditorDocument();
  const draft=(draftId,context=scope)=>({...context,draftId,document});
  const archive={synchronized:true,preserveCurrent:true,checkpointReason:'Version conservée'};
  assert.ok(repository.write(draft('pending')).ok);
  assert.ok(repository.write(draft('other-workspace',other),archive).ok);
  const legacy=draft('legacy');
  const storedLegacy=repository.write(legacy).record;
  ui.page.w.localStorage.setItem(repository.keyFor(legacy),JSON.stringify({...storedLegacy,synchronized:true}));
  const resumed=draft('resumed');
  assert.ok(repository.write(resumed,archive).ok);
  assert.ok(repository.write({...resumed,document:{...document,fields:{...document.fields,theme:'En cours'}}}).ok);
  for(let index=0;index<repository.maxArchives+5;index+=1){
    assert.ok(repository.write(draft(`archive-${index}`),archive).ok);
  }
  const archives=repository.list({...scope,includeSynchronized:true}).records.filter(record=>record.synchronized);
  assert.equal(archives.filter(record=>record.draftId!=='legacy').length,repository.maxArchives);
  assert.ok(archives.some(record=>record.draftId===`archive-${repository.maxArchives+4}`));
  assert.deepEqual(Array.from(repository.list(scope).records,record=>record.draftId).sort(),['pending','resumed']);
  assert.equal(repository.read(resumed).record.document.fields.theme,'En cours');
  assert.equal(repository.read(draft('other-workspace',other)).record.synchronized,true);
  assert.equal(repository.read(legacy).record.synchronized,true);
});

test('a throwing storage adapter returns an error without deleting recoverable data',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  const backing=new Map();
  const storage={
    get length(){return backing.size},key:index=>[...backing.keys()][index]??null,
    getItem:key=>backing.get(key)??null,removeItem:key=>backing.delete(key),
    setItem(){throw new Error('QuotaExceededError')}
  };
  const repository=app.createTrainingDraftStore(storage);
  const result=repository.write({userId:'u1',workspaceId:'w1',draftId:'quota',sessionId:null,ownerTabId:'tab',expectedRevision:0,meta:{},document:app.trainingEditorDocument()});
  assert.equal(result.ok,false);assert.equal(result.kind,'storage');assert.equal(backing.size,0);
});

// --- Lot A: permanent local-draft list and cross-tab conflict resolution ---

function seedDraft(app,{userId='u1',workspaceId='w1',draftId,sessionId=null,theme='Brouillon',groupName=TEAM_NAME,date='2026-04-01',blockCount=1,ownerTabId='seed'}={}){
  const document=app.trainingEditorDocument();
  document.fields.theme=theme;
  return app.trainingLocalState.store.write({userId,workspaceId,draftId,sessionId,ownerTabId,expectedRevision:0,
    meta:{theme,groupName,date,blockCount},document});
}

test('home lists multiple local drafts and collapses when empty',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  app.renderTrainingLocalHome();
  assert.equal(ui.page.$('#trainingLocalHome').classList.contains('hidden'),true,'empty list does not clutter the home');
  seedDraft(app,{draftId:'a',theme:'Thème A',blockCount:2});
  seedDraft(app,{draftId:'b',theme:'Thème B',blockCount:0,date:'2026-04-02'});
  app.renderTrainingLocalHome();
  assert.equal(ui.page.$('#trainingLocalHome').classList.contains('hidden'),false);
  assert.equal(ui.page.w.document.querySelectorAll('#trainingLocalHomeList .trainingLocalDraft').length,2);
  const text=ui.page.$('#trainingLocalHomeList').textContent;
  assert.match(text,/Thème A/);
  assert.match(text,/Thème B/);
  assert.match(text,/Nouvelle séance/);
  assert.match(text,/sauvegardé/i);
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true,'the permanent list does not open the recovery popup');
});

test('resuming a draft from the home reopens the editor with its content',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  seedDraft(app,{draftId:'a',theme:'À reprendre'});
  app.renderTrainingLocalHome();
  ui.page.$('#trainingLocalHomeList [data-resume]').click();
  await settle();
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),false);
  assert.equal(ui.page.$('#trainingTheme').value,'À reprendre');
});

test('an ignored draft stays listed on the home',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  seedDraft(app,{draftId:'a',theme:'Ignoré'});
  app.trainingLocalState.ignored.add('a');
  app.renderTrainingLocalHome();
  assert.equal(ui.page.w.document.querySelectorAll('#trainingLocalHomeList .trainingLocalDraft').length,1);
});

test('deleting a home draft only touches local storage, never Supabase',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  seedDraft(app,{draftId:'a',theme:'À supprimer'});
  app.renderTrainingLocalHome();
  ui.page.w.confirm=()=>true;
  ui.page.$('#trainingLocalHomeList [data-delete]').click();
  assert.equal(app.trainingLocalState.store.read({userId:'u1',workspaceId:'w1',draftId:'a'}).record,null);
  assert.equal((ui.tablesRef.training_sessions||[]).length,0,'no cloud session was removed');
  assert.equal(ui.page.$('#trainingLocalHome').classList.contains('hidden'),true,'the section hides once empty');
});

test('home drafts are isolated per user',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  seedDraft(app,{userId:'u1',draftId:'a',theme:'Le mien'});
  seedDraft(app,{userId:'u2',draftId:'b',theme:'Autre compte'});
  app.renderTrainingLocalHome();
  const text=ui.page.$('#trainingLocalHomeList').textContent;
  assert.match(text,/Le mien/);
  assert.equal(/Autre compte/.test(text),false);
});

test('a same-draft tab conflict explains itself and offers three resolutions',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingTheme').value='Premier onglet';app.persistTrainingLocalDraft();
  const identity=app.trainingDraftIdentity(),current=app.trainingLocalState.store.read(identity).record;
  const foreignDocument=JSON.parse(JSON.stringify(current.document));foreignDocument.fields.theme='Second onglet';
  app.trainingLocalState.store.write({...current,ownerTabId:'other-tab',expectedRevision:current.revision,document:foreignDocument});
  await app.saveTrainingSession();await settle();
  assert.equal(ui.page.$('#trainingConflictNotice').classList.contains('hidden'),false);
  assert.match(ui.page.$('#trainingConflictMessage').textContent,/modifiée dans un autre onglet/);
  assert.equal(app.trainingLocalState.conflict.kind,'sameDraft');
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
  const labels=[...ui.page.w.document.querySelectorAll('#trainingRecoveryActions button')].map(button=>button.textContent);
  assert.equal(labels.length,3);
  assert.equal(labels.some(label=>/forc/i.test(label)),false,'no silent force-overwrite action');
});

test('keeping my work as a distinct draft preserves the other tab draft',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingTheme').value='Premier onglet';app.persistTrainingLocalDraft();
  const identity=app.trainingDraftIdentity(),current=app.trainingLocalState.store.read(identity).record;
  const foreignDocument=JSON.parse(JSON.stringify(current.document));foreignDocument.fields.theme='Second onglet';
  app.trainingLocalState.store.write({...current,ownerTabId:'other-tab',expectedRevision:current.revision,document:foreignDocument});
  await app.saveTrainingSession();await settle();
  app.forkCurrentTrainingDraft();
  const records=app.trainingLocalState.store.list({userId:'u1',workspaceId:'w1'}).records;
  assert.equal(records.length,2,'both works coexist');
  assert.ok(records.some(record=>record.document.fields.theme==='Second onglet'));
  assert.ok(records.some(record=>record.document.fields.theme==='Premier onglet'));
  assert.equal(app.trainingLocalState.conflict,null);
});

test('resuming the latest version adopts the other tab content from disk',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingTheme').value='Premier onglet';app.persistTrainingLocalDraft();
  const identity=app.trainingDraftIdentity(),current=app.trainingLocalState.store.read(identity).record;
  const foreignDocument=JSON.parse(JSON.stringify(current.document));foreignDocument.fields.theme='Second onglet';
  // The other tab wrote to disk and is now closed: no message is delivered.
  app.trainingLocalState.store.write({...current,ownerTabId:'other-tab',expectedRevision:current.revision,document:foreignDocument});
  await app.saveTrainingSession();await settle();
  await app.resumeTrainingFromLatest();await settle();
  assert.equal(ui.page.$('#trainingTheme').value,'Second onglet');
  assert.equal(app.trainingLocalState.conflict,null);
  assert.ok(app.trainingLocalState.store.read(app.trainingDraftIdentity()).record.revision>current.revision);
});

test('returning to the other tab stops local writes in this tab',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingTheme').value='Premier onglet';app.persistTrainingLocalDraft();
  const identity=app.trainingDraftIdentity(),current=app.trainingLocalState.store.read(identity).record;
  app.registerTrainingTabConflict({draftId:identity.draftId,sessionId:null,revision:current.revision+1,ownerTabId:'other-tab'});
  app.concedeTrainingTab();
  assert.equal(app.trainingLocalState.suppressed,true);
  assert.equal(app.trainingLocalState.conflict,null);
  const revision=app.trainingLocalState.store.read(identity).record.revision;
  ui.page.$('#trainingTheme').value='Écrit après abandon';
  app.persistTrainingLocalDraft();
  assert.equal(app.trainingLocalState.store.read(identity).record.revision,revision,'no write happens after conceding');
  assert.match(ui.page.$('#trainingCloudStatus').textContent,/n’enregistre plus/);
});

test('two distinct drafts for the same session are distinguished from the same-draft conflict',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui,{existing:true});
  const document=app.trainingEditorDocument();document.fields.theme='Autre onglet';
  const key=app.trainingLocalState.store.keyFor({userId:'u1',workspaceId:'w1',draftId:'foreign'});
  const record=app.trainingLocalState.store.write({userId:'u1',workspaceId:'w1',draftId:'foreign',sessionId:'s1',ownerTabId:'other-tab',expectedRevision:0,meta:{theme:'Autre onglet'},document}).record;
  ui.page.w.dispatchEvent(new ui.page.w.StorageEvent('storage',{key,newValue:JSON.stringify(record)}));
  assert.equal(app.trainingLocalState.conflict.kind,'sameSession');
  app.openTrainingConflictResolution();
  assert.match(ui.page.$('#trainingRecoveryBody').textContent,/même séance|brouillon distinct/i);
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
});

test('a synchronized archive still notifies other tabs through the storage event fallback',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui,{existing:true});
  const local=app.trainingLocalState;
  const identity=app.trainingDraftIdentity();
  const document=app.trainingEditorDocument();
  const result=local.store.write({...identity,sessionId:'s1',ownerTabId:'other-tab',document},{synchronized:true});
  assert.ok(result.ok);
  const {key,raw}=local.store.read(identity);
  assert.ok(key.startsWith(local.store.archivePrefix));
  ui.page.w.dispatchEvent(new ui.page.w.StorageEvent('storage',{key,newValue:raw}));
  assert.equal(local.conflict.kind,'sameDraft');
});

// --- Correctif: les brouillons locaux restent visibles sans dépendre du réseau ---

// Reproduces the production failure: one Supabase query answers with an error
// (like a lost connection). The local list reads only localStorage and must
// still render on the training home.
function failingQuery(){
  const query=new Proxy({},{get(_,method){
    if(method==='then')return resolve=>resolve({data:null,error:{message:'offline'}});
    return()=>query;
  }});
  return query;
}

async function openOffline(ui,failedTable='exercises'){
  const {client,tables}=store({writable:true});
  ui.tablesRef=tables;
  const originalFrom=client.from.bind(client);
  client.from=table=>table===failedTable?failingQuery():originalFrom(table);
  ui.page=await loadPage('training',{client});
  return boot(ui);
}

test('local drafts render on the home before any Supabase response',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  seedDraft(app,{draftId:'v',theme:'Visible tout de suite'});
  // Reload through the real navigation path, not a manual render call.
  await app.openTrainingModule();
  await settle();
  assert.equal(ui.page.$('#trainingLocalHome').classList.contains('hidden'),false);
  assert.match(ui.page.$('#trainingLocalHomeList').textContent,/Visible tout de suite/);
});

test('local drafts stay visible even when a Supabase query errors',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await openOffline(ui);
  seedDraft(app,{draftId:'off',theme:'Hors ligne'});
  await app.openTrainingModule();
  await settle();
  assert.equal(ui.page.$('#trainingHome').classList.contains('hidden'),false,'the home is shown');
  assert.equal(ui.page.$('#trainingLocalHome').classList.contains('hidden'),false,
    'the local list must not depend on a successful network call');
  assert.match(ui.page.$('#trainingLocalHomeList').textContent,/Hors ligne/);
  assert.equal(app.trainingLocalState.store.list({userId:'u1',workspaceId:'w1'}).records.length,1,
    'the failed query never deletes the local draft');
});

test('leaving an unsyncable dirty session lists its draft on the home without manual refresh',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  ui.page.$('#trainingGroup').value='';
  ui.page.$('#trainingTheme').value='Séance en cours';
  ui.page.$('#trainingTheme').dispatchEvent(new ui.page.w.Event('input',{bubbles:true}));
  await runAutosave(ui);
  ui.page.$('#cancelTraining').click();await settle();
  ui.page.$('#trainingUnsavedKeep').click();await settle();await settle();
  assert.equal(ui.page.$('#trainingHome').classList.contains('hidden'),false);
  assert.equal(ui.page.$('#trainingLocalHome').classList.contains('hidden'),false);
  assert.match(ui.page.$('#trainingLocalHomeList').textContent,/Séance en cours/);
});

test('local drafts survive a full page reload',async t=>{
  const ui1={},ui2={};t.after(()=>{ui1.page?.close();ui2.page?.close()});
  const {client}=store({writable:true});
  ui1.page=await loadPage('training',{client});
  const app1=await boot(ui1);
  seedDraft(app1,{draftId:'reload',theme:'Persisté au rechargement'});
  const snapshot={};
  const storage=ui1.page.w.localStorage;
  for(let i=0;i<storage.length;i++){const key=storage.key(i);snapshot[key]=storage.getItem(key)}
  ui2.page=await loadPage('training',{client});
  for(const [key,value] of Object.entries(snapshot))ui2.page.w.localStorage.setItem(key,value);
  const app2=await boot(ui2);
  await app2.openTrainingModule();
  await settle();
  assert.equal(ui2.page.$('#trainingLocalHome').classList.contains('hidden'),false);
  assert.match(ui2.page.$('#trainingLocalHomeList').textContent,/Persisté au rechargement/);
});

test('local draft cards match the saved-session actions (ghost buttons)',async t=>{
  const ui={};t.after(()=>ui.page?.close());const app=await open(ui);
  seedDraft(app,{draftId:'a',theme:'Thème'});
  app.renderTrainingLocalHome();
  const resume=ui.page.$('#trainingLocalHomeList [data-resume]');
  const remove=ui.page.$('#trainingLocalHomeList [data-delete]');
  assert.equal(resume.classList.contains('ghost'),true);
  assert.equal(resume.classList.contains('primary'),false);
  assert.equal(remove.classList.contains('ghost'),true);
  assert.equal(remove.classList.contains('dangerAction'),true);
});

// --- Correctif: la carte brouillon rejoint le thème clair partagé ---

function cssVar(css,name){
  const match=css.match(new RegExp(`--${name}\\s*:\\s*(#[0-9A-Fa-f]{6})`));
  assert.ok(match,`--${name} introuvable`);
  return match[1];
}
function channel(hex){const value=parseInt(hex,16)/255;return value<=0.03928?value/12.92:((value+0.055)/1.055)**2.4}
function luminance(hex){
  const r=channel(hex.slice(1,3)),g=channel(hex.slice(3,5)),b=channel(hex.slice(5,7));
  return 0.2126*r+0.7152*g+0.0722*b;
}
function contrast(foreground,background){
  const [a,b]=[luminance(foreground),luminance(background)].sort((x,y)=>y-x);
  return (a+0.05)/(b+0.05);
}

test('draft card uses the shared light surface, not the legacy dark theme',()=>{
  const common=fs.readFileSync(path.join(root,'css/common.css'),'utf8');
  assert.match(common,/\.trainingSavedSession,\.trainingLocalDraft,/,
    'common.css must neutralise the draft card like the saved-session card');
  const shared=fs.readFileSync(path.join(root,'css/coaching-shared.css'),'utf8');
  assert.match(shared,/\.trainingSavedSession,\s*\.trainingLocalDraft\{/);
  assert.match(shared,/\.trainingSavedSession:hover,\.trainingLocalDraft:hover\{/);
  const training=fs.readFileSync(path.join(root,'css/training.css'),'utf8');
  const rule=training.match(/\.trainingLocalDraft\{([^}]*)\}/);
  assert.ok(rule,'.trainingLocalDraft rule expected in training.css');
  assert.equal(/#171a21|#1b2029|#53637a/.test(rule[1]),false,'no leftover dark theme colours');
  assert.match(rule[1],/var\(--panel2\)/);
  const muted=cssVar(common,'muted'),surface=cssVar(common,'surface-muted');
  const ratio=contrast(muted,surface);
  assert.ok(ratio>=4.5,`secondary text contrast ${ratio.toFixed(2)} must reach WCAG AA`);
});

// --- Lot B: la sauvegarde passe exclusivement par la RPC G2 transactionnelle ---

const CHILD_TABLES=['training_attendance','training_session_exercises','training_results'];
const rpcCalls=ui=>ui.mutationsRef.filter(m=>m.table==='rpc'&&m.mode==='save_training_session_with_attendance_choices')
  .map(m=>({...m,planned:m.values.p_planned,values:m.values.p_save}));
const directWrites=ui=>ui.mutationsRef.filter(m=>[...CHILD_TABLES,'training_sessions'].includes(m.table)
  && ['insert','update','delete','upsert'].includes(m.mode));
const recoveryButton=(ui,text)=>[...ui.page.w.document.querySelectorAll('#trainingRecoveryActions button')]
  .find(button=>button.textContent.includes(text));

test('creating a session sends one RPC and writes no table directly',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.$('#trainingTheme').value='Via RPC';
  await app.saveTrainingSession();await settle();
  assert.equal(ui.page.$('#trainingCloudStatus').textContent,'Séance enregistrée sur le cloud');
  assert.equal(ui.tablesRef.training_sessions.length,1);
  assert.equal(ui.tablesRef.training_sessions[0].version,1);
  const calls=rpcCalls(ui);
  assert.equal(calls.length,1,'exactly one transactional RPC');
  assert.equal(calls[0].values.p_session_id,null);
  assert.equal(calls[0].values.p_expected_version,null,'creation has no expected version');
  assert.equal(calls[0].values.p_workspace_id,'w1');
  assert.equal(calls[0].values.p_group_id,GROUP_ID);
  assert.equal(calls[0].values.p_force,false);
  assert.equal(directWrites(ui).length,0,'no direct insert/update/delete on sessions or children');
});

test('updating an existing session sends the known version and stores the returned one',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.page.$('#trainingTheme').value='Mise à jour';
  await app.saveTrainingSession();await settle();
  const call=rpcCalls(ui).at(-1);
  assert.equal(call.values.p_session_id,'s1');
  assert.equal(call.values.p_expected_version,1);
  assert.equal(call.values.p_workspace_id,null,'update keeps the existing workspace');
  assert.equal(call.values.p_force,false);
  assert.equal(ui.tablesRef.training_sessions[0].version,2);
  assert.equal(app.trainingLocalState.baseVersion,2);
  assert.equal(app.trainingLocalState.baseUpdatedAt,ui.tablesRef.training_sessions[0].updated_at);
});

test('a version conflict never saves and preserves the draft and baseVersion',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].version=5;
  ui.tablesRef.training_sessions[0].updated_at='2026-10-05T10:00:00Z';
  ui.page.$('#trainingTheme').value='Conflit local';
  ui.page.$('#trainingTheme').dispatchEvent(new ui.page.w.Event('input',{bubbles:true}));
  await app.saveTrainingSession();await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
  assert.match(ui.page.$('#trainingRecoveryTitle').textContent,/modifiée ailleurs/);
  assert.equal(rpcCalls(ui).at(-1).values.p_force,false);
  assert.equal(ui.tablesRef.training_sessions[0].version,5,'remote untouched');
  assert.equal(ui.tablesRef.training_sessions[0].theme,'Theme existing');
  assert.equal(app.trainingLocalState.baseVersion,1,'baseVersion is not advanced on conflict');
  assert.equal(app.trainingSessionIsDirty(),true);
  const draft=serializedDraft(app);
  assert.equal(draft.document.fields.theme,'Conflit local','the local draft is kept');
});

test('the explicit force choice overwrites despite a stale version',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].version=5;
  ui.page.$('#trainingTheme').value='Écrasement assumé';
  await app.saveTrainingSession();await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
  recoveryButton(ui,'Écraser avec ma version').click();
  await settle();
  const call=rpcCalls(ui).at(-1);
  assert.equal(call.values.p_session_id,'s1');
  assert.equal(call.values.p_force,true);
  assert.equal(ui.tablesRef.training_sessions[0].theme,'Écrasement assumé');
  assert.equal(ui.tablesRef.training_sessions[0].version,6);
  assert.equal(app.trainingLocalState.baseVersion,6);
});

test('the copy choice creates a new session without carrying the version',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].version=5;
  ui.page.$('#trainingTheme').value='Copie de secours';
  await app.saveTrainingSession();await settle();
  recoveryButton(ui,'Enregistrer comme copie').click();
  await settle();
  assert.equal(ui.tablesRef.training_sessions.length,2);
  const copy=ui.tablesRef.training_sessions.find(row=>row.id!=='s1');
  assert.equal(copy.theme,'Copie de secours');
  assert.equal(copy.version,1);
  const call=rpcCalls(ui).at(-1);
  assert.equal(call.values.p_session_id,null);
  assert.equal(call.values.p_expected_version,null);
  assert.equal(ui.tablesRef.training_sessions[0].version,5,'the original is untouched');
  assert.equal(app.trainingState.currentSessionId,copy.id);
});

test('an RPC failure keeps the session dirty and the local draft intact',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const real=app.db.rpc;
  app.db.rpc=async(name,params)=>(name==='save_training_session_with_attendance_choices'
    ?{data:null,error:{message:'réseau indisponible'}}:real(name,params));
  ui.page.$('#trainingTheme').value='À conserver localement';
  await app.saveTrainingSession();await settle();
  assert.match(ui.page.$('#trainingCloudStatus').textContent,/réseau indisponible/);
  assert.equal(ui.tablesRef.training_sessions.length,0);
  assert.equal(app.trainingSessionIsDirty(),true);
  assert.equal(serializedDraft(app).document.fields.theme,'À conserver localement');
});

test('edits made while the RPC is in flight stay unsaved with the new baseVersion',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const real=app.db.rpc;
  let release;const gate=new Promise(resolve=>{release=resolve});
  app.db.rpc=async(name,params)=>{await gate;return real(name,params)};
  ui.page.$('#trainingTheme').value='Avant envoi';
  const saving=app.saveTrainingSession();
  await settle();
  ui.page.$('#trainingTheme').value='Modifié pendant l’envoi';
  ui.page.$('#trainingTheme').dispatchEvent(new ui.page.w.Event('input',{bubbles:true}));
  release();
  await saving;await settle();
  assert.equal(app.trainingLocalState.baseVersion,1);
  assert.equal(app.trainingSessionIsDirty(),true);
  const draft=serializedDraft(app);
  assert.equal(draft.document.fields.theme,'Modifié pendant l’envoi');
  assert.equal(draft.sessionId,ui.tablesRef.training_sessions[0].id,'the unsynced draft stays linked');
});

test('a legacy draft without baseVersion reads the version but never auto-forces',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].version=3;
  app.trainingLocalState.baseVersion=null;
  ui.page.$('#trainingTheme').value='Reprise brouillon historique';
  await app.saveTrainingSession();await settle();
  const call=rpcCalls(ui).at(-1);
  assert.equal(call.values.p_expected_version,3);
  assert.equal(call.values.p_force,false,'a legacy draft never forces overwrite');
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true,'no false conflict');
  assert.equal(ui.tablesRef.training_sessions[0].theme,'Reprise brouillon historique');
  assert.equal(ui.tablesRef.training_sessions[0].version,4);
  assert.equal(app.trainingLocalState.baseVersion,4);
});

test('an archived exercise in the plan is still sent to the RPC',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  app.trainingState.sessionExercises[0].active=false;
  await app.saveTrainingSession();await settle();
  const call=rpcCalls(ui).at(-1);
  assert.ok(call.values.p_exercises.some(entry=>entry.exercise_id==='ex1'),
    'client does not filter archived exercises before the server check');
});

// --- Lot C1 : autosauvegarde cloud, conflit non bloquant, faux brouillons ---

async function runTimers(ui,predicate){
  const pending=[];
  for(const [id,timer] of [...ui.page.timers.entries()]){
    if(timer.kind==='timeout'&&predicate(timer.delay)){ui.page.timers.delete(id);pending.push(timer.callback())}
  }
  await Promise.all(pending);
  await settle();
}
const runCloudAutosave=ui=>runTimers(ui,delay=>delay===2500);
const runCloudRetry=ui=>runTimers(ui,delay=>delay>=8000&&delay!==15000&&delay!==30000);
function editTheme(ui,value){
  const field=ui.page.$('#trainingTheme');
  field.value=value;
  field.dispatchEvent(new ui.page.w.Event('input',{bubbles:true}));
}
const cloudStatus=ui=>ui.page.$('#trainingCloudStatus').dataset.state;

test('opening the editor schedules no cloud save and creates nothing',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  await open(ui);
  assert.equal(cloudStatus(ui),'idle');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,0);
  assert.equal(ui.tablesRef.training_sessions.length,0,'opening alone never creates a session');
});

test('a real edit is autosaved to the cloud and clears the local draft',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  editTheme(ui,'Séance auto');
  assert.equal(cloudStatus(ui),'pending');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,1);
  assert.equal(ui.tablesRef.training_sessions.length,1);
  assert.equal(ui.tablesRef.training_sessions[0].theme,'Séance auto');
  assert.equal(cloudStatus(ui),'saved');
  assert.equal(app.trainingSessionIsDirty(),false);
  assert.equal(app.trainingLocalState.store.read(app.trainingDraftIdentity()).record,null,
    'a clean autosave leaves no local draft');
});

test('a successful cloud save followed by visibilitychange creates no phantom draft',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  editTheme(ui,'Synchronisée puis masquée');
  await runCloudAutosave(ui);
  assert.equal(app.trainingSessionIsDirty(),false);
  Object.defineProperty(ui.page.w.document,'hidden',{configurable:true,value:true});
  ui.page.w.document.dispatchEvent(new ui.page.w.Event('visibilitychange'));
  assert.equal(app.trainingLocalState.store.read(app.trainingDraftIdentity()).record,null);
});

test('pagehide after a successful cloud save leaves nothing to recover on reopen',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  editTheme(ui,'Synchronisée puis fermée');
  await runCloudAutosave(ui);
  ui.page.w.dispatchEvent(new ui.page.w.Event('pagehide'));
  await settle();
  assert.equal(app.trainingLocalState.store.read(app.trainingDraftIdentity()).record,null);
  await app.editTrainingSessionById('s1');
  await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true);
});

test('logout after a successful cloud save does not create a recoverable draft',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  editTheme(ui,'Synchronisée puis déconnectée');
  await runCloudAutosave(ui);
  const identity=app.trainingDraftIdentity();
  app.showSignedOut();
  await settle();
  assert.equal(app.trainingLocalState.store.read(identity).record,null);
  app.currentUser={id:'u1'};
  await app.editTrainingSessionById('s1');
  await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true);
});

test('reverting an edit prevents any cloud save',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const before=app.trainingSessionSnapshot();
  editTheme(ui,'Temporaire');
  editTheme(ui,'');
  assert.equal(app.trainingSessionSnapshot(),before);
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,0,'a no-op change is never sent');
  assert.equal(ui.tablesRef.training_sessions.length,0);
  await runTimers(ui,delay=>delay===750);
  assert.equal(app.trainingLocalState.store.read(app.trainingDraftIdentity()).record,null,
    'the local debounce also removes the reverted document');
});

test('autosave accepts a planned session without attendance or exercises',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  ui.page.w.document.querySelectorAll('#trainingAttendance input').forEach(input=>{
    input.checked=false;input.dispatchEvent(new ui.page.w.Event('change',{bubbles:true}));
  });
  editTheme(ui,'Incomplète');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,1);
  assert.ok(rpcCalls(ui)[0].values.p_attendance.every(item=>!item.present));
  assert.equal(rpcCalls(ui)[0].values.p_exercises.length,0);
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true);
});

test('a failed autosave keeps the draft, reports the error and reschedules once',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const real=app.db.rpc;
  let fail=true;let attempts=0;
  app.db.rpc=async(name,params)=>{
    if(name!=='save_training_session_with_attendance_choices')return real(name,params);
    attempts++;
    return fail?{data:null,error:{message:'réseau indisponible'}}:real(name,params);
  };
  editTheme(ui,'Hors ligne');
  await runCloudAutosave(ui);
  assert.equal(attempts,1,'one attempt, no burst');
  assert.equal(ui.tablesRef.training_sessions[0].theme,'Theme existing','remote untouched');
  assert.equal(app.trainingSessionIsDirty(),true);
  assert.ok(['error','offline'].includes(cloudStatus(ui)));
  assert.equal(serializedDraft(app).document.fields.theme,'Hors ligne');
  const retries=[...ui.page.timers.values()].filter(timer=>timer.kind==='timeout'&&timer.delay>=8000&&timer.delay!==15000&&timer.delay!==30000);
  assert.equal(retries.length,1,'exactly one retry is scheduled');
  fail=false;
  await runCloudRetry(ui);
  assert.equal(attempts,2,'the retry sends after recovery');
  assert.equal(ui.tablesRef.training_sessions[0].theme,'Hors ligne');
  assert.equal(cloudStatus(ui),'saved');
  assert.equal(app.trainingSessionIsDirty(),false);
});

test('the online event reschedules an unsynced autosave immediately',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const real=app.db.rpc;
  app.db.rpc=async(name,params)=>(name==='save_training_session_with_attendance_choices'
    ?{data:null,error:{message:'réseau indisponible'}}:real(name,params));
  editTheme(ui,'Reconnexion');
  await runCloudAutosave(ui);
  app.db.rpc=real;
  app.trainingCloudState.backoffMs=60000;
  ui.page.w.dispatchEvent(new ui.page.w.Event('online'));
  assert.equal(app.trainingCloudState.backoffMs,0,'reconnection resets the backoff');
  await runTimers(ui,delay=>delay===0);
  assert.equal(cloudStatus(ui),'saved');
});

test('an edit during the autosave RPC keeps the draft and schedules another save',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const real=app.db.rpc;
  let release;const gate=new Promise(resolve=>{release=resolve});
  app.db.rpc=async(name,params)=>{await gate;return real(name,params)};
  editTheme(ui,'Avant envoi');
  const entry=[...ui.page.timers.entries()].find(([,timer])=>timer.kind==='timeout'&&timer.delay===2500);
  assert.ok(entry,'the autosave is scheduled');
  ui.page.timers.delete(entry[0]);
  const running=entry[1].callback();
  await settle();
  editTheme(ui,'Pendant l’envoi');
  release();
  await running;await settle();
  assert.equal(app.trainingLocalState.baseVersion,ui.tablesRef.training_sessions[0].version,'the completed RPC advances the known version');
  assert.equal(app.trainingSessionIsDirty(),true);
  assert.equal(serializedDraft(app).document.fields.theme,'Pendant l’envoi');
  const pending=[...ui.page.timers.values()].filter(timer=>timer.kind==='timeout'&&timer.delay===2500);
  assert.equal(pending.length,1,'the new edits are queued for another autosave');
});

test('visibilitychange during an in-flight save preserves the latest edit',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const real=app.db.rpc;
  let release;const gate=new Promise(resolve=>{release=resolve});
  app.db.rpc=async(name,params)=>{if(name==='save_training_session_with_attendance_choices')await gate;return real(name,params)};
  editTheme(ui,'Avant envoi');
  const saving=app.saveTrainingSession();await settle();
  editTheme(ui,'Pendant envoi');
  Object.defineProperty(ui.page.w.document,'hidden',{configurable:true,value:true});
  ui.page.w.document.dispatchEvent(new ui.page.w.Event('visibilitychange'));
  assert.equal(serializedDraft(app).document.fields.theme,'Pendant envoi');
  release();await saving;await settle();
  assert.equal(app.trainingSessionIsDirty(),true);
  assert.equal(serializedDraft(app).document.fields.theme,'Pendant envoi');
});

test('a concurrent local revision is not forgotten when cloud save cannot remove it',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const real=app.db.rpc;let release;const gate=new Promise(resolve=>{release=resolve});
  app.db.rpc=async(name,params)=>{if(name==='save_training_session_with_attendance_choices')await gate;return real(name,params)};
  editTheme(ui,'Version envoyée');
  const saving=app.saveTrainingSession();await settle();
  const identity=app.trainingDraftIdentity();
  const current=app.trainingLocalState.store.read(identity).record;
  const foreign=app.trainingLocalState.store.write({...current,ownerTabId:'other-tab',expectedRevision:current.revision});
  assert.equal(foreign.ok,true);
  release();await saving;await settle();
  assert.equal(app.trainingLocalState.revision,current.revision,'the stale local revision is not reset to zero');
  assert.equal(app.trainingLocalState.store.read(identity).record.revision,foreign.record.revision);
  assert.equal(app.trainingLocalState.conflict?.ownerTabId,'other-tab');
});

test('pagehide during initial creation does not invalidate the in-flight response',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);const real=app.db.rpc;let release;
  app.db.rpc=async(name,params)=>name==='save_training_session_with_attendance_choices'
    ?new Promise(resolve=>{release=()=>real(name,params).then(resolve)})
    :real(name,params);
  editTheme(ui,'Création interrompue');
  const saving=app.saveTrainingSession();await settle();
  const epoch=app.trainingLeaseState.epoch;
  ui.page.w.dispatchEvent(new ui.page.w.Event('pagehide'));
  assert.equal(app.trainingLeaseState.epoch,epoch,'the pending operation keeps its lease epoch');
  assert.equal(serializedDraft(app).document.fields.theme,'Création interrompue');
  release();await saving;await settle();
  assert.ok(app.trainingState.currentSessionId,'the successful creation response is applied');
  assert.equal(app.trainingSessionIsDirty(),false);
  assert.equal(app.trainingLocalState.store.read(app.trainingDraftIdentity()).record,null);
});

test('a successful autosave no longer leaves a phantom draft for an absent player',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const exerciseKey=app.trainingState.sessionExercises[0].localKey;
  const p2=ui.page.$('#trainingAttendance input[value="p2"]');
  p2.checked=true;p2.dispatchEvent(new ui.page.w.Event('change',{bubbles:true}));
  app.trainingState.resultDraft[app.trainingDraftKey(exerciseKey,'p2')]={successes:'3',attempts:'5',value:'',note:''};
  p2.checked=false;p2.dispatchEvent(new ui.page.w.Event('change',{bubbles:true}));
  await app.saveTrainingSession();await settle();
  assert.equal(rpcCalls(ui).length,1);
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true);
  assert.equal(app.trainingLocalState.revision,0,'the abandoned result is not a change during the request');
  assert.equal(app.trainingLocalState.store.read(app.trainingDraftIdentity()).record,null,'no phantom draft remains');
  // Reopening the same session offers no recovery: the state is fully synchronised.
  await app.editTrainingSessionById('s1',{skipRecovery:false});
  await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true,'no recovery on reopen');
});

test('a version conflict during autosave shows a non-blocking banner and suspends saving',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].version=5;
  ui.tablesRef.training_sessions[0].updated_at='2026-10-05T10:00:00Z';
  editTheme(ui,'Conflit autosave');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).at(-1).values.p_force,false,'autosave never forces overwrite');
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true,'no modal is opened automatically');
  assert.equal(ui.page.$('#trainingCloudConflictNotice').classList.contains('hidden'),false,'the banner is shown');
  assert.equal(cloudStatus(ui),'conflict');
  assert.equal(app.trainingLocalState.baseVersion,1,'baseVersion is not advanced on conflict');
  assert.equal(serializedDraft(app).document.fields.theme,'Conflit autosave','the draft is preserved');
  // Autosave stays suspended until the user resolves.
  editTheme(ui,'Après conflit');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,1,'suspended autosave sends nothing more');
  // Resolution: the banner action opens the four-choice dialog, overwriting clears it.
  ui.page.$('#resolveTrainingCloudConflict').click();
  await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
  assert.match(ui.page.$('#trainingRecoveryTitle').textContent,/modifiée ailleurs/);
  recoveryButton(ui,'Écraser avec ma version').click();
  await settle();
  assert.equal(ui.page.$('#trainingCloudConflictNotice').classList.contains('hidden'),true);
  assert.equal(app.trainingCloudState.conflict,null);
  assert.equal(ui.tablesRef.training_sessions[0].theme,'Après conflit');
});

test('a manual save on conflict still opens the resolution dialog directly',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].version=5;
  editTheme(ui,'Conflit manuel');
  await app.saveTrainingSession();await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),false);
  assert.equal(ui.page.$('#trainingCloudConflictNotice').classList.contains('hidden'),false,'the banner is shown too');
});

test('leaving the editor with unsynced changes preserves the draft',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  // Force the unsyncable path so leaving asks the coach instead of auto-saving.
  ui.page.$('#trainingGroup').value='';
  editTheme(ui,'Non synchronisé');
  ui.page.$('#cancelTraining').click();
  await settle();
  assert.equal(ui.page.$('#trainingUnsavedPopup').classList.contains('hidden'),false,'the leave guard is shown');
  ui.page.$('#trainingUnsavedKeep').click();
  await settle();
  const list=app.trainingLocalState.store.list({userId:'u1',workspaceId:'w1'});
  assert.ok(list.records.some(record=>record.document.fields.theme==='Non synchronisé'),'the unsynced edit is preserved as a draft');
});

// --- Lot C1-fix : équipe cohérente avec le workspace historique de la séance -----
// Un groupe peut posséder des séances dans plusieurs workspaces. La sauvegarde d'une
// séance existante doit rester dans son workspace d'origine et réutiliser son équipe
// historique, jamais celle du workspace actif de l'entraîneur.

test('an existing session in another workspace autosaves with its historical team',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  // The session and its team live in w2 while the active workspace is w1.
  ui.tablesRef.training_sessions[0].workspace_id='w2';
  ui.tablesRef.training_sessions[0].team_id='t2';
  const recent=app.trainingState.recentSessions.find(session=>session.id==='s1');
  recent.workspace_id='w2';recent.team_id='t2';
  await app.editTrainingSessionById('s1',{skipRecovery:true});
  await settle();
  const teamsBefore=ui.tablesRef.teams.length;
  editTheme(ui,'Séance inter-workspace');
  await runCloudAutosave(ui);
  assert.equal(cloudStatus(ui),'saved');
  const call=rpcCalls(ui).at(-1);
  assert.equal(call.values.p_team_id,'t2','the historical team is reused');
  assert.equal(call.values.p_workspace_id,null,'the existing workspace is preserved');
  assert.equal(call.values.p_force,false);
  assert.equal(ui.tablesRef.training_sessions[0].workspace_id,'w2','the session workspace never changes');
  assert.equal(ui.tablesRef.training_sessions[0].team_id,'t2');
  assert.equal(ui.tablesRef.teams.length,teamsBefore,'no phantom team is created in the active workspace');
});

test('an existing session whose team cannot be resolved keeps the draft and reports an explicit error',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].team_id=null;
  app.trainingState.sessionTeamId=null;
  editTheme(ui,'Équipe absente');
  await app.saveTrainingSession();await settle();
  assert.equal(rpcCalls(ui).length,0,'nothing is written without a resolvable team');
  assert.match(ui.page.$('#trainingCloudStatus').textContent,/Équipe de la séance introuvable/);
  const draft=serializedDraft(app);
  assert.equal(draft.document.fields.theme,'Équipe absente','the local draft is preserved');
  assert.equal(draft.sessionId,'s1');
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('starting a new session after a cross-workspace one uses the active workspace team',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_sessions[0].workspace_id='w2';
  ui.tablesRef.training_sessions[0].team_id='t2';
  const recent=app.trainingState.recentSessions.find(session=>session.id==='s1');
  recent.workspace_id='w2';recent.team_id='t2';
  await app.editTrainingSessionById('s1',{skipRecovery:true});
  await settle();
  assert.equal(app.trainingState.sessionTeamId,'t2');
  await app.startNewTraining();
  await settle();
  assert.equal(app.trainingState.sessionTeamId,null,'the historical context is cleared');
  assert.equal(app.trainingState.sessionWorkspaceId,null);
  editTheme(ui,'Nouvelle séance');
  await app.saveTrainingSession();await settle();
  const call=rpcCalls(ui).at(-1);
  assert.equal(call.values.p_session_id,null);
  assert.equal(call.values.p_workspace_id,'w1');
  assert.equal(call.values.p_team_id,'t1','new sessions use the active workspace team');
});

test('a completed autosave followed by returning home offers no recovery on reopen',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  editTheme(ui,'Autosave complet');
  await runCloudAutosave(ui);
  assert.equal(cloudStatus(ui),'saved');
  assert.equal(app.trainingSessionIsDirty(),false);
  // Return to the training home, then reopen the very same session.
  await app.openTrainingModule();
  await settle();
  assert.equal(ui.page.$('#trainingHome').classList.contains('hidden'),false);
  await app.editTrainingSessionById('s1');
  await settle();
  assert.equal(ui.page.$('#trainingRecoveryPopup').classList.contains('hidden'),true,'no false draft recovery on reopen');
  assert.equal(app.trainingLocalState.revision,0,'no lingering local revision');
});

// --- Lot C2 : bail exclusif par utilisateur + instance + jeton ----------------

test('opening an existing session acquires a lease and starts one heartbeat',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  assert.equal(app.trainingLeaseState.status,'owned');
  assert.equal(app.trainingLeaseState.sessionId,'s1');
  assert.ok(app.trainingLeaseState.token);
  assert.equal(ui.page.$('#trainingTheme').disabled,false);
  assert.equal(ui.mutationsRef.filter(m=>m.mode==='acquire_training_session_lease').length,1);
  assert.equal([...ui.page.timers.values()].filter(timer=>timer.kind==='timeout'&&timer.delay===30000).length,1);
});

test('a lease held by another instance makes the editor read-only and suppresses autosave',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  await app.releaseTrainingSessionLease();
  ui.tablesRef.training_session_leases.push({session_id:'s1',user_id:'u1',instance_id:'other-tab',lease_token:'other-token',expires_at:'2026-03-04T10:01:30.000Z'});
  await app.acquireTrainingSessionLease('s1');await settle();
  assert.equal(app.trainingLeaseState.status,'readonly');
  assert.equal(ui.page.$('#trainingTheme').disabled,true);
  const saves=rpcCalls(ui).length;
  editTheme(ui,'Ne doit pas partir');
  await runCloudAutosave(ui);
  assert.equal(rpcCalls(ui).length,saves,'read-only never schedules a cloud save');
  assert.equal([...ui.page.timers.values()].filter(timer=>timer.kind==='timeout'&&timer.delay===15000).length,1);
});

test('lease loss captures typed values before read-only and a late heartbeat cannot reactivate editing',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  ui.page.$('#trainingTheme').value='Saisie avant perte';
  let resolveRenew;
  const realRpc=app.db.rpc;
  app.db.rpc=async(name,params)=>name==='renew_training_session_lease'
    ?new Promise(resolve=>{resolveRenew=resolve})
    :realRpc(name,params);
  const heartbeat=[...ui.page.timers.entries()].find(([,timer])=>timer.kind==='timeout'&&timer.delay===30000);
  assert.ok(heartbeat);ui.page.timers.delete(heartbeat[0]);const late=heartbeat[1].callback();await settle();
  await app.loseTrainingSessionLease();
  assert.equal(serializedDraft(app).document.fields.theme,'Saisie avant perte');
  assert.equal(app.trainingLeaseState.status,'lost');
  assert.equal(ui.page.$('#trainingTheme').disabled,true);
  resolveRenew({data:[{status:'renewed',expires_at:'2026-03-04T10:03:00.000Z'}],error:null});
  await late;await settle();
  assert.equal(app.trainingLeaseState.status,'lost','the stale response is ignored by epoch');
  assert.equal(ui.page.$('#trainingTheme').disabled,true);
});

test('creating a session returns its lease atomically before another cloud save',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  editTheme(ui,'Création avec bail');
  await app.saveTrainingSession();await settle();
  const first=rpcCalls(ui).at(-1);
  assert.equal(first.values.p_session_id,null);
  assert.equal(first.values.p_lease_token,null);
  assert.equal(first.values.p_editor_instance_id,app.trainingLeaseState.instanceId);
  assert.equal(app.trainingLeaseState.status,'owned');
  const token=app.trainingLeaseState.token;assert.ok(token);
  editTheme(ui,'Deuxième sauvegarde');
  await app.saveTrainingSession();await settle();
  assert.equal(rpcCalls(ui).at(-1).values.p_lease_token,token,'subsequent writes present the issued token');
});

test('finishing while the initial creation is in flight waits for the lease before leaving',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);editTheme(ui,'Création en cours');
  const realRpc=app.db.rpc;let release;
  app.db.rpc=async(name,params)=>name==='save_training_session_with_attendance_choices'
    ?new Promise(resolve=>{release=()=>realRpc(name,params).then(resolve)})
    :realRpc(name,params);
  const saving=app.saveTrainingSession();await settle();
  assert.equal(app.trainingLeaseState.status,'pending');
  ui.page.$('#cancelTraining').click();await settle();
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),false,'navigation waits for the in-flight creation');
  assert.equal(app.trainingSaveInFlight,true,'the creation is still the only save in flight');
  release();await saving;await settle();await settle();
  assert.equal(rpcCalls(ui).length,1,'the in-flight creation is not duplicated');
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true,'the editor closes once the creation completes');
  assert.equal(app.trainingLeaseState.status,'idle','closing releases the lease');
});

// --- Bouton unique « Terminer l'édition » ------------------------------------

test('finishing a synced session leaves without any new save',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  assert.equal(rpcCalls(ui).length,0);
  ui.page.$('#cancelTraining').click();await settle();await settle();
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true);
  assert.equal(rpcCalls(ui).length,0,'a clean session is never re-sent');
  assert.equal(app.trainingLeaseState.status,'idle','the lease is released on leaving');
});

test('finishing during the autosave debounce flushes the pending edit once',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  editTheme(ui,'Envoi immédiat');
  assert.equal(cloudStatus(ui),'pending','the debounce is armed but not fired');
  ui.page.$('#cancelTraining').click();await settle();await settle();
  assert.equal(rpcCalls(ui).length,1,'the pending edit is flushed exactly once');
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true);
  assert.equal(ui.page.$('#trainingUnsavedPopup').classList.contains('hidden'),true);
});

test('finishing re-checks an edit made while the save was in flight',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const real=app.db.rpc;let release;const gate=new Promise(resolve=>{release=resolve});
  app.db.rpc=async(name,params)=>{if(name==='save_training_session_with_attendance_choices')await gate;return real(name,params)};
  editTheme(ui,'Première');
  const saving=app.saveTrainingSession();await settle();
  ui.page.$('#cancelTraining').click();await settle();
  editTheme(ui,'Pendant l’attente');
  release();await saving;await settle();await settle();
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),false,'an edit during the wait keeps the editor open');
  assert.equal(ui.page.$('#trainingUnsavedPopup').classList.contains('hidden'),false,'the coach is asked about the new edit');
  assert.equal(app.trainingSessionIsDirty(),true);
});

test('finishing with a failing save keeps the draft and never reports synchronised',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const real=app.db.rpc;
  app.db.rpc=async(name,params)=>(name==='save_training_session_with_attendance_choices'?{data:null,error:{message:'réseau indisponible'}}:real(name,params));
  editTheme(ui,'À conserver');
  ui.page.$('#cancelTraining').click();await settle();await settle();
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),false,'the editor stays open when the save failed');
  assert.ok(['error','offline'].includes(cloudStatus(ui)),'no false synchronised state');
  assert.equal(app.trainingSessionIsDirty(),true);
  assert.equal(serializedDraft(app).document.fields.theme,'À conserver','the draft is preserved');
});

test('a read-only observer sees Retour and leaves without saving',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  await app.releaseTrainingSessionLease();
  ui.tablesRef.training_session_leases.push({session_id:'s1',user_id:'u1',instance_id:'other-tab',lease_token:'other-token',expires_at:'2026-03-04T10:01:30.000Z'});
  await app.acquireTrainingSessionLease('s1');await settle();
  assert.equal(app.trainingLeaseState.status,'readonly');
  assert.equal(ui.page.$('#cancelTraining').textContent,'← Retour');
  const before=rpcCalls(ui).length;
  ui.page.$('#cancelTraining').click();await settle();await settle();
  assert.equal(ui.page.$('#trainingSession').classList.contains('hidden'),true);
  assert.equal(rpcCalls(ui).length,before,'a read-only observer never saves');
});

// --- G2.1 : occurrences, identifiants canoniques et provenance tactique ---

async function openDuplicateSource(ui,{occurrences,exerciseOccurrenceId}){
  const {client,tables,mutations}=store({writable:true});
  ui.tablesRef=tables;ui.mutationsRef=mutations;
  ui.page=await loadPage('training',{client});
  const app=await boot(ui);
  await app.startNewTraining();
  const notes=app.packTrainingNotes('Observations',planFixture());
  app.trainingState.recentSessions=[{id:'s1',trained_on:'2026-03-04',group_id:GROUP_ID,theme:'T',label:'T',duration_minutes:60,notes,version:1,updated_at:'2026-03-04T10:00:00Z',workspace_id:'w1',team_id:'t1'}];
  tables.training_session_exercises=[{session_id:'s1',position:1,variant:null,target:null,focus:null,occurrence_id:exerciseOccurrenceId,exercise:EXERCISE}];
  tables.training_exercise_occurrences=occurrences;
  await app.duplicateTrainingSessionById('s1');
  await settle();
  return app;
}

test('G2: the save sends p_occurrences derived from canonical editor identifiers',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const manual=app.trainingState.sessionExercises.find(e=>e.id==='ex1');
  assert.ok(app.isTrainingOccurrenceId(manual.occurrenceId),'a manual exercise gets a canonical occurrence uuid');
  const blockIds=app.trainingState.planBlocks.map(b=>b.id);
  assert.ok(blockIds.every(id=>app.isTrainingOccurrenceId(id)),'plan blocks carry canonical uuids');
  await app.saveTrainingSession();
  await settle();
  const call=rpcCalls(ui).at(-1);
  assert.ok(call,'the G2 RPC was called');
  const occurrences=call.values.p_occurrences;
  assert.ok(Array.isArray(occurrences),'p_occurrences is always sent');
  assert.equal(occurrences.length,app.trainingState.planBlocks.length+1);
  const manualEntry=occurrences.find(o=>o.id===manual.occurrenceId);
  assert.equal(manualEntry.kind,'manual_stat');
  assert.equal(manualEntry.exercise_id,'ex1');
  assert.equal(manualEntry.collects_stats,true);
  assert.equal(manualEntry.stats_position,1);
  assert.deepEqual(Array.from(occurrences.filter(o=>o.kind==='plan_block').map(o=>o.id)).sort(),Array.from(blockIds).sort());
});

test('G2: duplicated session copies tactical provenance only from active source occurrences',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const A='aaaaaaaa-0000-4000-8000-000000000001';
  const app=await openDuplicateSource(ui,{exerciseOccurrenceId:A,occurrences:[{id:A,session_id:'s1',active:true}]});
  const exercise=app.trainingState.sessionExercises.find(e=>e.id==='ex1');
  assert.equal(exercise.copyDiagramsFromSessionId,'s1');
  assert.equal(exercise.copyDiagramsFromOccurrenceId,A);
  assert.notEqual(exercise.occurrenceId,A,'the copy gets its own occurrence uuid');
});

test('G2: duplicated session omits tactical provenance for inactive source occurrences',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const B='bbbbbbbb-0000-4000-8000-000000000002';
  const app=await openDuplicateSource(ui,{exerciseOccurrenceId:B,occurrences:[{id:B,session_id:'s1',active:false}]});
  const exercise=app.trainingState.sessionExercises.find(e=>e.id==='ex1');
  assert.equal(exercise.copyDiagramsFromSessionId,null);
  assert.equal(exercise.copyDiagramsFromOccurrenceId,null);
});

// --- G2.2 : éditeur tactique intégré aux occurrences -------------------------

test('G2.2: creates, saves, reopens and updates a tactical diagram',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const occurrenceId='11111111-1111-4111-8111-111111111111';
  const editor=attachTacticalEditor(ui,app,occurrenceId);
  editor.document.objects.push(TacticalModel.createObject('ball'));
  const created=await app.saveTrainingTacticalDiagram();
  assert.equal(created.ok,true);assert.equal(created.record.version,1);
  assert.equal(ui.tablesRef.training_tactical_diagrams.length,1);
  assert.equal(editor.dirty,false,'successful save establishes a clean editor baseline');

  await app.loadTrainingTacticalDiagrams();
  assert.equal(app.trainingTacticalState.diagrams.length,1);
  const reopened=app.trainingTacticalState.diagrams[0];
  assert.equal(reopened.document.objects[0].type,'ball');
  app.trainingTacticalState.record=reopened;
  editor.document=TacticalModel.clone(reopened.document);editor.document.title='Schéma modifié';editor.dirty=true;
  const updated=await app.saveTrainingTacticalDiagram();
  assert.equal(updated.ok,true);assert.equal(updated.record.version,2);
  assert.equal(ui.tablesRef.training_tactical_diagrams[0].document.title,'Schéma modifié');
});

test('G2.2: supports multiple diagrams and isolates two occurrences',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  attachTacticalEditor(ui,app,first,TacticalModel.createDocument('Premier'));
  assert.equal((await app.saveTrainingTacticalDiagram()).ok,true);
  app.trainingTacticalState.record=null;
  attachTacticalEditor(ui,app,first,TacticalModel.createDocument('Deuxième'));
  assert.equal((await app.saveTrainingTacticalDiagram()).ok,true);
  attachTacticalEditor(ui,app,second,TacticalModel.createDocument('Autre occurrence'));
  app.trainingTacticalState.record=null;app.trainingTacticalState.diagrams=[];
  assert.equal((await app.saveTrainingTacticalDiagram()).ok,true);
  assert.equal(ui.tablesRef.training_tactical_diagrams.length,3);

  app.trainingTacticalState.occurrenceId=first;await app.loadTrainingTacticalDiagrams();
  assert.equal(app.trainingTacticalState.diagrams.map(row=>row.document.title).join(','),'Premier,Deuxième');
  app.trainingTacticalState.occurrenceId=second;await app.loadTrainingTacticalDiagrams();
  assert.equal(app.trainingTacticalState.diagrams.map(row=>row.document.title).join(','),'Autre occurrence');
});

test('G2.2: refuses a dirty close and tears down the embedded editor after confirmation',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const editor=attachTacticalEditor(ui,app,'11111111-1111-4111-8111-111111111111');
  app.$('#trainingTacticalEditor').classList.remove('hidden');
  app.$('#trainingTacticalFrame').src='tactical-editor.html?embedded=1';
  assert.equal(app.leaveTrainingTacticalEditor(),false,'default confirmation refusal keeps edits open');
  assert.equal(app.trainingTacticalState.editor,editor);
  ui.page.w.confirm=()=>true;
  assert.equal(app.leaveTrainingTacticalEditor(),true);
  assert.equal(app.trainingTacticalState.editor,null);
  assert.equal(app.$('#trainingTacticalFrame').getAttribute('src'),'about:blank','iframe teardown removes its event realm');
});

test('G2.2.1: returns directly to the session, preserves focus and blocks unsafe closes',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const origin=app.$('[data-plan-tactical]');origin.focus();
  app.trainingTacticalState.previousFocus=origin;
  app.$('#trainingTacticalPopup').classList.remove('hidden');
  app.$('#trainingTacticalEditor').classList.remove('hidden');
  const editor=attachTacticalEditor(ui,app,'11111111-1111-4111-8111-111111111111');
  app.$('#trainingTacticalFrame').src='tactical-editor.html?embedded=1';

  app.trainingTacticalState.saving=true;
  assert.equal(app.closeTrainingTacticalDiagrams(),false,'an in-flight save blocks the direct return');
  assert.equal(app.$('#trainingTacticalPopup').classList.contains('hidden'),false);
  app.trainingTacticalState.saving=false;

  assert.equal(app.closeTrainingTacticalDiagrams(),false,'cancelling the dirty confirmation keeps the document open');
  assert.equal(app.trainingTacticalState.editor,editor);
  ui.page.w.confirm=()=>true;
  assert.equal(app.closeTrainingTacticalDiagrams(),true);
  assert.equal(app.$('#trainingTacticalPopup').classList.contains('hidden'),true);
  assert.equal(app.$('#trainingTacticalFrame').getAttribute('src'),'about:blank');
  assert.equal(ui.page.w.document.activeElement,origin,'focus returns to the exercise action without rerendering the session');
});

test('G2.2.1: the dedicated action closes a saved diagram without returning to the list',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const origin=app.$('[data-plan-tactical]');
  app.trainingTacticalState.previousFocus=origin;
  app.$('#trainingTacticalPopup').classList.remove('hidden');
  app.$('#trainingTacticalManager').classList.add('hidden');
  app.$('#trainingTacticalEditor').classList.remove('hidden');
  const editor=attachTacticalEditor(ui,app,'11111111-1111-4111-8111-111111111111');
  editor.dirty=false;

  app.$('#returnTrainingTactical').click();
  assert.equal(app.$('#trainingTacticalPopup').classList.contains('hidden'),true);
  assert.equal(app.trainingTacticalState.editor,null);
  assert.equal(ui.page.w.document.activeElement,origin);
});

test('G2.2: network failure, version conflict and lost lease preserve editor changes',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const occurrenceId='11111111-1111-4111-8111-111111111111';
  const editor=attachTacticalEditor(ui,app,occurrenceId,TacticalModel.createDocument('À conserver'));
  const real=app.db.rpc;
  app.db.rpc=async(name,params)=>name==='save_training_tactical_diagram'?{data:null,error:{message:'réseau indisponible'}}:real(name,params);
  const network=await app.saveTrainingTacticalDiagram();
  assert.equal(network.kind,'network');assert.equal(editor.dirty,true);assert.equal(editor.document.title,'À conserver');

  app.db.rpc=real;
  const created=await app.saveTrainingTacticalDiagram();assert.equal(created.ok,true);
  editor.document.title='Conflit local';editor.dirty=true;app.trainingTacticalState.record=created.record;
  ui.tablesRef.training_tactical_diagrams[0].version=5;
  const conflict=await app.saveTrainingTacticalDiagram();
  assert.equal(conflict.kind,'conflict');assert.equal(editor.dirty,true);assert.equal(editor.document.title,'Conflit local');

  app.trainingTacticalState.record=null;ui.tablesRef.training_session_leases=[];
  const lease=await app.saveTrainingTacticalDiagram();
  assert.equal(lease.kind,'lease');assert.equal(editor.dirty,true);assert.equal(app.trainingLeaseState.status,'lost');
});

test('G2.2: plan blocks and statistical exercises expose the same occurrence action',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const calls=[];app.openTrainingTacticalDiagrams=(occurrenceId,title)=>calls.push({occurrenceId,title});
  const plan=app.trainingState.planBlocks.find(block=>!block.draft),draft=app.trainingState.planBlocks.find(block=>block.draft);
  ui.page.w.document.querySelector(`[data-plan-id="${plan.id}"] [data-plan-tactical]`).click();
  ui.page.w.document.querySelector(`[data-plan-id="${draft.id}"] [data-draft-tactical]`).click();
  ui.page.w.document.querySelector('[data-exercise-card] [data-tactical]').click();
  assert.deepEqual(calls.map(call=>call.occurrenceId),[plan.id,draft.id,app.trainingState.sessionExercises[0].occurrenceId]);
});

test('G2.3: renders lightweight thumbnails and opens the diagram selected from its preview card',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const occurrenceId='11111111-1111-4111-8111-111111111111';
  const first=TacticalModel.createDocument('Placement');first.objects.push(TacticalModel.createObject('player',{x:250,y:300}));
  attachTacticalEditor(ui,app,occurrenceId,first);assert.equal((await app.saveTrainingTacticalDiagram()).ok,true);
  const second=TacticalModel.createDocument('Trajectoire');second.objects.push(TacticalModel.createObject('ball',{x:700,y:650}));
  app.trainingTacticalState.record=null;attachTacticalEditor(ui,app,occurrenceId,second);assert.equal((await app.saveTrainingTacticalDiagram()).ok,true);
  app.renderTrainingTacticalManager();runTacticalThumbnailRenders(ui);

  const previews=[...app.$('#trainingTacticalList').querySelectorAll('[data-training-tactical-preview]')];
  assert.equal(previews.length,2);assert.ok(previews.every(preview=>preview.dataset.state==='ready'&&preview.querySelector('svg')));
  let opened=null;app.openTrainingTacticalEditor=record=>{opened=record};
  app.$(`[data-training-tactical-open="${app.trainingTacticalState.diagrams[1].id}"]`).click();
  assert.equal(opened.document.title,'Trajectoire');

  app.trainingTacticalState.diagrams.push({id:'broken',document:{title:'Invalide'},position:2,version:1});
  app.renderTrainingTacticalManager();runTacticalThumbnailRenders(ui);
  assert.equal(app.$('[data-training-tactical-preview="broken"]').dataset.state,'error');
  assert.equal(app.$('[data-training-tactical-preview="broken"]').textContent,'Aperçu indisponible');
});

test('G2.3: renames, duplicates independently and deletes only after server confirmation',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const block=app.trainingState.planBlocks.find(item=>!item.draft);block.expanded=true;
  const occurrenceId=block.id;
  const document=TacticalModel.createDocument('Original');document.objects.push(TacticalModel.createObject('zone'));
  attachTacticalEditor(ui,app,occurrenceId,document);const created=await app.saveTrainingTacticalDiagram();assert.equal(created.ok,true);
  const originalId=created.record.id,originalDocumentId=created.record.document.id;
  app.renderTrainingPlan();runTacticalThumbnailRenders(ui);
  assert.equal(app.$(`[data-plan-id="${occurrenceId}"] .trainingTacticalInlineCard`).textContent.trim().endsWith('Original'),true);

  ui.page.w.prompt=()=> 'Nouveau titre';
  const renamed=await app.renameTrainingTacticalDiagram(originalId);
  assert.equal(renamed.ok,true);assert.equal(renamed.record.id,originalId);assert.equal(renamed.record.document.title,'Nouveau titre');
  assert.match(app.$(`[data-plan-id="${occurrenceId}"] .trainingTacticalInlineCard`).textContent,/Nouveau titre/);

  const duplicated=await app.duplicateTrainingTacticalDiagram(originalId);
  assert.equal(duplicated.ok,true);assert.notEqual(duplicated.record.id,originalId);assert.notEqual(duplicated.record.document.id,originalDocumentId);
  assert.deepEqual(duplicated.record.document.objects,renamed.record.document.objects);
  assert.equal(app.$(`[data-plan-id="${occurrenceId}"]`).querySelectorAll('.trainingTacticalInlineCard').length,2);
  duplicated.record.document.objects[0].x+=100;
  assert.notEqual(duplicated.record.document.objects[0].x,renamed.record.document.objects[0].x,'the copy does not share its JSON object graph');

  ui.page.w.confirm=()=>false;
  assert.equal((await app.deleteTrainingTacticalDiagram(duplicated.record.id)).kind,'cancelled');
  assert.equal(ui.tablesRef.training_tactical_diagrams.length,2);
  ui.page.w.confirm=()=>true;
  assert.equal((await app.deleteTrainingTacticalDiagram(duplicated.record.id)).ok,true);
  assert.equal(app.trainingTacticalState.diagrams.map(item=>item.id).join(','),originalId);
  assert.equal(ui.tablesRef.training_tactical_diagrams.map(item=>item.id).join(','),originalId);
  assert.equal(app.$(`[data-plan-id="${occurrenceId}"]`).querySelectorAll('.trainingTacticalInlineCard').length,1);
});

test('G2.3: network, version and lease failures preserve tactical records',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const occurrenceId='11111111-1111-4111-8111-111111111111';
  attachTacticalEditor(ui,app,occurrenceId,TacticalModel.createDocument('À préserver'));
  const created=await app.saveTrainingTacticalDiagram();assert.equal(created.ok,true);
  const original=JSON.stringify(app.trainingTacticalState.diagrams);
  ui.page.w.confirm=()=>true;

  ui.tablesRef.training_tactical_diagrams[0].version=7;
  const conflict=await app.deleteTrainingTacticalDiagram(created.record.id);
  assert.equal(conflict.kind,'conflict');assert.equal(JSON.stringify(app.trainingTacticalState.diagrams),original);

  ui.tablesRef.training_tactical_diagrams[0].version=created.record.version;
  const real=app.db.rpc;app.db.rpc=async(name,params)=>name==='delete_training_tactical_diagram'?{data:null,error:{message:'réseau indisponible'}}:real(name,params);
  const network=await app.deleteTrainingTacticalDiagram(created.record.id);
  assert.equal(network.kind,'network');assert.equal(JSON.stringify(app.trainingTacticalState.diagrams),original);

  app.db.rpc=real;ui.tablesRef.training_session_leases=[];
  const lease=await app.deleteTrainingTacticalDiagram(created.record.id);
  assert.equal(lease.kind,'lease');assert.equal(app.trainingTacticalState.diagrams.length,1);assert.equal(app.trainingLeaseState.status,'lost');
});

test('G2.3.1: inline galleries stay hidden when empty and isolate matching catalogue occurrences',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const first=app.trainingState.planBlocks.find(item=>!item.draft),second={...first,id:app.newUuid(),title:'Même exercice 2',expanded:false,start:'13:45'};
  first.sourceType='library';first.exerciseId='ex1';first.expanded=true;second.sourceType='library';second.exerciseId='ex1';
  app.trainingState.planBlocks=[first,second];app.trainingState.persistedOccurrenceIds.add(first.id);app.trainingState.persistedOccurrenceIds.add(second.id);
  app.setTrainingTacticalSessionCache('s1',[]);app.renderTrainingPlan();
  const firstCard=app.$(`[data-plan-id="${first.id}"]`);
  assert.equal(firstCard.querySelector('.trainingTacticalInlineGallery'),null,'no empty gallery is rendered');
  assert.ok(firstCard.querySelector('[data-training-tactical-add]'),'an editable empty occurrence keeps a simple add action');
  assert.equal(firstCard.querySelector('[data-training-tactical-mode="badge"]').textContent,'');

  const firstDocument=TacticalModel.createDocument('Occurrence A'),secondDocument=TacticalModel.createDocument('Occurrence B');
  app.setTrainingTacticalSessionCache('s1',[
    {id:'inline-a',session_id:'s1',occurrence_id:first.id,document:firstDocument,position:0,version:1},
    {id:'inline-b',session_id:'s1',occurrence_id:second.id,document:secondDocument,position:0,version:1}
  ]);
  app.renderTrainingPlan();runTacticalThumbnailRenders(ui);
  const renderedFirst=app.$(`[data-plan-id="${first.id}"]`),renderedSecond=app.$(`[data-plan-id="${second.id}"]`);
  assert.match(renderedFirst.querySelector('[data-training-tactical-mode="badge"]').textContent,/1 schéma/);
  assert.match(renderedSecond.querySelector('[data-training-tactical-mode="badge"]').textContent,/1 schéma/);
  assert.match(renderedFirst.querySelector('.trainingTacticalInlineCard').textContent,/Occurrence A/);
  assert.equal(renderedFirst.textContent.includes('Occurrence B'),false,'same catalogue exercise does not merge occurrence diagrams');
  assert.equal(renderedSecond.querySelector('.trainingTacticalInlineGallery'),null,'collapsed blocks render only the counter');

  let direct=null;app.openTrainingTacticalDiagrams=(occurrenceId,title,options)=>{direct={occurrenceId,title,options}};
  renderedFirst.querySelector('.trainingTacticalInlineCard').click();
  assert.equal(direct.occurrenceId,first.id);assert.equal(direct.options.diagramId,'inline-a');
});

test('G2.3.1: one grouped query feeds repeated renders and stale session responses are ignored',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const groupedReads=()=>ui.mutationsRef.filter(call=>call.table==='training_tactical_diagrams'&&call.mode==='select').length;
  assert.equal(groupedReads(),1,'opening a session performs one grouped tactical read');
  app.renderTrainingPlan();app.renderTrainingPlan();app.renderTrainingExerciseCards();
  assert.equal(groupedReads(),1,'block and exercise rerenders never issue tactical reads');
  const source=app.trainingState.planBlocks.find(item=>!item.draft);
  const newBlock={...source,id:app.newUuid(),title:'Nouvelle occurrence',expanded:true,start:'15:00'};
  app.trainingState.planBlocks.push(newBlock);app.renderTrainingPlan();
  assert.equal(app.$(`[data-plan-id="${newBlock.id}"] [data-training-tactical-add]`),null,'an unpersisted occurrence has no write action');
  ui.page.$('#trainingTheme').value='Sauvegarde sans changement tactique';
  await app.saveTrainingSession();await settle();
  assert.equal(groupedReads(),1,'an ordinary session save keeps the authoritative tactical cache');
  assert.ok(app.$(`[data-plan-id="${newBlock.id}"] [data-training-tactical-add]`),'the first save enables the new occurrence inline action');

  const realFrom=app.db.from.bind(app.db);let resolveLate;
  app.db.from=table=>{
    if(table!=='training_tactical_diagrams')return realFrom(table);
    const query={select(){return query},eq(){return query},order(){return query},then(resolve){resolveLate=resolve}};return query;
  };
  const pending=app.loadTrainingTacticalSessionDiagrams('s1',{force:true});
  await settle();
  app.trainingState.currentSessionId='s2';app.resetTrainingTacticalSessionCache();
  resolveLate({data:[{id:'late',occurrence_id:'old',document:TacticalModel.createDocument('Périmé'),position:0,version:1}],error:null});
  await pending;
  assert.equal(app.trainingTacticalState.cacheSessionId,null);assert.equal(app.trainingTacticalState.diagramsByOccurrence.size,0);
});

test('G2.3.1: tactical mutations invalidate stale grouped reads and preserve edits made during save',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true}),occurrenceId=app.trainingState.planBlocks.find(item=>!item.draft).id;
  const initial={id:'race-diagram',occurrence_id:occurrenceId,document:TacticalModel.createDocument('Initial'),position:0,version:1};
  app.trainingState.persistedOccurrenceIds.add(occurrenceId);app.setTrainingTacticalSessionCache('s1',[initial]);

  const realFrom=app.db.from.bind(app.db),resolvers=[];
  app.db.from=table=>{
    if(table!=='training_tactical_diagrams')return realFrom(table);
    const query={select(){return query},eq(){return query},order(){return query},then(resolve){resolvers.push(resolve)}};return query;
  };
  const pending=app.loadTrainingTacticalSessionDiagrams('s1',{force:true,required:true});await settle();
  const fresh={...initial,document:TacticalModel.createDocument('Récent'),version:2};
  app.updateTrainingTacticalOccurrenceCache(occurrenceId,[fresh]);
  resolvers[0]({data:[initial],error:null});await settle();
  assert.equal(resolvers.length,2,'a required grouped refresh is retried after local invalidation');
  resolvers[1]({data:[fresh,{id:'copied',occurrence_id:occurrenceId,document:TacticalModel.createDocument('Copié'),position:1,version:1}],error:null});await pending;
  assert.equal(app.trainingTacticalOccurrenceDiagrams(occurrenceId).map(item=>item.document.title).join(','),'Récent,Copié','the retry keeps the mutation and retrieves server-side copies');

  app.db.from=realFrom;
  const editor=attachTacticalEditor(ui,app,occurrenceId,TacticalModel.createDocument('Version envoyée'));
  app.trainingTacticalState.diagrams=[];app.trainingTacticalState.record=null;
  const realRpc=app.db.rpc.bind(app.db);let releaseSave;
  const saveGate=new Promise(resolve=>{releaseSave=resolve});
  app.db.rpc=async(name,params)=>{if(name==='save_training_tactical_diagram')await saveGate;return realRpc(name,params)};
  const saving=app.saveTrainingTacticalDiagram();await settle();
  editor.document.title='Modification plus récente';editor.dirty=true;releaseSave();
  const saved=await saving;
  assert.equal(saved.ok,true);assert.equal(editor.document.title,'Modification plus récente');assert.equal(editor.dirty,true,'the newer local edit remains unsaved');
  assert.equal(app.trainingTacticalState.record.document.title,'Version envoyée','the cache records the snapshot accepted by the server');
});

test('G2.3.1: diagrams remain consultable without a lease and lease loss locks a dirty editor',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const occurrenceId=app.trainingState.planBlocks.find(item=>!item.draft).id,document=TacticalModel.createDocument('Consultation');
  const record={id:'readonly-diagram',occurrence_id:occurrenceId,document,position:0,version:1};
  app.trainingState.persistedOccurrenceIds.add(occurrenceId);
  app.setTrainingTacticalSessionCache('s1',[record]);app.trainingTacticalState.occurrenceId=occurrenceId;app.trainingTacticalState.diagrams=[record];
  app.trainingLeaseState.token=null;app.setTrainingLeaseStatus('readonly',{holderName:'Autre coach'});app.renderTrainingTacticalManager();
  assert.equal(app.$('[data-training-tactical-open]').disabled,false,'consultation remains available');
  assert.equal(app.$('[data-training-tactical-rename]').disabled,true);assert.equal(app.$('#createTrainingTactical').disabled,true);
  app.openTrainingTacticalEditor(record);assert.equal(app.trainingTacticalState.record.id,record.id,'existing document can enter the embedded viewer');

  let readOnly=false;
  const editor={dirty:true,document:TacticalModel.clone(document),setReadOnly(value){readOnly=value},getDiagram(){return TacticalModel.clone(this.document)}};
  app.trainingTacticalState.editor=editor;app.$('#trainingTacticalEditor').classList.remove('hidden');
  const writesBefore=ui.mutationsRef.filter(call=>call.mode==='save_training_tactical_diagram').length;
  await app.loseTrainingSessionLease();
  assert.equal(readOnly,true);assert.equal(editor.dirty,true);assert.equal(editor.document.title,'Consultation');assert.equal(app.$('#saveTrainingTactical').disabled,true);
  const refused=await app.saveTrainingTacticalDiagram();assert.equal(refused.kind,'lease');
  assert.equal(ui.mutationsRef.filter(call=>call.mode==='save_training_tactical_diagram').length,writesBefore,'no RPC write bypasses read-only mode');
});

test('exercise deletion archives when has_history is missing',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  await app.fetchTrainingExercises();
  ui.page.w.confirm=()=>true;
  ui.tablesRef.exercise_usage.ex1={used:false,has_results:false};
  await app.changeExerciseLifecycleFromLibrary('ex1');
  const write=ui.mutationsRef.filter(m=>m.table==='exercises'&&['update','delete'].includes(m.mode)).at(-1);
  assert.equal(write.mode,'update','a missing has_history must archive, never delete');
  assert.equal(write.values.active,false);
});

test('exercise deletion proceeds only when has_history is explicitly false',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  await app.fetchTrainingExercises();
  ui.page.w.confirm=()=>true;
  ui.tablesRef.exercise_usage.ex1={used:false,has_results:false,has_history:false};
  await app.changeExerciseLifecycleFromLibrary('ex1');
  const write=ui.mutationsRef.filter(m=>m.table==='exercises'&&['update','delete'].includes(m.mode)).at(-1);
  assert.equal(write.mode,'delete');
});

test('training-live sends instance and token headers and PostgreSQL guards all live writes',()=>{
  const source=fs.readFileSync(path.join(root,'js/training-live.js'),'utf8');
  const migrationSource=fs.readFileSync(path.join(root,'supabase/migrations/20261010160000_training_session_edit_lease.sql'),'utf8');
  assert.match(source,/x-kb-editor-instance-id/);
  assert.match(source,/x-kb-lease-token/);
  assert.match(source,/acquire_training_session_lease/);
  assert.match(migrationSource,/trg_training_attendance_edit_lease/);
  assert.match(migrationSource,/trg_training_session_exercises_edit_lease/);
  assert.match(migrationSource,/trg_training_results_edit_lease/);
  assert.match(migrationSource,/trg_training_live_periods_edit_lease/);
  assert.match(migrationSource,/trg_training_live_events_edit_lease/);
});

test('the poll summary shows four named counts and starts only from the explicit action',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui,{existing:true});
  const original=app.db.rpc.bind(app.db);
  const calls=[];
  let startedAt=null;
  app.db.rpc=async(name,args)=>{
    calls.push(name);
    if(name==='get_training_attendance_poll')return {data:{is_open:!startedAt,started_at:startedAt,players:[
      {id:'p1',name:'Ana Ruiz',availability:'present'}, {id:'p2',name:'Bo Martin',availability:'absent'},
      {id:'p3',name:'Camille',availability:'unsure'}, {id:'p4',name:'Dana',availability:null}
    ]},error:null};
    if(name==='start_training_attendance_session'){
      startedAt='2026-03-04T10:00:00Z';
      return {data:{present:['p1'],version:2,started_at:startedAt,updated_at:startedAt},error:null};
    }
    return original(name,args);
  };
  const panel=ui.page.$('#trainingPoll');
  const toggled=new Promise(resolve=>panel.addEventListener('toggle',resolve,{once:true}));
  panel.open=true;await toggled;await settle();
  const summary=Array.from(panel.querySelectorAll('section'),section=>section.textContent);
  for(const [index,expected] of [/Présent \(1\).*Ana Ruiz/,/Absent \(1\).*Bo Martin/,/Incertain \(1\).*Camille/,/Sans réponse \(1\).*Dana/].entries())assert.match(summary[index],expected);
  assert.deepEqual(calls,['get_training_attendance_poll']);
  panel.querySelector('[data-poll-action="start"]').click();await settle();
  assert.equal(calls.filter(name=>name==='start_training_attendance_session').length,1);
  assert.equal(app.trainingLocalState.baseVersion,2);
  for(const action of ['start','trigger','open','publish','remind']){
    assert.equal(panel.querySelector(`[data-poll-action="${action}"]`),null);
  }
  assert.equal(panel.querySelector('[data-poll-player]'),null);
  assert.equal(panel.querySelectorAll('section').length,4);
  ui.page.$('#trainingAttendance input[value="p2"]').click();
  assert.equal(ui.page.$('#trainingAttendance input[value="p2"]').checked,true);
  assert.equal(calls.includes('answer_training_attendance_poll'),false);
  ui.page.$('#trainingAttendance input[value="p2"]').click();
  assert.equal(app.trainingSessionIsDirty(),false);
});

test('future date clears only automatic roster defaults in the ordinary new-session path',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const input=id=>ui.page.$(`#trainingAttendance input[value="${id}"]`);
  assert.equal(input('p1').checked,true);
  assert.equal(input('p2').checked,true);
  const date=ui.page.$('#trainingDate'),initialDate=date.value;
  const setDate=value=>{date.value=value;date.dispatchEvent(new ui.page.w.Event('change',{bubbles:true}))};
  setDate('16/01/2099');
  assert.equal(input('p1').checked,false);
  assert.equal(input('p2').checked,false);
  input('p2').click();
  setDate(initialDate);
  assert.equal(input('p1').checked,true);
  setDate('17/01/2099');
  assert.equal(input('p1').checked,false);
  assert.equal(input('p2').checked,true);
  const draft=app.trainingEditorDocument();
  await app.applyTrainingEditorDocument(draft,{loadPlayers:false});
  setDate(initialDate);
  assert.equal(input('p1').checked,true,'restored draft retains automatic provenance');
  setDate('17/01/2099');
  await app.saveTrainingSession();
  const save=rpcCalls(ui).at(-1);
  assert.equal(save.planned,true);
  assert.deepEqual(save.values.p_attendance.map(row=>[row.player_id,row.present]),[['p1',false],['p2',true]]);
  assert.equal(save.values.p_attendance[0].coach_choice,undefined);
  assert.equal(save.values.p_attendance[1].coach_choice,true);
});

for(const confirmPublish of [false,true]){
  test(`preparation and edits keep polling voluntary with Discord ${confirmPublish?'failure':'declined'}`,async t=>{
    const ui={};t.after(()=>ui.page?.close());
    const app=await open(ui,{duplicated:true});
    const original=app.db.rpc.bind(app.db),mutations=[];
    let poll=null,confirmations=0;
    app.db.rpc=async(name,args)=>{
      if(name==='get_training_attendance_poll')return {data:poll,error:null};
      if(name==='manage_training_attendance_poll_for_group'){
        mutations.push('open');
        poll={is_open:args.p_open,players:[]};
        return {error:null};
      }
      return original(name,args);
    };
    app.db.functions={invoke:async()=>{
      mutations.push('discord');
      return {error:{context:new Response(JSON.stringify({error:'Discord indisponible'}))}};
    }};
    ui.page.w.confirm=()=>{confirmations++;assert.equal(poll.is_open,true);return confirmPublish};
    const date=ui.page.$('#trainingDate');
    for(const [day,theme] of [['21/12/2098','Première préparation'],['22/12/2098','Préparation affinée']]){
      date.value=day;
      editTheme(ui,theme);
      await runCloudAutosave(ui);
    }
    assert.equal(rpcCalls(ui).length,2);
    assert.deepEqual(mutations,[]);
    assert.equal(confirmations,0);
    const panel=ui.page.$('#trainingPoll');
    const toggled=new Promise(resolve=>panel.addEventListener('toggle',resolve,{once:true}));
    panel.open=true;await toggled;await settle();
    assert.match(panel.querySelector('[data-poll-action="trigger"]').textContent,/Déclencher le sondage/);
    ui.page.$('#trainingPollDeadline').value='2098-12-22T19:00';
    editTheme(ui,'Dernière préparation');
    await runCloudAutosave(ui);
    assert.equal(ui.page.$('#trainingPollDeadline').value,'2098-12-22T19:00');
    assert.deepEqual(mutations,[]);
    panel.querySelector('[data-poll-action="trigger"]').click();await settle();
    assert.deepEqual(mutations,confirmPublish?['open','discord']:['open']);
    assert.equal(confirmations,1);
    assert.equal(poll.is_open,true);
    if(confirmPublish)assert.match(ui.page.$('#trainingPollStatus').textContent,/Discord indisponible.*reste ouvert/);
    poll.players=[{id:'p1',name:'Ana Ruiz',availability:'present'}];
    panel.querySelector('[data-poll-action="refresh"]').click();await settle();
    editTheme(ui,'Modification après ouverture');
    await runCloudAutosave(ui);await settle();
    assert.deepEqual(mutations,confirmPublish?['open','discord']:['open']);
    assert.match(panel.textContent,/Présent \(1\).*Ana Ruiz/s);
  });
}

test('issue 5 dates and draft restoration never turn a default into a coach choice',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await open(ui);
  const date=ui.page.$('#trainingDate'),today=date.value;
  const move=value=>{date.value=value;date.dispatchEvent(new ui.page.w.Event('change',{bubbles:true}))};
  move('20/12/2099');
  assert.equal(ui.page.w.document.querySelectorAll('#trainingAttendance input:checked').length,0);
  move(today);
  assert.equal(ui.page.w.document.querySelectorAll('#trainingAttendance input:checked').length,2);
  const first=ui.page.$('#trainingAttendance input[value="p1"]');
  first.click();first.click();
  assert.equal(app.trainingSessionIsDirty(),true,'reaffirming a default value is an explicit choice');
  const draft=app.trainingEditorDocument();
  await app.applyTrainingEditorDocument(draft,{loadPlayers:false});
  await app.saveTrainingSession();
  const saved=rpcCalls(ui).at(-1);
  assert.equal(saved.planned,false);
  assert.deepEqual(saved.values.p_attendance,[{player_id:'p1',present:true,coach_choice:true},{player_id:'p2',present:true}]);

  await app.startNewTraining({withoutAttendance:true});
  assert.equal(ui.page.w.document.querySelectorAll('#trainingAttendance input:checked').length,0);
  await app.saveTrainingSession();
  assert.equal(rpcCalls(ui).at(-1).planned,true);
  assert.ok(rpcCalls(ui).at(-1).values.p_attendance.every(row=>!row.present&&!row.coach_choice));
});

async function prepareGroupTransferEditor(ui,blocker=null){
  const app=await open(ui,{existing:true});
  ui.tablesRef.training_results=[];
  ui.tablesRef.coaching_group_coaches.push({user_id:'u1',role:'coach',group:{id:'g2',name:'Destination'}});
  ui.tablesRef.coaching_group_players.push({player_id:'p3',group_id:'g2',active:true,player:{id:'p3',display_name:'Camille'}});
  const real=app.db.rpc.bind(app.db);
  app.db.rpc=(name,args)=>name==='get_training_group_transfer_blocker'
    ?Promise.resolve({data:blocker,error:null}):real(name,args);
  await app.fetchMyGroups();
  await app.editTrainingSessionById('s1',{skipRecovery:true});
  await settle();
  return app;
}

test('issue 7 switches to unchecked target players, autosaves the complete preparation and keeps the draft on refusal',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await prepareGroupTransferEditor(ui);
  const real=app.db.rpc.bind(app.db),attempts=[];
  let reject=true;
  app.db.rpc=async(name,args)=>{
    if(name!=='save_training_preparation_group_transfer')return real(name,args);
    attempts.push(args);
    if(reject)return {error:{code:'23514',message:'Une référence de préparation est indisponible.'}};
    const row=ui.tablesRef.training_sessions[0];
    row.group_id=args.p_save.p_group_id;row.team_id='t-destination';row.notes=args.p_save.p_notes;row.version=3;
    ui.tablesRef.training_attendance=[];
    return {data:[{status:'saved',session_id:'s1',version:3,team_id:row.team_id,updated_at:row.updated_at}],error:null};
  };
  const select=ui.page.$('#trainingGroup');
  assert.equal(select.disabled,false);
  const originalPlanCount=app.trainingState.planBlocks.length;
  select.value='g2';await app.changeTrainingEditorGroup();
  assert.deepEqual(Array.from(ui.page.w.document.querySelectorAll('#trainingAttendance input'),item=>[item.value,item.checked,item.disabled]),
    [['p3',false,true]]);
  assert.equal(app.trainingState.planBlocks.length,originalPlanCount);
  assert.equal(serializedDraft(app).document.fields.transferSourceGroupId,'g1');
  await runCloudAutosave(ui);
  assert.equal(attempts.length,1);
  assert.equal(attempts[0].p_source_group,'g1');
  assert.equal(attempts[0].p_save.p_occurrences.length,originalPlanCount+1);
  assert.equal(serializedDraft(app).document.fields.groupId,'g2');
  assert.equal(ui.tablesRef.training_sessions[0].group_id,'g1');
  reject=false;
  await app.saveTrainingSession();await settle();
  assert.equal(app.trainingState.sessionGroupId,'g2');
  assert.equal(app.trainingState.sessionTeamId,'t-destination');
  assert.equal(ui.page.$('#trainingAttendance input').disabled,false);
  await app.fetchTrainingSessionParent('s1');
  await app.editTrainingSessionById('s1',{skipRecovery:true});
  assert.equal(ui.page.$('#trainingGroup').value,'g2');
  assert.equal(ui.page.$('#trainingAttendance input').checked,false);
  assert.equal(app.trainingState.planBlocks.length,originalPlanCount);
});

test('issue 7 locks the selector with the server reason and keeps unsaved source results intact',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await prepareGroupTransferEditor(ui,'Le groupe est verrouillé : un sondage a déjà été déclenché.');
  const select=ui.page.$('#trainingGroup');
  assert.equal(select.disabled,true);
  assert.match(ui.page.$('#trainingGroupStatus').textContent,/sondage/);
  select.value='g2';await app.changeTrainingEditorGroup();
  assert.equal(select.value,'g1');
  app.trainingState.groupTransferBlocker=null;
  app.applyTrainingLeaseControls();
  app.trainingState.resultDraft.unrecorded={note:'À conserver'};
  select.value='g2';await app.changeTrainingEditorGroup();
  assert.equal(select.value,'g1');
  assert.equal(app.trainingState.resultDraft.unrecorded.note,'À conserver');
  assert.match(ui.page.$('#trainingCloudStatus').textContent,/groupe d’origine/);
});

test('issue 7 keeps the original group and attendance visible for an ordinary session',async t=>{
  const ui={};t.after(()=>ui.page?.close());
  const app=await prepareGroupTransferEditor(ui,'Le groupe est verrouillé : cette séance n’est pas enregistrée comme une préparation.');
  const select=ui.page.$('#trainingGroup');
  const present=()=>Array.from(ui.page.w.document.querySelectorAll('#trainingAttendance input:checked'),item=>item.value);
  const original=present();
  assert.ok(original.length>0);
  assert.equal(select.disabled,true);
  assert.match(ui.page.$('#trainingGroupStatus').textContent,/pas enregistrée comme une préparation/);
  select.value='g2';await app.changeTrainingEditorGroup();
  assert.equal(select.value,'g1');
  assert.deepEqual(present(),original);
});

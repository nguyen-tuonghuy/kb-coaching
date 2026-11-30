/* Training plans, exercises and sessions. Shared explicit application context; no startup side effects. */
((app) => {
app.loadTrainingGroupPlayers = async function loadTrainingGroupPlayers(groupId){
  const token=++app.trainingState.playerLoadToken;
  const players=await app.fetchGroupPlayers(groupId);
  if(token!==app.trainingState.playerLoadToken)return false;
  app.trainingState.players=players;
  app.renderTrainingAttendance();app.renderHistoryPlayers();
  return true;
};

app.fetchTrainingPlayers = async function fetchTrainingPlayers(groupId=null){
  const gid=groupId||app.$('#trainingGroup')?.value||app.$('#historyGroup')?.value||app.groupState.groups[0]?.id||null;
  const token=++app.trainingState.playerLoadToken;
  if(gid){
    const [players,selections]=await Promise.all([app.fetchGroupPlayers(gid),app.fetchGroupSelections(gid)]);
    if(token!==app.trainingState.playerLoadToken)return false;
    app.trainingState.players=players;
    app.trainingState.selections=selections;
  }else{
    if(token!==app.trainingState.playerLoadToken)return false;
    app.trainingState.players=[];
    app.trainingState.selections=[];
  }
  app.renderTrainingAttendance();app.renderHistoryPlayers();app.populateTrainingAttendancePreset();
  if(app.$('#trainingAttendancePresetStatus'))app.$('#trainingAttendancePresetStatus').textContent='';
  return true;
};

app.hasPendingTrainingGroupTransfer=function hasPendingTrainingGroupTransfer(){
  const state=app.trainingState;
  return !!(state.currentSessionId&&state.sessionGroupId&&app.$('#trainingGroup').value!==state.sessionGroupId);
};

app.refreshTrainingGroupTransferStatus=async function refreshTrainingGroupTransferStatus(){
  const state=app.trainingState,id=state.currentSessionId,epoch=state.editorLoadToken;
  if(!id)return;
  const request=state.groupTransferRequest=(state.groupTransferRequest||0)+1;
  state.groupTransferBlocker=undefined;
  app.applyTrainingLeaseControls();
  let blocker;
  try{
    const {data,error}=await app.db.rpc('get_training_group_transfer_blocker',{p_session:id});
    if(error)throw error;
    blocker=data||null;
  }catch{
    blocker='Impossible de vérifier le changement de groupe. Rouvre la séance pour réessayer.';
  }
  if(request!==state.groupTransferRequest||id!==state.currentSessionId||epoch!==state.editorLoadToken)return;
  state.groupTransferBlocker=blocker;
  app.applyTrainingLeaseControls();
};

app.changeTrainingEditorGroup=async function changeTrainingEditorGroup(){
  const state=app.trainingState,local=app.trainingLocalState,select=app.$('#trainingGroup');
  const next=select.value,previous=app.trainingPreviousGroupId??state.sessionGroupId;
  if(next===previous)return;
  app.captureTrainingResultDraft();
  const existing=!!state.currentSessionId;
  const pendingResults=Object.values(state.resultDraft).some(row=>
    Object.values(row).some(value=>String(value??'').trim()));
  if(existing&&(!app.trainingLeaseCanMutate()||state.groupTransferBlocker!==null||pendingResults||!next)){
    select.value=previous;
    if(pendingResults)app.trainingStatus('Conserve les résultats saisis dans le groupe d’origine avant de changer de groupe.',true);
    else if(!next)app.trainingStatus('Choisis un groupe de destination.',true);
    return;
  }
  if(existing&&next!==state.sessionGroupId&&previous===state.sessionGroupId){
    state.attendanceBeforeGroupTransfer=app.trainingEditorDocument({capture:false}).attendance;
  }
  select.value=previous;
  if(previous!=null){
    const checkpoint=app.checkpointTrainingLocalDraft('Avant changement de groupe');
    if(!checkpoint.ok)return;
  }
  select.value=next;
  app.trainingPreviousGroupId=next;
  local.groupTransition=true;
  const transition=++state.groupTransitionToken,epoch=state.editorLoadToken;
  app.applyTrainingLeaseControls();
  try{
    const applied=await app.fetchTrainingPlayers(next);
    if(transition!==state.groupTransitionToken||epoch!==state.editorLoadToken||!applied)return;
    if(existing){
      const original=next===state.sessionGroupId?state.attendanceBeforeGroupTransfer:null;
      const byId=new Map((original||[]).map(item=>[item.playerId,item]));
      app.$$('#trainingAttendance input').forEach(input=>{
        const saved=byId.get(input.value);
        input.checked=!!saved?.present;
        if(saved?.coachChoice)input.dataset.coachChoice='true';
        else delete input.dataset.coachChoice;
      });
      if(original)state.attendanceBeforeGroupTransfer=null;
    }
    local.groupTransition=false;
    app.renderTrainingExerciseCards();
    app.persistTrainingLocalDraft({checkpointReason:'Changement de groupe'});
  }catch(error){
    if(transition!==state.groupTransitionToken||epoch!==state.editorLoadToken)return;
    select.value=previous;
    app.trainingPreviousGroupId=previous;
    app.trainingStatus(error.message||'Impossible de charger le groupe.',true);
  }finally{
    if(transition===state.groupTransitionToken&&epoch===state.editorLoadToken){
      local.groupTransition=false;
      app.applyTrainingLeaseControls();
    }
  }
};

app.populateTrainingAttendancePreset = function populateTrainingAttendancePreset(){
  const select=app.$('#trainingAttendancePreset');if(!select)return;
  const current=select.value;
  app.fillGroupSelectionSelect(select,app.trainingState.selections||[],{selectedId:current,allLabel:'Tout le groupe'});
  select.disabled=!(app.trainingState.players||[]).length;
};

app.applyTrainingAttendancePreset = function applyTrainingAttendancePreset(){
  if(!app.trainingLeaseCanMutate())return;
  const select=app.$('#trainingAttendancePreset'),status=app.$('#trainingAttendancePresetStatus');if(!select)return;
  const selectionId=select.value||'';
  const selection=selectionId?(app.trainingState.selections||[]).find(s=>s.id===selectionId):null;
  const allowed=selection?new Set(selection.player_ids||[]):null;
  app.$$('#trainingAttendance input').forEach(c=>{c.checked=allowed?allowed.has(c.value):true;markTrainingAttendanceChoice(c)});
  if(status)status.textContent=selection?`${selection.name} · ${selection.player_ids.length} joueur${selection.player_ids.length>1?'s':''} précoché${selection.player_ids.length>1?'s':''}.`:'Tout le groupe est précoché.';
  app.renderTrainingExerciseCards();
};

app.fetchTrainingExercises = async function fetchTrainingExercises({withProfiles=true}={}){
  // Catégories et exercices sont indépendants : une seule latence réseau au lieu de deux successives.
  const categoriesPromise=app.fetchExerciseCategories();
  const exercisesPromise=app.db.from('exercises').select('id,name,category,category_id,copied_from_exercise_id,measurement_type,description,objective,attack_instruction,defense_instruction,created_by,created_at,updated_by,updated_at,active').order('name');
  const [,result]=await Promise.all([categoriesPromise,exercisesPromise]);
  const {data,error}=result;
  if(error) throw error;
  app.trainingState.exercises=data||[];
  if(withProfiles)await app.fetchProfiles(app.trainingState.exercises.flatMap(ex=>[ex.created_by,ex.updated_by]));
  const sel=app.$('#trainingExerciseSelect');
  sel.innerHTML='<option value="">— Choisir —</option>';
  app.trainingState.exercises.filter(ex=>ex.active).forEach(ex=>{
    const o=document.createElement('option');o.value=ex.id;o.textContent=`${ex.name}${' · '+app.categoryLabel(ex)}`;sel.append(o);
  });
  app.renderExerciseLibrary();
};

app.openTrainingModule = async function openTrainingModule(){
  await app.releaseTrainingSessionLease();
  app.resetTrainingTacticalSessionCache?.();
  // Afficher immédiatement la page : les données arrivent ensuite sans bloquer le clic.
  app.hideMainModules();
  app.setMatchHeaderMode(false);app.$('#trainingHome').classList.remove('hidden');
  if(app.$('#trainingSavedSeasons'))app.$('#trainingSavedSeasons').innerHTML='<div class="small">Chargement des séances…</div>';
  // Brouillons locaux : lecture du localStorage seul, affichée avant tout appel
  // réseau pour rester visible même si les requêtes Supabase échouent.
  app.renderTrainingLocalHome();
  window.scrollTo({top:0,behavior:'instant'});

  try{
    if(!app.groupState.groups.length)await app.fetchMyGroups();

    // Données visibles prioritaires : exercices/catégories et séances partent en parallèle.
    await Promise.all([
      app.fetchTrainingExercises({withProfiles:false}),
      app.fetchRecentTrainingSessions({withProfiles:false})
    ]);
    app.renderTrainingSavedHome();
    app.renderTrainingLocalHome();
    app.startupTiming('séances et exercices affichés');

    // Les noms des auteurs sont secondaires : ils ne retardent plus l'affichage des séances.
    app.runStartupBackground('profils entraînement',async()=>{
      await app.fetchProfiles([
        ...app.trainingState.exercises.flatMap(ex=>[ex.created_by,ex.updated_by]),
        ...app.trainingState.recentSessions.flatMap(sess=>[sess.created_by,sess.updated_by])
      ]);
      app.renderExerciseLibrary();
    });
  }catch(e){app.handleError('openTrainingModule',e)}
};

const trainingDateInParis=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'});
function trainingDateIsFuture(date){
  return date>trainingDateInParis.format(new Date());
}

function markTrainingAttendanceChoice(input){
  delete input.dataset.attendanceDefault;
  if(!app.trainingState.attendanceStartedAt)input.dataset.coachChoice='true';
}

function updateTrainingAttendanceDefaults(){
  if(app.trainingState.currentSessionId||app.trainingState.planWithoutAttendance)return;
  let checked;
  try{checked=!trainingDateIsFuture(app.frInputToIso(app.$('#trainingDate').value))}
  catch{return}
  let changed=false;
  app.$$('#trainingAttendance input[data-attendance-default]').forEach(input=>{
    const previous=input.dataset.attendanceDefault==='true';
    if(input.checked!==previous){delete input.dataset.attendanceDefault;return}
    if(previous===checked)return;
    input.checked=checked;
    input.dataset.attendanceDefault=String(checked);
    changed=true;
  });
  if(changed)app.renderTrainingExerciseCards();
}

app.renderTrainingAttendance = function renderTrainingAttendance(){
  const box=app.$('#trainingAttendance'); if(!box)return; box.innerHTML='';
  if(!app.trainingState.players.length){box.innerHTML='<div class="small">Aucun joueur enregistré pour le moment.</div>';app.applyTrainingLeaseControls?.();return}
  app.trainingState.players.forEach(p=>{
    const l=document.createElement('label');l.className='check';
    const c=document.createElement('input');c.type='checkbox';c.value=p.id;c.dataset.name=p.display_name;c.checked=!app.trainingState.planWithoutAttendance;
    if(!app.trainingState.currentSessionId&&!app.trainingState.planWithoutAttendance)c.dataset.attendanceDefault='true';
    c.onchange=()=>{markTrainingAttendanceChoice(c);app.renderTrainingExerciseCards()};
    l.append(c,document.createTextNode(p.display_name));box.append(l);
  });
  updateTrainingAttendanceDefaults();
  app.applyTrainingLeaseControls?.();
};

app.trainingPresentPlayers = function trainingPresentPlayers(){
  return app.$$('#trainingAttendance input:checked').map(c=>({id:c.value,name:c.dataset.name}));
};

// Unsaved-work protection for the session editor. The snapshot projects only
// what a save actually persists, reusing the same field selection as
// packTrainingNotes(). Stable occurrence identifiers are persisted; presentation-only
// state (expanded, localKey, organizer mode) remains excluded.
app.trainingSessionSnapshot = function trainingSessionSnapshot(){
  app.captureTrainingResultDraft();
  app.captureTrainingPlan();
  app.ensureTrainingOccurrenceIds();
  app.syncPlanStatExercises();
  const blocks=app.trainingState.planBlocks.map(b=>({
    id:b.id,
    start:String(b.start||''),
    duration:Math.max(0,Number(b.duration)||0),
    track:b.track||'both',
    title:b.title||'',
    details:b.details||'',
    attention:b.attention||'',
    sourceType:b.sourceType||'free',
    exerciseId:b.sourceType==='library'?(b.exerciseId||null):null,
    collectStats:b.sourceType==='library'&&!!b.collectStats,
    focus:b.sourceType==='library'?(b.focus||null):null,
    draft:!!b.draft
  }));
  // Array order is meaningful: the save persists it as position.
const exercises=[...app.trainingState.sessionExercises]
    .map(ex=>({id:ex.id,occurrenceId:ex.occurrenceId||null,focus:app.isDualExercise(ex)?(ex.focus||null):null}));
  const present=app.trainingPresentPlayers().map(p=>String(p.id)).sort();
  // Mirror the persisted result set: exercises x present players, drafts
  // resolved by localKey. Iterating the same pairs as the save keeps the
  // snapshot independent from stale draft entries left by a re-render.
  const results=[];
  app.trainingState.sessionExercises.forEach(ex=>{
    present.forEach(playerId=>{
      const draft=app.getTrainingDraft(ex.localKey,playerId);
      results.push({
        exerciseId:String(ex.id),
        occurrenceId:String(ex.occurrenceId||''),
        playerId,
        successes:String(draft.successes??''),
        attempts:String(draft.attempts??''),
        ...(ex.measurement_type==='success_attempts'?{directFaults:String(draft.directFaults??'')}:{}),
        value:String(draft.value??''),
        note:String(draft.note??'')
      });
    });
  });
  results.sort((a,b)=>a.exerciseId.localeCompare(b.exerciseId)||a.playerId.localeCompare(b.playerId));
  // A half-typed date must still produce a snapshot instead of throwing inside
  // the leave handler; the raw field is enough to detect the edit.
  const dateField=app.$('#trainingDate').value||'';
  let dateSnapshot=dateField.trim();
  try{dateSnapshot=app.frInputToIso(dateField)||app.isoToFrInput(app.today())}catch(_){}
  return JSON.stringify({
    date:dateSnapshot,
    group:app.$('#trainingGroup').value||'',
    theme:(app.$('#trainingTheme').value||'').trim(),
    duration:app.$('#trainingDuration').value||'',
    notes:app.$('#trainingNotes').value||'',
    planStart:app.normalizePlanTime(app.$('#trainingPlanStart')?.value||''),
    plan:blocks,
    present,
    attendanceChoices:app.trainingState.attendanceStartedAt?[]:
      app.$$('#trainingAttendance input[data-coach-choice]').map(input=>input.value).sort(),
    exercises,
    results
  });
};

app.trainingSessionBaseline = null;

// Baseline is taken after the DOM is populated, and refreshed only after a
// successful save. A failed save must leave the session dirty.
app.markTrainingSessionBaseline = function markTrainingSessionBaseline(){
  app.trainingSessionBaseline=app.trainingSessionSnapshot();
};

app.trainingSessionIsDirty = function trainingSessionIsDirty(){
  if(app.trainingSessionBaseline===null)return false;
  return app.trainingSessionSnapshot()!==app.trainingSessionBaseline;
};

app.trainingLocalState={
  store:null,draftId:null,revision:0,baseUpdatedAt:null,baseVersion:null,sourceSessionId:null,
  timer:null,suppressed:false,tabId:null,ignored:new Set(),undo:null,
  channel:null,initialized:false,conflict:false,lastCheckpointAt:0,storageWarning:'',groupTransition:false
};

// Contexte de la séance éditée. Une séance historique peut appartenir à un workspace
// différent du workspace actif : sa team doit rester celle de son workspace d'origine.
// Réinitialisé à chaque nouvelle séance, duplication ou changement de séance pour ne
// jamais réutiliser un contexte périmé.
app.resetTrainingSessionContext=function resetTrainingSessionContext(){
  app.trainingState.attendanceStartedAt=null;
  app.trainingState.sessionGroupId=null;
  app.trainingState.groupTransferBlocker=undefined;
  app.trainingState.attendanceBeforeGroupTransfer=null;
  app.trainingPreviousGroupId=null;
  app.trainingLocalState.groupTransition=false;
  app.trainingState.sessionWorkspaceId=null;
  app.trainingState.sessionTeamId=null;
  app.trainingState.playerCollectionRows=[];
  app.trainingState.resultMeta={};
};

// --- Bail d'edition exclusif (Lot C2) --------------------------------------
app.TRAINING_LEASE_HEARTBEAT_DELAY=30000;
app.TRAINING_LEASE_POLL_DELAY=15000;
app.trainingLeaseState={
  status:'idle',sessionId:null,instanceId:null,token:null,holderUserId:null,holderName:'',
  expiresAt:null,epoch:0,heartbeatTimer:null,pollTimer:null,lost:false,bound:false
};

app.trainingLeaseCanMutate=function trainingLeaseCanMutate(){
  const lease=app.trainingLeaseState;
  if(!app.trainingState.currentSessionId)return lease.status==='idle';
  return lease.status==='owned'&&lease.sessionId===app.trainingState.currentSessionId&&!!lease.token&&!lease.lost;
};

app.stopTrainingLeaseTimers=function stopTrainingLeaseTimers(){
  const lease=app.trainingLeaseState;
  if(lease.heartbeatTimer){clearTimeout(lease.heartbeatTimer);lease.heartbeatTimer=null}
  if(lease.pollTimer){clearTimeout(lease.pollTimer);lease.pollTimer=null}
};

app.applyTrainingLeaseControls=function applyTrainingLeaseControls(){
  const box=app.$('#trainingSession');if(!box)return;
  const readOnly=!app.trainingLeaseCanMutate();
  box.classList.toggle('trainingReadOnly',readOnly);
  box.dataset.leaseState=app.trainingLeaseState.status;
  const inspectButton=button=>button.id==='cancelTraining'||button.id==='openTrainingLocalHistory'
    ||button.id==='trainingLockAction'||button.id==='resolveTrainingConflict'
    ||button.id==='resolveTrainingCloudConflict'||button.classList.contains('trainingPlanToggle')
    ||button.hasAttribute('data-close');
  box.querySelectorAll('input,select,textarea,button').forEach(control=>{
    if(control.tagName==='BUTTON'&&inspectButton(control))return;
    if(readOnly){
      if(!control.disabled){control.disabled=true;control.dataset.leaseDisabled='true'}
    }else if(control.dataset.leaseDisabled==='true'){
      control.disabled=false;delete control.dataset.leaseDisabled;
    }
  });
  const state=app.trainingState,select=app.$('#trainingGroup'),hint=app.$('#trainingGroupStatus');
  if(select&&hint){
    const existing=!!state.currentSessionId,pending=app.hasPendingTrainingGroupTransfer();
    select.disabled=readOnly||app.trainingLocalState.groupTransition||!!app.trainingSaveInFlight
      ||(existing&&state.groupTransferBlocker!==null);
    const message=existing?(state.groupTransferBlocker===undefined?'Vérification du changement de groupe…':
      state.groupTransferBlocker|| (pending?'Le changement sera enregistré avec la préparation.':
        'La préparation peut changer de groupe. Les présences seront remises à zéro.')):'';
    if(hint.textContent!==message)hint.textContent=message;
    for(const control of box.querySelectorAll('#trainingAttendance input,#trainingAttendancePreset,#applyTrainingAttendancePreset')){
      if(pending&&!control.disabled){control.disabled=true;control.dataset.groupTransferDisabled='true'}
      else if(!pending&&control.dataset.groupTransferDisabled){
        control.disabled=readOnly;
        delete control.dataset.groupTransferDisabled;
      }
    }
  }
  app.syncTrainingFinishButton?.();
};

app.setTrainingLeaseStatus=function setTrainingLeaseStatus(status,{holderUserId=null,holderName='',expiresAt=null}={}){
  const lease=app.trainingLeaseState,notice=app.$('#trainingLockNotice');
  lease.status=status;lease.holderUserId=holderUserId;lease.holderName=holderName||'';lease.expiresAt=expiresAt||null;
  const labels={
    idle:'',pending:'Vérification du droit d’édition…',owned:'Modification exclusive active',
    readonly:`En cours de modification par ${holderName||'un autre entraîneur'}.`,
    available:'La séance est disponible pour modification.',
    lost:'Verrou d’édition perdu. Tes modifications sont conservées sur cet appareil.',
    error:'Impossible de vérifier le verrou. Tes modifications sont conservées sur cet appareil.'
  };
  if(notice){
    notice.dataset.state=status;notice.classList.toggle('hidden',status==='idle');
    const message=app.$('#trainingLockMessage');if(message)message.textContent=labels[status]||'';
    const action=app.$('#trainingLockAction');
    if(action){
      const actionable=['readonly','available','lost','error'].includes(status);
      action.classList.toggle('hidden',!actionable);
      action.textContent=status==='available'?'Passer en edition':'Actualiser';
    }
  }
  app.applyTrainingLeaseControls();
  app.syncTrainingTacticalReadOnly?.();
};

app.renewTrainingSessionLease=async function renewTrainingSessionLease(){
  const lease=app.trainingLeaseState;
  if(lease.status!=='owned'||!lease.token)return false;
  const epoch=lease.epoch,sessionId=lease.sessionId,token=lease.token,instanceId=lease.instanceId;
  try{
    const {data,error}=await app.db.rpc('renew_training_session_lease',{
      p_session_id:sessionId,p_instance_id:instanceId,p_lease_token:token
    });
    if(epoch!==lease.epoch||sessionId!==lease.sessionId||token!==lease.token)return false;
    if(error)throw error;
    const result=Array.isArray(data)?data[0]:data;
    if(result?.status!=='renewed'){await app.loseTrainingSessionLease();return false}
    lease.expiresAt=result.expires_at||null;app.scheduleTrainingLeaseHeartbeat();return true;
  }catch(_){
    if(epoch===lease.epoch&&sessionId===lease.sessionId&&token===lease.token)await app.loseTrainingSessionLease();
    return false;
  }
};

app.scheduleTrainingLeaseHeartbeat=function scheduleTrainingLeaseHeartbeat(){
  const lease=app.trainingLeaseState;
  if(lease.status!=='owned'||!lease.token)return;
  if(lease.heartbeatTimer)clearTimeout(lease.heartbeatTimer);
  lease.heartbeatTimer=setTimeout(()=>{lease.heartbeatTimer=null;return app.renewTrainingSessionLease()},app.TRAINING_LEASE_HEARTBEAT_DELAY);
};

app.scheduleTrainingLeasePoll=function scheduleTrainingLeasePoll(){
  const lease=app.trainingLeaseState;
  if(!lease.sessionId||lease.status==='owned'||lease.status==='pending'||lease.status==='available')return;
  if(lease.pollTimer)clearTimeout(lease.pollTimer);
  const epoch=lease.epoch,sessionId=lease.sessionId;
  lease.pollTimer=setTimeout(async()=>{
    lease.pollTimer=null;
    try{
      const {data,error}=await app.db.rpc('get_training_session_lease',{p_session_id:sessionId});
      if(epoch!==lease.epoch||sessionId!==lease.sessionId)return;
      if(error)throw error;
      const result=Array.isArray(data)?data[0]:data;
      if(result?.status==='free')app.setTrainingLeaseStatus('available');
      else app.setTrainingLeaseStatus('readonly',{holderUserId:result?.holder_user_id,holderName:result?.holder_name,expiresAt:result?.expires_at});
    }catch(_){if(epoch===lease.epoch)app.setTrainingLeaseStatus('error')}
    app.scheduleTrainingLeasePoll();
  },app.TRAINING_LEASE_POLL_DELAY);
};

app.acquireTrainingSessionLease=async function acquireTrainingSessionLease(sessionId){
  const lease=app.trainingLeaseState;
  if(!sessionId)return false;
  app.stopTrainingLeaseTimers();
  const epoch=++lease.epoch;
  lease.sessionId=sessionId;lease.token=null;lease.lost=false;
  app.setTrainingLeaseStatus('pending');
  try{
    const {data,error}=await app.db.rpc('acquire_training_session_lease',{
      p_session_id:sessionId,p_instance_id:lease.instanceId
    });
    if(epoch!==lease.epoch||sessionId!==lease.sessionId)return false;
    if(error)throw error;
    const result=Array.isArray(data)?data[0]:data;
    if(result?.status==='acquired'&&result.lease_token){
      lease.token=result.lease_token;lease.expiresAt=result.expires_at||null;
      app.setTrainingLeaseStatus('owned',{expiresAt:lease.expiresAt});
      app.scheduleTrainingLeaseHeartbeat();
      return true;
    }
    app.setTrainingLeaseStatus('readonly',{holderUserId:result?.holder_user_id,holderName:result?.holder_name,expiresAt:result?.expires_at});
    app.scheduleTrainingLeasePoll();
    return false;
  }catch(_){
    if(epoch!==lease.epoch)return false;
    app.setTrainingLeaseStatus('error');app.scheduleTrainingLeasePoll();return false;
  }
};

app.loseTrainingSessionLease=async function loseTrainingSessionLease(){
  const lease=app.trainingLeaseState;
  if(lease.status==='lost'&&lease.lost)return;
  // Capturer les champs DOM avant tout disable/rendu : les saisies en cours ne doivent
  // jamais etre perdues si un heartbeat ou une sauvegarde constate la perte du bail.
  app.captureTrainingResultDraft();app.captureTrainingPlan();app.syncPlanStatExercises();
  app.reconcileTrainingLocalDraft({checkpointReason:'Perte du verrou',scheduleCloud:false});
  app.stopTrainingCloudTimers();app.stopTrainingLeaseTimers();
  ++lease.epoch;lease.token=null;lease.lost=true;
  app.setTrainingLeaseStatus('lost');app.scheduleTrainingLeasePoll();
};

app.releaseTrainingSessionLease=async function releaseTrainingSessionLease(){
  const lease=app.trainingLeaseState;
  const sessionId=lease.sessionId,instanceId=lease.instanceId,token=lease.token;
  app.stopTrainingLeaseTimers();++lease.epoch;
  lease.sessionId=null;lease.token=null;lease.expiresAt=null;lease.lost=false;
  app.setTrainingLeaseStatus('idle');
  if(!sessionId||!instanceId||!token)return false;
  try{
    const {data,error}=await app.db.rpc('release_training_session_lease',{
      p_session_id:sessionId,p_instance_id:instanceId,p_lease_token:token
    });
    return !error&&data===true;
  }catch(_){return false}
};

app.trainingEditorDocument = function trainingEditorDocument({capture=true}={}){
  if(capture){app.captureTrainingResultDraft();app.captureTrainingPlan();app.ensureTrainingOccurrenceIds();app.syncPlanStatExercises()}
  return {
    fields:{
      date:app.$('#trainingDate')?.value||'',groupId:app.$('#trainingGroup')?.value||'',
      theme:app.$('#trainingTheme')?.value||'',duration:app.$('#trainingDuration')?.value||'',
      notes:app.$('#trainingNotes')?.value||'',planStart:app.$('#trainingPlanStart')?.value||'',
      ...(!app.trainingState.currentSessionId&&app.trainingState.planWithoutAttendance?{attendancePlanned:true}:{}),
      ...(app.hasPendingTrainingGroupTransfer()&&app.trainingState.attendanceBeforeGroupTransfer?
        {transferSourceGroupId:app.trainingState.sessionGroupId}:{})
    },
    planBlocks:JSON.parse(JSON.stringify((app.trainingState.planBlocks||[]).map(({expanded,...block})=>block))),
    sessionExercises:JSON.parse(JSON.stringify((app.trainingState.sessionExercises||[]).map(({expanded,...exercise})=>exercise))),
    attendance:app.$$('#trainingAttendance input').map(input=>({
      playerId:input.value,present:!!input.checked,
      ...(!app.trainingState.currentSessionId&&input.dataset.attendanceDefault===String(input.checked)?{usesDefault:true}:{}),
      ...(!app.trainingState.attendanceStartedAt&&input.dataset.coachChoice?{coachChoice:true}:{})
    })),
    resultDraft:JSON.parse(JSON.stringify(app.trainingState.resultDraft||{})),
    ...(app.trainingState.currentSessionId?{resultMeta:JSON.parse(JSON.stringify(app.trainingState.resultMeta||{}))}:{})
  };
};

app.trainingDraftIdentity = function trainingDraftIdentity(){
  const state=app.trainingLocalState;
  if(!app.currentUser?.id||!app.state.workspaceId||!state.draftId)return null;
  return {userId:String(app.currentUser.id),workspaceId:String(app.state.workspaceId),draftId:state.draftId};
};

app.trainingDraftMeta = function trainingDraftMeta(document){
  const group=app.groupState.groups.find(item=>item.id===document.fields.groupId);
  return {date:document.fields.date||'',groupId:document.fields.groupId||'',groupName:group?.name||'',theme:document.fields.theme||'',blockCount:document.planBlocks.length};
};

// Confirmation passive d'un état local (brouillon appareil). Redirigée vers
// l'indicateur unique sans jamais écraser une erreur, un conflit, un état hors
// ligne, une sauvegarde en cours ou une séance incomplète.
app.setTrainingLocalStatus = function setTrainingLocalStatus(text,state='pending'){
  if(state==='error'){app.setTrainingCloudStatus('error',{text});return}
  if(app.TRAINING_SYNC_BLOCKING_STATES.includes(app.trainingCloudState.display))return;
  if(state==='cloud'){app.setTrainingCloudStatus('saved',{text});return}
  app.setTrainingCloudStatus(state==='local'?'local':'pending',{text});
};

app.trainingLocalTime = function trainingLocalTime(value){
  const date=value?new Date(value):new Date();
  return Number.isNaN(date.getTime())?'':date.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
};

app.beginTrainingLocalDraft = function beginTrainingLocalDraft({draftId=null,revision=0,baseUpdatedAt=null,baseVersion=null,sourceSessionId=null}={}){
  const local=app.trainingLocalState;
  if(local.timer){clearTimeout(local.timer);local.timer=null}
  local.draftId=draftId||app.newUuid();local.revision=revision;local.baseUpdatedAt=baseUpdatedAt||null;
  local.baseVersion=baseVersion==null?null:baseVersion;local.sourceSessionId=sourceSessionId||null;local.suppressed=false;local.conflict=null;local.undo=null;
  local.lastCheckpointAt=Date.now();
  app.hideTrainingConflictBanner();
  app.stopTrainingCloudTimers();
  app.clearTrainingCloudConflict();
  app.setTrainingCloudStatus(app.trainingState.currentSessionId?'saved':'idle');
  app.$('#trainingUndoNotice')?.classList.add('hidden');
  app.$('#openTrainingLocalHistory')?.classList.add('hidden');
  if(local.storageWarning)app.setTrainingLocalStatus(local.storageWarning,'error');
  // Une séance existante est synchronisée dès l'ouverture ; une nouvelle séance
  // reste « idle » tant qu'aucune modification réelle n'a eu lieu (pas de faux
  // « Modifications en cours… » sur un éditeur ouvert et vierge).
  else if(app.trainingState.currentSessionId)app.setTrainingCloudStatus('saved',{text:'Séance enregistrée sur le cloud'});
};

app.trainingDraftCandidate = function trainingDraftCandidate(document){
  const identity=app.trainingDraftIdentity();if(!identity)return null;
  return {...identity,sessionId:app.trainingState.currentSessionId||null,sourceSessionId:app.trainingLocalState.sourceSessionId||null,
    baseVersion:app.trainingLocalState.baseVersion==null?null:app.trainingLocalState.baseVersion,
    baseUpdatedAt:app.trainingLocalState.baseUpdatedAt||null,ownerTabId:app.trainingLocalState.tabId,
    expectedRevision:app.trainingLocalState.revision,meta:app.trainingDraftMeta(document),document};
};

// Détecte si des résultats ont réellement changé pendant la requête RPC : on compare
// le brouillon de résultats capturé avant l'envoi à l'état courant (toutes les clés).
// Un résultat préexistant simplement absent du paquet (joueur devenu absent, exercice
// retiré, résidu de brouillon restauré) n'est PAS une modification : le comparer à sa
// simple présence dans le document produisait un faux brouillon après un save réussi.
app.trainingResultsChangedDuringSave = function trainingResultsChangedDuringSave(capturedDocument){
  app.captureTrainingResultDraft();
  const before=(capturedDocument&&capturedDocument.resultDraft)||{};
  const after=app.trainingState.resultDraft||{};
  const keys=new Set([...Object.keys(before),...Object.keys(after)]);
  for(const key of keys){
    if(JSON.stringify(before[key]??null)!==JSON.stringify(after[key]??null))return true;
  }
  return false;
};

app.persistTrainingLocalDraft = function persistTrainingLocalDraft({checkpointReason='',preserveCurrent=false,scheduleCloud=true,synchronized=false,advanceCheckpoint=null}={}){
  const local=app.trainingLocalState;
  if(local.timer){clearTimeout(local.timer);local.timer=null}
  if(local.suppressed||local.groupTransition||app.$('#trainingSession')?.classList.contains('hidden'))return {ok:true,skipped:true};
  // Programme l'autosauvegarde cloud sauf si l'on est déjà dans une sauvegarde : le
  // flux de save gère lui-même la réussite, le conflit ou le réessai, pour éviter
  // deux minuteries concurrentes et une double requête.
  if(scheduleCloud&&!app.trainingSaveInFlight)app.scheduleTrainingCloudSave();
  const document=app.trainingEditorDocument(),candidate=app.trainingDraftCandidate(document);
  if(!candidate)return {ok:false,kind:'context'};
  const result=local.store.write(candidate,{checkpointReason,preserveCurrent,synchronized,advanceCheckpoint});
  if(!result.ok){
    if(result.kind==='conflict'){
      app.registerTrainingTabConflict({draftId:local.draftId,sessionId:app.trainingState.currentSessionId||null,revision:result.record?.revision,ownerTabId:result.record?.ownerTabId,savedAt:result.record?.savedAt});
    }else{
      local.conflict=null;
      app.setTrainingLocalStatus('Sauvegarde locale impossible','error');
    }
    return result;
  }
  local.revision=result.record.revision;local.conflict=null;
  if(checkpointReason)local.lastCheckpointAt=Date.now();
  if(!synchronized)app.setTrainingLocalStatus(`Brouillon sauvegardé sur cet appareil à ${app.trainingLocalTime(result.record.savedAt)}`,'local');
  app.$('#openTrainingLocalHistory')?.classList.toggle('hidden',!result.record.history.length);
  local.channel?.postMessage({draftId:local.draftId,sessionId:result.record.sessionId,revision:local.revision,ownerTabId:local.tabId,savedAt:result.record.savedAt});
  return result;
};

app.scheduleTrainingLocalDraft = function scheduleTrainingLocalDraft(){
  const local=app.trainingLocalState;
  if(local.suppressed||app.$('#trainingSession')?.classList.contains('hidden'))return;
  app.setTrainingLocalStatus('Modifications en cours…','pending');
  if(local.timer)clearTimeout(local.timer);
  local.timer=setTimeout(()=>{
    const checkpoint=local.revision>0&&Date.now()-local.lastCheckpointAt>=30000?'Révision de saisie':'';
    app.reconcileTrainingLocalDraft({checkpointReason:checkpoint,scheduleCloud:false});
  },750);
};

app.checkpointTrainingLocalDraft = function checkpointTrainingLocalDraft(reason){
  return app.persistTrainingLocalDraft({checkpointReason:reason,preserveCurrent:true});
};

app.removeCurrentTrainingLocalDraft = function removeCurrentTrainingLocalDraft(){
  const identity=app.trainingDraftIdentity();if(!identity)return {ok:true};
  const local=app.trainingLocalState;
  const result=local.store.remove({...identity,expectedRevision:local.revision,ownerTabId:local.tabId});
  if(!result.ok){
    if(result.kind==='conflict')app.registerTrainingTabConflict({draftId:local.draftId,sessionId:app.trainingState.currentSessionId||null,revision:result.record?.revision,ownerTabId:result.record?.ownerTabId,savedAt:result.record?.savedAt});
    else{local.conflict=null;app.setTrainingLocalStatus('Sauvegarde locale impossible','error')}
  }
  return result;
};

app.settleTrainingLocalDraft = function settleTrainingLocalDraft(advanceCheckpoint=null){
  const identity=app.trainingDraftIdentity();
  const local=app.trainingLocalState;
  const record=identity?local.store.read(identity).record:null;
  if(record?.synchronized&&!advanceCheckpoint)return {ok:true};
  if(record?.history.some(entry=>entry.retained)){
    return app.persistTrainingLocalDraft({scheduleCloud:false,synchronized:true,advanceCheckpoint});
  }
  const removed=app.removeCurrentTrainingLocalDraft();
  if(removed.ok){
    local.revision=0;
    app.$('#openTrainingLocalHistory')?.classList.add('hidden');
  }
  return removed;
};

// Les événements de cycle de vie ne doivent pas recréer un brouillon après une
// synchronisation réussie. Une sauvegarde en vol reste toutefois conservatrice :
// sa réponse peut échouer ou ne pas encore couvrir une modification récente.
app.reconcileTrainingLocalDraft = function reconcileTrainingLocalDraft({checkpointReason='',scheduleCloud=false}={}){
  const local=app.trainingLocalState;
  if(local.suppressed||local.groupTransition||app.$('#trainingSession')?.classList.contains('hidden'))return {ok:true,skipped:true};
  if(app.trainingSaveInFlight||app.trainingSessionIsDirty()){
    return app.persistTrainingLocalDraft({checkpointReason,scheduleCloud});
  }
  if(local.timer){clearTimeout(local.timer);local.timer=null}
  const removed=app.settleTrainingLocalDraft();
  if(removed.ok){
    local.conflict=null;
    app.refreshTrainingLocalHome?.();
  }
  return removed;
};

app.abandonTrainingLocalDraft = function abandonTrainingLocalDraft(){
  const local=app.trainingLocalState;
  local.suppressed=true;if(local.timer){clearTimeout(local.timer);local.timer=null}
  app.removeCurrentTrainingLocalDraft();local.draftId=null;local.revision=0;local.undo=null;
  app.refreshTrainingLocalHome();
};

app.showTrainingUndo = function showTrainingUndo(message,undo){
  const local=app.trainingLocalState;
  local.undo=undo.type==='document'
    ?{...undo,sessionId:app.trainingState.currentSessionId||null,baseVersion:local.baseVersion}
    :undo;
  app.$('#trainingUndoMessage').textContent=message;
  app.$('#undoTrainingAction').classList.remove('hidden');
  app.$('#trainingUndoNotice').classList.remove('hidden');
};

app.undoTrainingAction = function undoTrainingAction(){
  if(!app.trainingLeaseCanMutate())return;
  const local=app.trainingLocalState;
  const undo=local.undo;if(!undo)return;
  if(undo.type==='document'){
    if(app.trainingSaveInFlight){
      app.$('#trainingUndoMessage').textContent='Attends la fin de l’enregistrement avant d’annuler.';
      return;
    }
    if(app.trainingCloudState.conflict||undo.sessionId!==(app.trainingState.currentSessionId||null)||undo.baseVersion!==local.baseVersion){
      app.$('#trainingUndoMessage').textContent='Cette annulation repose sur une autre version cloud. Consulte les versions locales.';
      return;
    }
  }
  local.undo=null;app.$('#trainingUndoNotice').classList.add('hidden');
  if(undo.type==='block'){
    app.trainingState.planBlocks.splice(Math.min(undo.index,app.trainingState.planBlocks.length),0,undo.block);
    app.recalculateTrainingPlanTimes();app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();
  }else if(undo.type==='document')app.applyTrainingEditorDocument(undo.document,{loadPlayers:false});
  else if(undo.type==='exercise'){
    app.trainingState.sessionExercises.splice(Math.min(undo.index,app.trainingState.sessionExercises.length),0,undo.exercise);
    app.renderTrainingExerciseCards();
  }
  app.persistTrainingLocalDraft({checkpointReason:'Annulation'});
};

// --- Autosauvegarde cloud (Lot C1) -----------------------------------------
// Chaque modification est enregistrée automatiquement ~2,5 s après la dernière
// frappe. La sauvegarde manuelle reste disponible. Rien n'est enregistré sans
// changement réel, jamais deux RPC simultanées, jamais de p_force automatique.
app.TRAINING_CLOUD_AUTOSAVE_DELAY=2500;
app.TRAINING_CLOUD_RETRY_BASE=8000;
app.TRAINING_CLOUD_RETRY_MAX=60000;

app.trainingCloudState={timer:null,retryTimer:null,backoffMs:0,conflict:null,bound:false,display:'idle'};

// Indicateur de synchronisation unique. Toutes les surfaces lisent cet état :
// les transitions explicites de sauvegarde (pending/saving/saved/error/conflict/
// offline/incomplete) font autorité, tandis que les confirmations locales
// passives (setTrainingLocalStatus/trainingStatus) ne doivent jamais masquer un
// problème réel — un échec réseau, un conflit ou un enregistrement en cours.
app.TRAINING_SYNC_BLOCKING_STATES=['error','conflict','offline','saving','incomplete'];
app.setTrainingCloudStatus=function setTrainingCloudStatus(state,{text=null}={}){
  const status=app.$('#trainingCloudStatus');if(!status)return;
  const labels={
    idle:'',
    pending:'Modifications en cours…',
    saving:'Enregistrement…',
    saved:'Séance enregistrée sur le cloud',
    local:'Brouillon conservé sur cet appareil',
    retry:'Nouvelle tentative en cours…',
    offline:'Hors ligne — modifications conservées sur cet appareil',
    error:'Erreur de synchronisation',
    incomplete:'Séance incomplète — non synchronisée',
    conflict:'Séance modifiée ailleurs'
  };
  const message=text==null?(labels[state]??''):text;
  status.textContent=message;
  status.dataset.state=state;
  app.trainingCloudState.display=state;
  status.classList.toggle('hidden',!message);
};

app.stopTrainingCloudTimers=function stopTrainingCloudTimers(){
  const cloud=app.trainingCloudState;
  if(cloud.timer){clearTimeout(cloud.timer);cloud.timer=null}
  if(cloud.retryTimer){clearTimeout(cloud.retryTimer);cloud.retryTimer=null}
};

app.scheduleTrainingCloudSave=function scheduleTrainingCloudSave({delay=null}={}){
  const cloud=app.trainingCloudState;
  const box=app.$('#trainingSession');
  if(!box||box.classList.contains('hidden'))return;
  if(!app.trainingLeaseCanMutate())return;
  if(cloud.conflict)return;
  if(app.trainingLocalState.suppressed||app.trainingLocalState.groupTransition)return;
  if(!app.currentUser?.id)return;
  app.stopTrainingCloudTimers();
  const wait=delay==null?app.TRAINING_CLOUD_AUTOSAVE_DELAY:delay;
  cloud.timer=setTimeout(()=>{cloud.timer=null;return app.runTrainingCloudAutosave()},wait);
  if(!app.trainingSaveInFlight)app.setTrainingCloudStatus('pending');
};

// Mêmes contrôles métier que la sauvegarde manuelle, évalués sans message d'erreur :
// une séance incomplète reste « À compléter » et n'ouvre jamais de dialogue.
app.trainingSessionIsSavable=function trainingSessionIsSavable({report=false}={}){
  const document=app.trainingEditorDocument();
  const ready=!!document.fields.groupId&&app.groupState.groups.some(group=>group.id===document.fields.groupId)
    &&!document.sessionExercises.some(ex=>app.isDualExercise(ex)&&!ex.focus);
  const issue=ready?app.trainingResultCountIssue(document):null;
  if(report&&(!ready||issue))app.setTrainingCloudStatus('incomplete',{text:issue});
  return ready&&!issue;
};

app.runTrainingCloudAutosave=async function runTrainingCloudAutosave(){
  const cloud=app.trainingCloudState;
  cloud.timer=null;
  const box=app.$('#trainingSession');
  if(!box||box.classList.contains('hidden'))return;
  if(!app.trainingLeaseCanMutate())return;
  if(cloud.conflict)return;
  if(app.trainingLocalState.suppressed||app.trainingLocalState.groupTransition)return;
  if(app.trainingSaveInFlight||app.trainingState.playerCollectionBusy)return;
  if(!app.currentUser?.id)return;
  if(!app.trainingSessionIsDirty()){
    app.reconcileTrainingLocalDraft({scheduleCloud:false});
    app.setTrainingCloudStatus(app.trainingState.currentSessionId?'saved':'idle');
    return;
  }
  if(!app.trainingSessionIsSavable({report:true}))return;
  await app.saveTrainingSession({autosave:true});
};

app.scheduleTrainingCloudRetry=function scheduleTrainingCloudRetry(){
  const cloud=app.trainingCloudState;
  if(!app.trainingLeaseCanMutate())return;
  if(cloud.conflict)return;
  if(!app.trainingSessionIsDirty())return;
  if(cloud.retryTimer){clearTimeout(cloud.retryTimer);cloud.retryTimer=null}
  const delay=cloud.backoffMs?Math.min(cloud.backoffMs*2,app.TRAINING_CLOUD_RETRY_MAX):app.TRAINING_CLOUD_RETRY_BASE;
  cloud.backoffMs=delay;
  cloud.retryTimer=setTimeout(()=>{cloud.retryTimer=null;return app.runTrainingCloudAutosave()},delay);
};

// contextMessage : message précis de la sauvegarde manuelle (ex. « réseau
// indisponible ») à conserver dans l'indicateur unique plutôt que le libellé
// générique. L'autosauvegarde passe null pour rester sobre.
app.registerTrainingCloudError=function registerTrainingCloudError(contextMessage=null){
  const cloud=app.trainingCloudState;
  if(cloud.conflict)return;
  const offline=typeof navigator!=='undefined'&&navigator.onLine===false;
  const text=contextMessage&&String(contextMessage).trim()?String(contextMessage):null;
  app.setTrainingCloudStatus(offline?'offline':'error',{text});
  app.setCloud(offline?'Hors ligne':'Erreur de synchronisation',false);
  app.scheduleTrainingCloudRetry();
};

app.showTrainingCloudConflictBanner=function showTrainingCloudConflictBanner(){
  app.$('#trainingCloudConflictNotice')?.classList.remove('hidden');
};
app.hideTrainingCloudConflictBanner=function hideTrainingCloudConflictBanner(){
  app.$('#trainingCloudConflictNotice')?.classList.add('hidden');
};
app.registerTrainingCloudConflict=function registerTrainingCloudConflict(remoteUpdatedAt,{resultConflict=false}={}){
  const cloud=app.trainingCloudState;
  cloud.conflict={remoteUpdatedAt:remoteUpdatedAt||null,resultConflict};
  app.stopTrainingCloudTimers();
  app.setTrainingCloudStatus('conflict');
  app.showTrainingCloudConflictBanner();
};
app.clearTrainingCloudConflict=function clearTrainingCloudConflict(){
  const cloud=app.trainingCloudState;
  if(!cloud.conflict)return;
  cloud.conflict=null;
  cloud.backoffMs=0;
  app.hideTrainingCloudConflictBanner();
};

app.markTrainingEdited=function markTrainingEdited(){
  if(!app.trainingLeaseCanMutate())return;
  app.scheduleTrainingLocalDraft();
  app.scheduleTrainingCloudSave();
};

app.initTrainingCloudAutosave=function initTrainingCloudAutosave(){
  const cloud=app.trainingCloudState;if(cloud.bound)return;cloud.bound=true;
  window.addEventListener('online',()=>{
    if(!app.trainingLeaseCanMutate())return;
    if(cloud.conflict)return;
    if(!app.trainingSessionIsDirty())return;
    cloud.backoffMs=0;
    app.stopTrainingCloudTimers();
    app.scheduleTrainingCloudSave({delay:0});
  });
  window.addEventListener('offline',()=>{
    if(cloud.conflict)return;
    if(!app.trainingSessionIsDirty())return;
    app.setTrainingCloudStatus('offline');
  });
};

app.applyTrainingEditorDocument = async function applyTrainingEditorDocument(document,{loadPlayers=true,reuseResultMeta=false}={}){
  if(!app.trainingLocalState.store.validDocument(document))throw new Error('Ce brouillon local est incompatible.');
  const fields=document.fields;
  const state=app.trainingState;
  if(state.currentSessionId&&fields.groupId!==state.sessionGroupId){
    if(fields.transferSourceGroupId!==state.sessionGroupId){
      throw new Error('Ce brouillon appartient à un autre groupe. Tu peux le conserver ou le restaurer comme copie.');
    }
    if(!state.attendanceBeforeGroupTransfer)state.attendanceBeforeGroupTransfer=app.trainingEditorDocument({capture:false}).attendance;
  }else state.attendanceBeforeGroupTransfer=null;
  app.trainingPreviousGroupId=fields.groupId;
  if(!app.trainingState.currentSessionId)app.trainingState.planWithoutAttendance=!!fields.attendancePlanned;
  app.$('#trainingDate').value=fields.date||'';app.$('#trainingGroup').value=fields.groupId||'';
  app.$('#trainingTheme').value=fields.theme||'';app.$('#trainingDuration').value=fields.duration||'';
  app.$('#trainingNotes').value=fields.notes||'';app.$('#trainingPlanStart').value=fields.planStart||'13:30';
  if(loadPlayers)await app.fetchTrainingPlayers(fields.groupId||null);
  app.trainingState.planBlocks=app.hydrateTrainingPlanBlocks(JSON.parse(JSON.stringify(document.planBlocks)));
  const previousKeys=new Map(state.sessionExercises.map(ex=>[ex.occurrenceId,ex.localKey]));
  const previousResults=state.resultDraft;
  const previousMeta=state.resultMeta;
  app.trainingState.sessionExercises=JSON.parse(JSON.stringify(document.sessionExercises)).map(exercise=>({...exercise,
    occurrenceId:app.isTrainingOccurrenceId(exercise.occurrenceId)?exercise.occurrenceId:app.newUuid()}));
  app.trainingState.resultDraft=JSON.parse(JSON.stringify(document.resultDraft));
  // Replay the original result versions for a linked draft. A copied draft
  // never carries cloud row identities into the new session.
  app.trainingState.resultMeta=state.currentSessionId?JSON.parse(JSON.stringify(document.resultMeta||{})):{};
  if(state.currentSessionId){
    for(const exercise of state.sessionExercises){
      const previousKey=previousKeys.get(exercise.occurrenceId);
      if(!previousKey)continue;
      for(const {playerId} of document.attendance){
        const key=app.trainingDraftKey(exercise.localKey,playerId);
        const before=app.trainingDraftKey(previousKey,playerId);
        const draft=state.resultDraft[key];
        const directFaults=previousResults[before]?.directFaults;
        if(directFaults!==undefined&&(!draft||!Object.hasOwn(draft,'directFaults'))){
          state.resultDraft[key]={...(draft||{successes:'',attempts:'',value:'',note:''}),directFaults};
        }
        if(reuseResultMeta&&!document.resultMeta&&previousMeta[before])state.resultMeta[key]=previousMeta[before];
      }
    }
  }
  const attendance=new Map(document.attendance.map(item=>[String(item.playerId),item]));
  app.$$('#trainingAttendance input').forEach(input=>{
    const item=attendance.get(String(input.value));
    input.checked=!!item?.present;
    if(!app.trainingState.currentSessionId&&item?.usesDefault)input.dataset.attendanceDefault=String(input.checked);
    else delete input.dataset.attendanceDefault;
    if(item?.coachChoice&&!app.trainingState.attendanceStartedAt)input.dataset.coachChoice='true';
    else delete input.dataset.coachChoice;
  });
  app.syncPlanStatExercises();app.renderTrainingExerciseCards({capture:false});app.renderTrainingPlan();app.autoGrowPlanTextarea(app.$('#trainingNotes'));
  app.applyTrainingLeaseControls();
};

app.closeTrainingRecoveryDialog = function closeTrainingRecoveryDialog(){
  const popup=app.$('#trainingRecoveryPopup');if(!popup)return;
  popup.classList.add('hidden');document.removeEventListener('keydown',app.trainingRecoveryKeydown,true);
  app.trainingRecoveryKeydown=null;
  const previous=app.trainingRecoveryPreviousFocus;app.trainingRecoveryPreviousFocus=null;
  if(previous?.isConnected&&!previous.closest('.hidden'))previous.focus();
};

app.openTrainingRecoveryDialog = function openTrainingRecoveryDialog(title,hint){
  const popup=app.$('#trainingRecoveryPopup');
  if(app.trainingRecoveryKeydown)document.removeEventListener('keydown',app.trainingRecoveryKeydown,true);
  if(popup.classList.contains('hidden'))app.trainingRecoveryPreviousFocus=document.activeElement;
  app.$('#trainingRecoveryTitle').textContent=title;app.$('#trainingRecoveryHint').textContent=hint||'';
  app.$('#trainingRecoveryStatus').textContent='';app.$('#trainingRecoveryActions').innerHTML='';popup.classList.remove('hidden');
  const onKeyDown=event=>{
    if(event.key==='Escape'){event.preventDefault();app.closeTrainingRecoveryDialog();return}
    if(event.key!=='Tab')return;
    const controls=[...popup.querySelectorAll('button:not([disabled]),[tabindex="0"]')].filter(el=>!el.closest('.hidden'));
    const first=controls[0],last=controls.at(-1);if(!popup.contains(document.activeElement)){event.preventDefault();first?.focus()}
    else if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
  };
  app.trainingRecoveryKeydown=onKeyDown;document.addEventListener('keydown',onKeyDown,true);app.$('#closeTrainingRecovery')?.focus();
};

app.fetchTrainingSessionParent = async function fetchTrainingSessionParent(sessionId){
  const {data,error}=await app.db.from('training_sessions').select('id,trained_on,label,theme,duration_minutes,notes,created_at,updated_at,created_by,updated_by,group_id,version,attendance_planned,attendance_started_at,workspace_id,team_id').eq('id',sessionId).maybeSingle();
  if(error)throw error;if(!data)return null;
  const previous=app.trainingState.recentSessions.find(session=>session.id===sessionId)||{};
  const source={...previous,...data};
  app.trainingState.recentSessions=[source,...app.trainingState.recentSessions.filter(session=>session.id!==sessionId)];
  return source;
};

app.restoreTrainingDraftRecord = async function restoreTrainingDraftRecord(record,{acceptConflict=false,asCopy=false}={}){
  let source=record.sessionId?app.trainingState.recentSessions.find(session=>session.id===record.sessionId):null;
  if(record.sessionId&&!asCopy){
    try{source=await app.fetchTrainingSessionParent(record.sessionId)||source}catch(_){/* Offline restoration remains available from the local document. */}
    if(!source){
      app.openTrainingRecoveryDialog('Séance cloud introuvable','Le brouillon local est complet et peut être restauré comme nouvelle séance, sans écriture automatique dans Supabase.');
      app.$('#trainingRecoveryBody').innerHTML='<div class="warning">La séance d’origine a peut-être été supprimée ou n’est plus accessible.</div>';
      const copy=document.createElement('button');copy.type='button';copy.className='primary';copy.textContent='Restaurer comme copie';copy.onclick=()=>app.restoreTrainingDraftRecord(record,{acceptConflict:true,asCopy:true}).catch(error=>app.handleError('restore missing training copy',error));
      const keep=document.createElement('button');keep.type='button';keep.className='ghost';keep.textContent='Garder le brouillon';keep.onclick=app.closeTrainingRecoveryDialog;app.$('#trainingRecoveryActions').append(copy,keep);return;
    }
  }
  const changed=(record.baseVersion!=null&&source?.version!=null&&record.baseVersion!==source.version)
    ||(record.baseUpdatedAt&&source?.updated_at&&record.baseUpdatedAt!==source.updated_at);
  if(record.sessionId&&source&&!acceptConflict&&changed){
    app.openTrainingRecoveryDialog('Deux versions de cette séance existent','La séance enregistrée sur le cloud a été modifiée depuis la création de ce brouillon. Aucun écrasement ne sera effectué automatiquement.');
    const body=app.$('#trainingRecoveryBody');
    body.innerHTML=`<div class="warning"><strong>Version locale</strong><div class="small">Sauvegardée le ${app.escapeHtml(new Date(record.savedAt).toLocaleString('fr-FR'))}</div></div><div class="trainingRecoveryItem" style="margin-top:9px"><strong>Version cloud</strong><div class="small">Enregistrée le ${app.escapeHtml(new Date(source.updated_at).toLocaleString('fr-FR'))}</div></div>`;
    const actions=app.$('#trainingRecoveryActions');
    const local=document.createElement('button');local.type='button';local.className='primary';local.textContent='Restaurer la version locale';local.onclick=()=>app.restoreTrainingDraftRecord(record,{acceptConflict:true}).catch(error=>app.handleError('restore local training draft',error));
    const cloud=document.createElement('button');cloud.type='button';cloud.className='ghost';cloud.textContent='Ouvrir la version cloud';cloud.onclick=()=>{app.trainingLocalState.ignored.add(record.draftId);app.closeTrainingRecoveryDialog();app.editTrainingSessionById(record.sessionId,{skipRecovery:true}).catch(error=>app.handleError('open cloud training session',error))};
    const copy=document.createElement('button');copy.type='button';copy.className='ghost';copy.textContent='Restaurer comme copie';copy.onclick=()=>app.restoreTrainingDraftRecord(record,{acceptConflict:true,asCopy:true}).catch(error=>app.handleError('restore training copy',error));
    actions.append(local,cloud,copy);return;
  }
  app.closeTrainingRecoveryDialog();
  if(record.sessionId&&!asCopy){
    if(!source)throw new Error('La séance enregistrée liée à ce brouillon est introuvable.');
    await app.editTrainingSessionById(record.sessionId,{skipRecovery:true});
  }else await app.startNewTraining({skipRecovery:true});
  // La séance restaurée conserve le workspace/team historiques de la séance liée.
  // Une restauration « comme copie » est une nouvelle séance : contexte laissé vide.
  if(record.sessionId&&!asCopy&&source){
    app.trainingState.sessionWorkspaceId=source.workspace_id??null;
    app.trainingState.sessionTeamId=source.team_id??null;
  }
  app.beginTrainingLocalDraft({draftId:record.draftId,revision:record.revision,baseUpdatedAt:asCopy?null:record.baseUpdatedAt,baseVersion:asCopy?null:record.baseVersion,sourceSessionId:asCopy?(record.sessionId||record.sourceSessionId):record.sourceSessionId});
  const restoredDocument=asCopy
    ?app.rekeyTrainingEditorDocument(record.document,record.sessionId||record.sourceSessionId||null)
    :record.document;
  await app.applyTrainingEditorDocument(restoredDocument,{
    reuseResultMeta:!asCopy&&record.baseVersion!=null&&record.baseVersion===source?.version
  });
  app.scheduleTrainingLocalDraft();
  app.refreshTrainingLocalHome();
};

app.renderTrainingDraftRecoveryList = function renderTrainingDraftRecoveryList(records,{history=false}={}){
  app.openTrainingRecoveryDialog(history?'Versions locales':'Une version non enregistrée de cette séance a été retrouvée.',history?'Restaurer une version antérieure conservera d’abord la version actuelle.':'Choisis le brouillon à reprendre. Aucune donnée ne sera envoyée au cloud.');
  const box=app.$('#trainingRecoveryBody');box.innerHTML='<div class="trainingRecoveryList"></div>';const list=box.firstElementChild;
  records.forEach(record=>{
    const item=document.createElement('div');item.className='trainingRecoveryItem';
    const saved=record.savedAt?new Date(record.savedAt).toLocaleString('fr-FR'):'date inconnue';
    item.innerHTML=`<div class="trainingRecoveryItemHead"><div><strong>${app.escapeHtml(record.meta?.theme||'Séance sans thème')}</strong><div class="small">${app.escapeHtml(record.meta?.groupName||'Groupe non indiqué')}${record.meta?.date?' · '+app.escapeHtml(record.meta.date):''}</div><div class="small">Sauvegardé le ${app.escapeHtml(saved)} · ${record.meta?.blockCount||0} bloc${record.meta?.blockCount===1?'':'s'}</div></div></div><div class="trainingRecoveryItemActions"><button class="primary" type="button" data-restore>${history?'Restaurer cette version':'Restaurer le brouillon'}</button>${history?'<button class="ghost hidden" type="button" data-restore-copy>Restaurer comme copie</button>':'<button class="ghost dangerAction" type="button" data-delete>Supprimer ce brouillon</button>'}</div>`;
    const status=app.$('#trainingRecoveryStatus');
    const copyButton=item.querySelector('[data-restore-copy]');
    if(copyButton)copyButton.onclick=async()=>{
      if(app.trainingSaveInFlight||app.trainingState.playerCollectionBusy){
        status.textContent='Attends la fin de l’enregistrement avant de créer une copie.';
        return;
      }
      if(app.trainingSessionIsDirty()&&!app.persistTrainingLocalDraft({scheduleCloud:false}).ok){
        status.textContent='La version actuelle n’a pas pu être conservée sur cet appareil.';
        return;
      }
      app.stopTrainingCloudTimers();
      copyButton.disabled=true;
      try{
        await app.restoreTrainingDraftRecord({...record,draftId:app.newUuid(),revision:0,
          sourceSessionId:record.sourceSessionId||app.trainingState.currentSessionId},{acceptConflict:true,asCopy:true});
      }catch(error){app.openTrainingRecoveryDialog('Restauration impossible',error.message)}
    };
    item.querySelector('[data-restore]').onclick=async()=>{
      if(history){
        if(!app.trainingLeaseCanMutate())return;
        const loadToken=app.trainingState.editorLoadToken;
        let cloudVersion=null;
        if(record.sessionId){
          try{cloudVersion=(await app.fetchTrainingSessionParent(record.sessionId))?.version}
          catch(error){app.$('#trainingRecoveryStatus').textContent=error.message;return}
        }
        if(loadToken!==app.trainingState.editorLoadToken||!app.trainingLeaseCanMutate()
          ||!item.isConnected||app.$('#trainingRecoveryPopup').classList.contains('hidden'))return;
        if(app.trainingSaveInFlight){
          status.textContent='Attends la fin de l’enregistrement avant de restaurer une version.';
          return;
        }
        if(app.trainingCloudState.conflict||record.sessionId!==app.trainingState.currentSessionId
          ||record.baseVersion!==app.trainingLocalState.baseVersion
          ||record.baseVersion!==cloudVersion){
          status.textContent='Cette version locale repose sur une autre version cloud. Tu peux la restaurer dans une nouvelle séance indépendante.';
          copyButton.classList.remove('hidden');
          return;
        }
        if(!app.checkpointTrainingLocalDraft('Avant restauration d’une version').ok)return;
        app.applyTrainingEditorDocument(record.document).then(()=>{app.persistTrainingLocalDraft({checkpointReason:'Version restaurée'});app.closeTrainingRecoveryDialog()}).catch(error=>{app.$('#trainingRecoveryStatus').textContent=error.message});
      }else app.restoreTrainingDraftRecord(record).catch(error=>{app.openTrainingRecoveryDialog('Restauration impossible',error.message)});
    };
    const deleteButton=item.querySelector('[data-delete]');if(deleteButton)deleteButton.onclick=()=>{
      if(!confirm('Supprimer définitivement ce brouillon local ?'))return;
      const result=app.trainingLocalState.store.remove(record);if(!result.ok){app.$('#trainingRecoveryStatus').textContent='Suppression locale impossible.';return}
      item.remove();if(!list.children.length)app.closeTrainingRecoveryDialog();
    };
    list.append(item);
  });
  const actions=app.$('#trainingRecoveryActions');
  const ignore=document.createElement('button');ignore.type='button';ignore.className='ghost';ignore.textContent='Ignorer pour le moment';ignore.onclick=()=>{records.forEach(record=>app.trainingLocalState.ignored.add(record.draftId));app.closeTrainingRecoveryDialog()};actions.append(ignore);
};

app.offerTrainingDraftRecovery = function offerTrainingDraftRecovery({sessionId}={}){
  const userId=app.currentUser?.id,workspaceId=app.state.workspaceId;if(!userId||!workspaceId)return;
  const result=app.trainingLocalState.store.list({userId,workspaceId});
  if(!result.ok){app.setTrainingLocalStatus('Sauvegarde locale impossible','error');return}
  if(result.unreadable.length){app.trainingLocalState.storageWarning='Une sauvegarde locale ancienne ou incompatible a été conservée.';app.setTrainingLocalStatus(app.trainingLocalState.storageWarning,'error')}
  const records=result.records.filter(record=>!app.trainingLocalState.ignored.has(record.draftId)&&(sessionId===undefined||record.sessionId===sessionId));
  if(records.length)app.renderTrainingDraftRecoveryList(records);
};

app.openTrainingLocalHistory = function openTrainingLocalHistory(){
  const identity=app.trainingDraftIdentity();if(!identity)return;
  const result=app.trainingLocalState.store.read(identity);if(!result.ok||!result.record?.history.length)return;
  const current=result.record;
  const records=[...current.history].reverse().map((entry,index)=>({...current,draftId:`history-${index}`,savedAt:entry.savedAt,document:entry.document,
    sessionId:entry.sessionId,baseVersion:entry.baseVersion,history:[],meta:app.trainingDraftMeta(entry.document)}));
  app.renderTrainingDraftRecoveryList(records,{history:true});
};

// Permanent list of on-device drafts. Reads the same versioned store as the
// editor; it never touches Supabase and never filters ignored drafts.
app.renderTrainingLocalHome = function renderTrainingLocalHome(){
  const section=app.$('#trainingLocalHome'),box=app.$('#trainingLocalHomeList'),count=app.$('#trainingLocalHomeCount');
  if(!section||!box)return;
  const userId=app.currentUser?.id,workspaceId=app.state.workspaceId;
  if(!userId||!workspaceId){section.classList.add('hidden');return}
  const result=app.trainingLocalState.store.list({userId,workspaceId});
  if(!result.ok){section.classList.add('hidden');return}
  if(result.unreadable.length){app.trainingLocalState.storageWarning='Une sauvegarde locale ancienne ou incompatible a été conservée.';app.setTrainingLocalStatus(app.trainingLocalState.storageWarning,'error')}
  const records=result.records;
  if(!records.length){section.classList.add('hidden');box.innerHTML='';if(count)count.textContent='';return}
  section.classList.remove('hidden');
  if(count)count.textContent=`${records.length} brouillon${records.length>1?'s':''}`;
  box.innerHTML='';
  records.forEach(record=>{
    const meta=record.meta||{},saved=record.savedAt?new Date(record.savedAt).toLocaleString('fr-FR'):'';
    const kind=record.sessionId?'Modifications d’une séance enregistrée':'Nouvelle séance';
    const card=document.createElement('div');card.className='trainingLocalDraft';
    card.innerHTML=`<div class="trainingLocalDraftTop"><div class="trainingLocalDraftTitle"><strong>${app.escapeHtml(meta.theme||'Séance sans thème')}</strong><div class="trainingLocalDraftGroup">${app.escapeHtml(meta.groupName||'Groupe non indiqué')}</div><div class="small">${app.escapeHtml(kind)}${meta.date?' · '+app.escapeHtml(meta.date):''} · ${meta.blockCount||0} bloc${meta.blockCount===1?'':'s'}${saved?' · Sauvegardé le '+app.escapeHtml(saved):''}</div></div><div class="trainingLocalDraftActions"><button class="ghost" type="button" data-resume>Reprendre</button><button class="ghost dangerAction" type="button" data-delete>Supprimer</button></div></div>`;
    const resume=()=>app.restoreTrainingDraftRecord(record).catch(error=>app.handleError('resume training draft',error));
    card.onclick=resume;
    card.querySelector('[data-resume]').onclick=event=>{event.stopPropagation();resume()};
    card.querySelector('[data-delete]').onclick=event=>{event.stopPropagation();app.deleteTrainingLocalDraft(record)};
    box.append(card);
  });
};

app.deleteTrainingLocalDraft = function deleteTrainingLocalDraft(record){
  if(!confirm('Supprimer définitivement ce brouillon local ? La séance enregistrée sur le cloud (si elle existe) n’est pas supprimée.'))return;
  const result=app.trainingLocalState.store.remove({userId:record.userId,workspaceId:record.workspaceId,draftId:record.draftId});
  if(!result.ok){app.handleError('delete training draft',new Error('Suppression locale impossible.'));return}
  app.renderTrainingLocalHome();
};

app.refreshTrainingLocalHome = function refreshTrainingLocalHome(){
  const home=app.$('#trainingHome');
  if(home&&!home.classList.contains('hidden'))app.renderTrainingLocalHome();
};

// Tab conflicts are surfaced through a non-modal notice plus an explicit
// resolution dialog. No "force" action ever overwrites the other tab's draft.
app.showTrainingConflictBanner = function showTrainingConflictBanner(){
  const notice=app.$('#trainingConflictNotice');if(!notice)return;
  if(!app.trainingLocalState.conflict||app.$('#trainingSession')?.classList.contains('hidden')){notice.classList.add('hidden');return}
  const message=app.$('#trainingConflictMessage');
  if(message)message.textContent='Cette séance a été modifiée dans un autre onglet. Pour éviter de perdre des données, nous avons interrompu son enregistrement local dans cet onglet.';
  notice.classList.remove('hidden');
};

app.hideTrainingConflictBanner = function hideTrainingConflictBanner(){
  app.$('#trainingConflictNotice')?.classList.add('hidden');
};

app.registerTrainingTabConflict = function registerTrainingTabConflict(info={}){
  const local=app.trainingLocalState;
  if(info.ownerTabId&&info.ownerTabId===local.tabId)return;
  const sameDraft=!!info.draftId&&info.draftId===local.draftId;
  const sameSession=!sameDraft&&!!info.sessionId&&info.sessionId===app.trainingState.currentSessionId;
  if(!sameDraft&&!sameSession)return;
  local.conflict={
    kind:sameDraft?'sameDraft':'sameSession',
    draftId:info.draftId||local.draftId,sessionId:info.sessionId||app.trainingState.currentSessionId||null,
    revision:info.revision??null,savedAt:info.savedAt||null,ownerTabId:info.ownerTabId||null
  };
  app.setTrainingLocalStatus('Conflit avec un autre onglet','error');
  app.showTrainingConflictBanner();
};

app.currentTrainingConflict = function currentTrainingConflict(){
  const local=app.trainingLocalState;
  if(local.conflict&&typeof local.conflict==='object')return local.conflict;
  return {kind:'sameDraft',draftId:local.draftId,sessionId:app.trainingState.currentSessionId||null,revision:null,savedAt:null};
};

app.openTrainingConflictResolution = function openTrainingConflictResolution(){
  const conflict=app.currentTrainingConflict();
  const sameDraft=conflict.kind==='sameDraft';
  app.openTrainingRecoveryDialog('Cette séance est modifiée dans un autre onglet','Cette séance a été modifiée dans un autre onglet. Pour éviter de perdre des données, nous avons interrompu son enregistrement local dans cet onglet.');
  const saved=conflict.savedAt?`<div class="small" style="margin-top:6px">Dernière version détectée le ${app.escapeHtml(new Date(conflict.savedAt).toLocaleString('fr-FR'))}.</div>`:'';
  app.$('#trainingRecoveryBody').innerHTML=`<div class="warning"><strong>${sameDraft?'Même brouillon local':'Deux brouillons liés à la même séance'}</strong><div class="small">${sameDraft?'Le même brouillon a été modifié dans un autre onglet.':'Un autre onglet travaille sur un brouillon distinct pour la même séance enregistrée.'}</div>${saved}</div>`;
  const actions=app.$('#trainingRecoveryActions');
  const resume=document.createElement('button');resume.type='button';resume.className='primary';resume.textContent='Reprendre ici depuis la dernière version';resume.onclick=()=>app.resumeTrainingFromLatest().catch(error=>{app.$('#trainingRecoveryStatus').textContent=error.message});
  const concede=document.createElement('button');concede.type='button';concede.className='ghost';concede.textContent='Revenir à l’autre onglet';concede.onclick=()=>app.concedeTrainingTab();
  const fork=document.createElement('button');fork.type='button';fork.className='ghost';fork.textContent='Garder mon travail comme brouillon distinct';fork.onclick=()=>app.forkCurrentTrainingDraft().catch(error=>{app.$('#trainingRecoveryStatus').textContent=error.message});
  actions.append(resume,concede,fork);
};

app.concedeTrainingTab = function concedeTrainingTab(){
  const local=app.trainingLocalState;
  local.suppressed=true;local.conflict=null;
  if(local.timer){clearTimeout(local.timer);local.timer=null}
  app.closeTrainingRecoveryDialog();
  app.setTrainingLocalStatus('Cet onglet n’enregistre plus. Reprends dans l’autre onglet.','error');
  app.hideTrainingConflictBanner();
};

app.resumeTrainingFromLatest = async function resumeTrainingFromLatest(){
  const local=app.trainingLocalState,conflict=app.currentTrainingConflict();
  let record=null;
  if(conflict.kind==='sameDraft'){
    const identity=app.trainingDraftIdentity();
    if(identity)record=local.store.read(identity).record||null;
  }else{
    const list=local.store.list({userId:app.currentUser?.id,workspaceId:app.state.workspaceId});
    if(list.ok){
      const sessionId=conflict.sessionId||app.trainingState.currentSessionId;
      record=list.records.find(item=>item.sessionId&&item.sessionId===sessionId&&item.draftId!==local.draftId)||null;
    }
  }
  if(!record)throw new Error('Aucune autre version locale n’est disponible.');
  app.closeTrainingRecoveryDialog();
  app.beginTrainingLocalDraft({draftId:record.draftId,revision:record.revision,baseUpdatedAt:record.baseUpdatedAt||null,baseVersion:record.baseVersion??app.trainingLocalState.baseVersion,sourceSessionId:record.sourceSessionId||null});
  await app.applyTrainingEditorDocument(record.document);
  app.persistTrainingLocalDraft({checkpointReason:'Reprise après conflit'});
  app.hideTrainingConflictBanner();
  app.refreshTrainingLocalHome();
};

app.forkCurrentTrainingDraft = function forkCurrentTrainingDraft(){
  const local=app.trainingLocalState;
  const baseUpdatedAt=local.baseUpdatedAt||null,baseVersion=local.baseVersion,sourceSessionId=local.sourceSessionId||null;
  app.closeTrainingRecoveryDialog();
  app.beginTrainingLocalDraft({draftId:app.newUuid(),revision:0,baseUpdatedAt,baseVersion,sourceSessionId});
  app.persistTrainingLocalDraft({checkpointReason:'Brouillon distinct'});
  app.hideTrainingConflictBanner();
  app.refreshTrainingLocalHome();
};

app.initTrainingLocalDrafts = function initTrainingLocalDrafts(){
  const local=app.trainingLocalState;if(local.initialized)return;local.initialized=true;
  app.resetTrainingSessionContext();
  // Identite par document : sessionStorage est clone lors d'une duplication d'onglet
  // dans plusieurs navigateurs et ne garantit donc pas l'exclusivite inter-instance.
  local.tabId=app.newUuid();
  app.trainingLeaseState.instanceId=local.tabId;
  local.store=app.createTrainingDraftStore();
  const originalShowSignedOut=app.showSignedOut;
  app.showSignedOut=function showSignedOutWithTrainingDraft(){
    app.reconcileTrainingLocalDraft({checkpointReason:'Déconnexion',scheduleCloud:false});
    local.suppressed=true;
    if(!app.trainingSaveInFlight)void app.releaseTrainingSessionLease();
    return originalShowSignedOut.apply(this,arguments);
  };
  app.$('#trainingDate')?.addEventListener('change',updateTrainingAttendanceDefaults);
  app.$('#trainingSession')?.addEventListener('input',app.markTrainingEdited);
  app.$('#trainingSession')?.addEventListener('change',app.markTrainingEdited);
  const groupSelect=app.$('#trainingGroup');
  groupSelect?.addEventListener('focus',()=>{app.trainingPreviousGroupId=groupSelect.value});
  groupSelect?.addEventListener('pointerdown',()=>{app.trainingPreviousGroupId=groupSelect.value});
  app.$('#undoTrainingAction').onclick=app.undoTrainingAction;app.$('#openTrainingLocalHistory').onclick=app.openTrainingLocalHistory;
  app.$('#resolveTrainingConflict').onclick=app.openTrainingConflictResolution;
  app.$('#resolveTrainingCloudConflict').onclick=()=>app.showTrainingSaveConflict(app.trainingCloudState.conflict?.remoteUpdatedAt||null);
  app.$('#trainingLockAction').onclick=()=>{
    const sessionId=app.trainingLeaseState.sessionId||app.trainingState.currentSessionId;
    if(sessionId)app.acquireTrainingSessionLease(sessionId).catch(error=>app.handleError('training lease acquire',error));
  };
  app.initTrainingCloudAutosave();
  app.initTrainingAttendancePoll?.();
  app.$('#closeTrainingRecovery').onclick=app.closeTrainingRecoveryDialog;
  app.$('#trainingRecoveryPopup').onclick=event=>{if(event.target===app.$('#trainingRecoveryPopup'))app.closeTrainingRecoveryDialog()};
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){app.reconcileTrainingLocalDraft({scheduleCloud:false});return}
    const lease=app.trainingLeaseState;
    if(lease.status==='owned'&&lease.sessionId&&lease.token){
      app.stopTrainingLeaseTimers();void app.renewTrainingSessionLease();
    }
  });
  window.addEventListener('pagehide',()=>{
    app.reconcileTrainingLocalDraft({scheduleCloud:false});
    if(!app.trainingSaveInFlight)void app.releaseTrainingSessionLease();
  });
  app.$('#trainingSession')?.addEventListener('click',event=>{
    if(app.trainingLeaseCanMutate())return;
    const button=event.target.closest('button');
    if(button&&(button.id==='cancelTraining'||button.id==='openTrainingLocalHistory'||button.id==='trainingLockAction'
      ||button.id==='resolveTrainingConflict'||button.id==='resolveTrainingCloudConflict'
      ||button.classList.contains('trainingPlanToggle')||button.hasAttribute('data-close')))return;
    if(event.target.closest('input,select,textarea,button')){event.preventDefault();event.stopImmediatePropagation()}
  },true);
  if(typeof MutationObserver==='function'){
    const observer=new MutationObserver(()=>app.applyTrainingLeaseControls());
    observer.observe(app.$('#trainingSession'),{childList:true,subtree:true});
    app.trainingLeaseObserver=observer;
  }
  if(typeof BroadcastChannel==='function'){
    local.channel=new BroadcastChannel('kinball-training-drafts');
    local.channel.onmessage=event=>{
      const message=event.data||{};
      if(message.revision<=local.revision&&message.draftId===local.draftId)return;
      app.registerTrainingTabConflict(message);
    };
  }
  window.addEventListener('storage',event=>{
    if(!event.newValue||(!event.key?.startsWith(local.store.prefix)&&!event.key?.startsWith(local.store.archivePrefix)))return;
    try{
      const record=JSON.parse(event.newValue);
      const sameAccount=record.userId===app.currentUser?.id&&record.workspaceId===app.state.workspaceId;
      if(!sameAccount)return;
      if(record.revision<=local.revision&&record.draftId===local.draftId)return;
      app.registerTrainingTabConflict(record);
    }catch(_){/* The unreadable value remains untouched for explicit recovery handling. */}
  });
};

app.confirmTrainingSessionLeave = function confirmTrainingSessionLeave(){
  const popup=app.$('#trainingUnsavedPopup');
  if(!popup)return Promise.resolve(true);
  popup.classList.remove('hidden');
  return new Promise(resolve=>{
    const previousFocus=document.activeElement;
    let settled=false;
    const settle=(answer,{discard=false}={})=>{
      if(settled)return;
      settled=true;
      app.$('#trainingUnsavedDiscard').onclick=null;
      app.$('#trainingUnsavedKeep').onclick=null;
      app.$('#trainingUnsavedStay').onclick=null;
      app.$('#closeTrainingUnsaved').onclick=null;
      popup.onclick=null;
      document.removeEventListener('keydown',onKeyDown,true);
      if(app.cancelTrainingUnsavedDialog===cancel)app.cancelTrainingUnsavedDialog=null;
      popup.classList.add('hidden');
      // The user accepted the loss: drop the baseline so the replayed navigation
      // is not intercepted again by this very guard.
      if(answer){
        if(discard)app.abandonTrainingLocalDraft();
        else{
          app.persistTrainingLocalDraft();
          if(app.trainingLocalState.draftId)app.trainingLocalState.ignored.add(app.trainingLocalState.draftId);
          app.trainingLocalState.suppressed=true;
        }
        app.trainingSessionBaseline=null;
      }
      if(previousFocus?.isConnected&&!previousFocus.closest('.hidden'))previousFocus.focus();
      resolve(answer);
    };
    const cancel=()=>settle(false);
    app.cancelTrainingUnsavedDialog=cancel;
    const onKeyDown=event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();settle(false);return}
      if(event.key!=='Tab')return;
      const controls=[...popup.querySelectorAll('button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')].filter(el=>!el.closest('.hidden'));
      const first=controls[0],last=controls.at(-1);
      if(!popup.contains(document.activeElement)){event.preventDefault();first?.focus();return}
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
    };
    app.$('#trainingUnsavedDiscard').onclick=()=>settle(true,{discard:true});
    app.$('#trainingUnsavedKeep').onclick=()=>settle(true);
    app.$('#trainingUnsavedStay').onclick=()=>settle(false);
    app.$('#closeTrainingUnsaved').onclick=()=>settle(false);
    popup.onclick=e=>{if(e.target===popup)settle(false)};
    document.addEventListener('keydown',onKeyDown,true);
    app.$('#trainingUnsavedStay')?.focus();
  });
};

// Session editor exits are intercepted in one place rather than per handler,
// so bootstrap.js keeps its wiring and future exits stay covered. Capture phase
// runs before the existing onclick assignments.
const TRAINING_SESSION_EXIT_IDS=new Set(['trainingBackHome','homeBtn','logout']);

document.addEventListener('click',event=>{
  const box=app.$('#trainingSession');
  if(!box||box.classList.contains('hidden'))return;
  const target=event.target;
  const id=target?.closest?.('[id]')?.id||'';
  const link=target?.closest?.('a[href]');
  if(!TRAINING_SESSION_EXIT_IDS.has(id)&&!link)return;
  if(app.trainingSaveInFlight&&app.trainingLeaseState.status==='pending'){
    event.preventDefault();event.stopImmediatePropagation();
    app.trainingStatus('Attends la confirmation de création de la séance avant de quitter.',true);
    return;
  }
  const dirty=app.trainingSessionIsDirty();
  if(!dirty&&app.trainingLeaseState.status!=='owned')return;
  event.preventDefault();
  event.stopImmediatePropagation();
  (dirty?app.confirmTrainingSessionLeave():Promise.resolve(true)).then(async leave=>{
    if(!leave)return;
    await app.releaseTrainingSessionLease();
    // Replay the intended navigation once the user accepted the loss.
    if(id)app.$('#'+id)?.click();
    else link?.click();
  });
},true);

window.addEventListener('beforeunload',event=>{
  if(!app.trainingSessionIsDirty()&&!(app.trainingSaveInFlight&&app.trainingLeaseState.status==='pending'))return;
  event.preventDefault();
  event.returnValue='';
});

app.renderHistoryPlayers = function renderHistoryPlayers(){
  const sel=app.$('#historyPlayer');if(!sel)return;
  const current=sel.value;
  sel.innerHTML='<option value="">— Choisir un joueur —</option>';
  app.trainingState.players.forEach(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.display_name;sel.append(o)});
  if([...sel.options].some(o=>o.value===current)) sel.value=current;
};

app.unpackTrainingNotes = function unpackTrainingNotes(raw){
  const text=raw||'';
  const pos=text.lastIndexOf(app.TRAINING_PLAN_MARKER);
  if(pos<0||!text.endsWith(']]')) return {notes:text,plan:[]};
  const encoded=text.slice(pos+app.TRAINING_PLAN_MARKER.length,-2);
  try{
    const parsed=JSON.parse(decodeURIComponent(encoded));
    const plan=Array.isArray(parsed)?parsed.map(b=>({
      ...b,
      // Rétrocompatibilité avec les séances enregistrées avant la persistance du champ draft :
      // les blocs envoyés au brouillon avaient déjà leur heure vidée.
      draft:b?.draft===true||(b?.draft==null&&!String(b?.start||'').trim())
    })):[];
    return {notes:text.slice(0,pos).trimEnd(),plan};
  }catch(_){return {notes:text,plan:[]}}
};

app.packTrainingNotes = function packTrainingNotes(notes,plan){
  const clean=(notes||'').trim();
  const blocks=(plan||[]).map(({id,start,duration,track,title,details,attention,sourceType,exerciseId,collectStats,focus,draft})=>({id,start,duration,track,title,details,attention,sourceType:sourceType||'free',exerciseId:exerciseId||null,collectStats:!!collectStats,focus:focus||null,draft:!!draft}));
  if(!blocks.length)return clean||null;
  return `${clean}${app.TRAINING_PLAN_MARKER}${encodeURIComponent(JSON.stringify(blocks))}]]`;
};

app.normalizePlanTime = function normalizePlanTime(v){
  const m=String(v||'').trim().match(/^(\d{1,2})(?::?(\d{2}))?$/);
  if(!m)return String(v||'').trim();
  const h=Math.max(0,Math.min(23,Number(m[1]))),min=Math.max(0,Math.min(59,Number(m[2]||0)));
  return `${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}`;
};

app.planTimeMinutes = function planTimeMinutes(v){
  const m=String(v||'').match(/^(\d{1,2}):(\d{2})$/);return m?Number(m[1])*60+Number(m[2]):99999;
};

app.planEndTime = function planEndTime(start,duration){
  const mins=app.planTimeMinutes(start);if(mins===99999)return '';
  const total=(mins+(Number(duration)||0))%(24*60);return `${String(Math.floor(total/60)).padStart(2,'0')}:${String(total%60).padStart(2,'0')}`;
};

app.trainingTrackLabel = function trainingTrackLabel(t){return t==='court1'?'Terrain 1 (fond)':t==='court2'?'Terrain 2 (entrée)':t==='both'?'Deux terrains / commun':'Autre'};

app.trainingPlanStartValue = function trainingPlanStartValue(){
  const input=app.$('#trainingPlanStart');
  if(input&&app.normalizePlanTime(input.value).match(/^\d{2}:\d{2}$/))return app.normalizePlanTime(input.value);
  const mins=app.trainingState.planBlocks.filter(b=>!b.draft).map(b=>app.planTimeMinutes(b.start)).filter(x=>x!==99999);
  if(mins.length){const m=Math.min(...mins);return `${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`}
  return '13:30';
};

app.recalculateTrainingPlanTimes = function recalculateTrainingPlanTimes(){
  let base=app.planTimeMinutes(app.trainingPlanStartValue());if(base===99999)base=13*60+30;
  let court1=base,court2=base;
  app.trainingState.planBlocks.forEach(b=>{
    if(b.draft){b.start='';return}
    const d=Math.max(0,Number(b.duration)||0);
    if(b.track==='court1'){b.start=app.minutesToPlanTime(court1);court1+=d}
    else if(b.track==='court2'){b.start=app.minutesToPlanTime(court2);court2+=d}
    else{const start=Math.max(court1,court2);b.start=app.minutesToPlanTime(start);court1=start+d;court2=start+d}
  });
};

app.minutesToPlanTime = function minutesToPlanTime(total){total=((Number(total)||0)%(24*60)+24*60)%(24*60);return `${String(Math.floor(total/60)).padStart(2,'0')}:${String(total%60).padStart(2,'0')}`};

app.seedTrainingPlan27092026 = function seedTrainingPlan27092026(){
  return [
    {start:'13:30',duration:30,track:'both',title:'Échauffement',details:'Échauffement collectif 30 min.',attention:''},
    {start:'14:00',duration:10,track:'both',title:'Glissades',details:'Glissades simples puis à deux sur ligne : un joueur part glisser un ballon presque extérieur, l’autre vient en soutien. 5 min + 5 min max.',attention:''},
    {start:'14:10',duration:5,track:'both',title:'Routine frappes à 2 bras',details:'Routine de frappes à 2 bras.',attention:'Correction si nécessaire, sans allonger le bloc.'},
    {start:'14:15',duration:15,track:'both',title:'Régularité de frappe',details:'Régularité à 4 m à 90°, puis à 7 m droit.',attention:'Chercher d’abord contrôle et trajectoire.'},
    {start:'14:30',duration:20,track:'court1',title:'1v1 — situation de gel',details:'Tester une situation de gel en lançant le ballon à la cellule, éventuellement en mode 4 colonnes. Le frappeur travaille 6 frappes de suite ; possible à deux pour enchaîner. Compter les points marqués et les fautes.',attention:'Format encore à valider : observer si le rythme permet assez de répétitions.'},
    {start:'14:30',duration:20,track:'court2',title:'Frappe 1 bras — apprentissage',details:'Travail / apprentissage de la frappe à 1 bras pour les plus jeunes.',attention:'Garder une structure simple et stable pour les joueurs qui ne maîtrisent pas encore le geste.'},
    {start:'14:50',duration:20,track:'court1',title:'Routine frappe 1 bras',details:'Routine de frappe à 1 bras pour les joueurs qui maîtrisent déjà la base. Possibilité d’introduire des variations de course, de rythme et de préparation.',attention:'Pour les joueurs qui portent le ballon : privilégier un objectif de trajectoire et de longueur, puissance autour de 70–80 %.'},
    {start:'14:50',duration:20,track:'court2',title:'Frappe 1 bras — consolidation',details:'Poursuite de l’apprentissage 1 bras : répétitions simples, distance au ballon et course cohérente.',attention:'Stabiliser les invariants avant d’ajouter beaucoup de variabilité.'},
    {start:'15:10',duration:15,track:'court1',title:'Frappe plus rapide / feinte bras droit–bras gauche',details:'Travail spécifique pour accélérer la frappe et améliorer la feinte bras droit / bras gauche. Sur la frappe bras gauche, tester la consigne de poussée du pied droit.',attention:'La poussée du pied droit est à tester comme contrainte, pas à imposer comme vérité technique. Observer l’effet sur la vitesse et la trajectoire.'},
    {start:'15:10',duration:15,track:'court2',title:'Frappe 1 bras — cible et régularité',details:'Continuer le travail 1 bras avec une cible simple et une intensité contrôlée.',attention:'Donner surtout un feedback externe : zone atteinte, longueur, trajectoire.'},
    {start:'15:25',duration:20,track:'both',title:'1v1 E',details:'Départ du frappeur face au défenseur. Travail sur un quart de terrain. Défenseur placé à plus de 4 m.',attention:'Observer le transfert du travail de frappe vers une vraie situation offensive.'},
    {start:'15:45',duration:25,track:'both',title:'1v1 RG',details:'Tout le monde ne passe pas en défense : volontaires uniquement, pas les juniors. Faire surtout travailler l’attaque : 5 attaques chacun en alternance.',attention:'Priorité à la qualité des répétitions offensives.'},
    {start:'16:10',duration:20,track:'both',title:'1v1 R',details:'Situation 1v1 avec R. Contrainte du R encore à préciser.',attention:'Idée de départ : le R choisit sa position avant le début de l’attaque et la conserve jusqu’au déclenchement de la frappe ; modifier sa position entre les attaques.'}
  ].map(b=>app.newPlanBlock(b));
};

app.newPlanBlock = function newPlanBlock(seed={}){
  const id=app.isTrainingOccurrenceId(seed.id)?seed.id:app.newUuid();
  return {id,start:seed.draft?'':(seed.start||app.trainingPlanStartValue()),duration:seed.duration??10,track:seed.track||'both',title:seed.title||'',details:seed.details||'',attention:seed.attention||'',sourceType:seed.sourceType||'free',exerciseId:seed.exerciseId||null,collectStats:!!seed.collectStats,focus:seed.focus||null,draft:!!seed.draft,expanded:seed.expanded??false};
};

app.isTrainingOccurrenceId = function isTrainingOccurrenceId(value){
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||''));
};

// Normalise les identifiants canoniques (UUID de bloc et d'occurrence) directement
// dans l'état de l'éditeur, AVANT toute capture. Un identifiant valide et unique une
// fois posé n'est jamais régénéré : l'opération est idempotente et ne produit donc
// ni boucle de sauvegarde ni faux changement utilisateur. Un exercice de plan réutilise
// l'occurrence de son bloc ; les autres reçoivent un UUID valide et distinct.
app.ensureTrainingOccurrenceIds = function ensureTrainingOccurrenceIds(){
  const blocks=app.trainingState.planBlocks||[];
  const seenBlocks=new Set();
  const remapped=new Map();
  blocks.forEach(block=>{
    const previous=block.id;
    if(!app.isTrainingOccurrenceId(previous)||seenBlocks.has(previous)){
      block.id=app.newUuid();
      if(app.isTrainingOccurrenceId(previous))remapped.set(previous,block.id);
    }
    seenBlocks.add(block.id);
  });
  const blocksById=new Map(blocks.map(block=>[block.id,block]));
  const seenOccurrences=new Set();
  (app.trainingState.sessionExercises||[]).forEach(exercise=>{
    if(exercise.fromPlanBlockId&&remapped.has(exercise.fromPlanBlockId))exercise.fromPlanBlockId=remapped.get(exercise.fromPlanBlockId);
    const block=exercise.fromPlanBlockId?blocksById.get(exercise.fromPlanBlockId):null;
    if(block){exercise.occurrenceId=block.id;seenOccurrences.add(block.id);return;}
    if(!app.isTrainingOccurrenceId(exercise.occurrenceId)||seenOccurrences.has(exercise.occurrenceId))exercise.occurrenceId=app.newUuid();
    seenOccurrences.add(exercise.occurrenceId);
  });
};

app.hydrateTrainingPlanBlocks = function hydrateTrainingPlanBlocks(plan,{copyFromSessionId=null,copyableOccurrenceIds=null}={}){
  const seen=new Set();
  return (plan||[]).map(source=>{
    const sourceId=app.isTrainingOccurrenceId(source?.id)&&!seen.has(source.id)?source.id:null;
    if(sourceId)seen.add(sourceId);
    const id=copyFromSessionId||!sourceId?app.newUuid():sourceId;
    const block={...app.newPlanBlock({...source,id}),...source,id,expanded:false};
    if(copyFromSessionId&&sourceId&&(!copyableOccurrenceIds||copyableOccurrenceIds.has(sourceId))){
      block.copyDiagramsFromSessionId=copyFromSessionId;
      block.copyDiagramsFromOccurrenceId=sourceId;
    }
    return block;
  });
};

app.trainingOccurrenceCopySource = function trainingOccurrenceCopySource(item){
  const explicitOccurrenceId=item?.copyDiagramsFromOccurrenceId||null;
  if(item?.copyDiagramsFromSessionId&&app.isTrainingOccurrenceId(explicitOccurrenceId)){
    return {sessionId:item.copyDiagramsFromSessionId,occurrenceId:explicitOccurrenceId};
  }
  const occurrenceId=item?.occurrenceId||item?.id||null;
  return app.trainingState.currentSessionId&&app.trainingState.persistedOccurrenceIds?.has(occurrenceId)
    ?{sessionId:app.trainingState.currentSessionId,occurrenceId}:null;
};

app.duplicateTrainingPlanBlockData = function duplicateTrainingPlanBlockData(source,{draft=source.draft}={}){
  const copySource=app.trainingOccurrenceCopySource(source);
  return {...source,id:app.newUuid(),draft:!!draft,start:draft?'':source.start,expanded:false,
    copyDiagramsFromSessionId:copySource?.sessionId||null,
    copyDiagramsFromOccurrenceId:copySource?.occurrenceId||null};
};

app.rekeyTrainingEditorDocument = function rekeyTrainingEditorDocument(document,sourceSessionId){
  const copy=JSON.parse(JSON.stringify(document));
  const blockIds=new Map();
  copy.planBlocks=(copy.planBlocks||[]).map(block=>{
    const oldId=app.isTrainingOccurrenceId(block.id)?block.id:null;
    const id=app.newUuid();
    if(oldId)blockIds.set(oldId,id);
    return {...block,id,
      copyDiagramsFromSessionId:oldId?(block.copyDiagramsFromSessionId||sourceSessionId||null):null,
      copyDiagramsFromOccurrenceId:oldId?(block.copyDiagramsFromOccurrenceId||oldId):null};
  });
  copy.sessionExercises=(copy.sessionExercises||[]).map(exercise=>{
    const oldOccurrence=app.isTrainingOccurrenceId(exercise.occurrenceId)?exercise.occurrenceId:null;
    const planId=exercise.fromPlanBlockId&&blockIds.get(exercise.fromPlanBlockId);
    const occurrenceId=planId||app.newUuid();
    return {...exercise,occurrenceId,fromPlanBlockId:planId||null,
      copyDiagramsFromSessionId:oldOccurrence?(exercise.copyDiagramsFromSessionId||sourceSessionId||null):null,
      copyDiagramsFromOccurrenceId:oldOccurrence?(exercise.copyDiagramsFromOccurrenceId||oldOccurrence):null};
  });
  return copy;
};

app.planExerciseById = function planExerciseById(id){return app.trainingState.exercises.find(ex=>ex.id===id)||null};

app.planExerciseOptions = function planExerciseOptions(selected=''){
  return '<option value="">— Choisir un exercice —</option>'+app.trainingState.exercises.filter(ex=>ex.active).map(ex=>`<option value="${app.escapeAttr(ex.id)}"${ex.id===selected?' selected':''}>${app.escapeHtml(ex.name)} · ${app.escapeHtml(app.categoryLabel(ex))}</option>`).join('');
};

app.planExerciseDetails = function planExerciseDetails(ex,focus=null){
  if(!ex)return '';
  const parts=[];
  if(ex.description)parts.push(ex.description);
  if(ex.objective)parts.push(`Objectif : ${ex.objective}`);
  if(focus==='attaque'&&ex.attack_instruction)parts.push(ex.attack_instruction);
  if(focus==='defense'&&ex.defense_instruction)parts.push(ex.defense_instruction);
  return parts.join('\n');
};

app.autoGrowPlanTextarea = function autoGrowPlanTextarea(el){
  if(!el)return;
  const grow=()=>{
    el.style.height='auto';
    const minHeight=el.classList.contains('tr-note')?76:132;
    const target=Math.max(minHeight,el.scrollHeight+2);
    el.style.height=`${target}px`;
    el.style.maxHeight='none';
    el.style.overflowY='hidden';
  };
  grow();
  requestAnimationFrame(grow);
};

app.planGeneratedExercise = function planGeneratedExercise(block){return app.trainingState.sessionExercises.find(ex=>ex.fromPlanBlockId===block.id)||null};

app.planExerciseLocalKey = function planExerciseLocalKey(block){return `plan-${block.id}-${block.exerciseId||'none'}`};

app.syncPlanStatExercises = function syncPlanStatExercises(){
  const wanted=new Set();
  app.trainingState.planBlocks.forEach(b=>{
    if(b.draft||b.sourceType!=='library'||!b.exerciseId||!b.collectStats)return;
    const base=app.planExerciseById(b.exerciseId);if(!base)return;
    wanted.add(b.id);
    let sx=app.planGeneratedExercise(b);
    if(!sx){
      sx={...base,focus:app.isDualExercise(base)?(b.focus||null):null,localKey:app.planExerciseLocalKey(b),occurrenceId:b.id,expanded:false,fromPlanBlockId:b.id};
      app.trainingState.sessionExercises.push(sx);
    }else{
      const expanded=sx.expanded;
      Object.assign(sx,base,{localKey:app.planExerciseLocalKey(b),occurrenceId:b.id,expanded,fromPlanBlockId:b.id,focus:app.isDualExercise(base)?(b.focus||null):null});
    }
  });
  app.trainingState.sessionExercises=app.trainingState.sessionExercises.filter(ex=>!ex.fromPlanBlockId||wanted.has(ex.fromPlanBlockId));
};

app.bindLoadedStatsToPlanBlocks = function bindLoadedStatsToPlanBlocks(){
  const used=new Set();
  app.trainingState.planBlocks.forEach(b=>{
    if(b.draft||b.sourceType!=='library'||!b.exerciseId||!b.collectStats)return;
    const sx=app.trainingState.sessionExercises.find(ex=>!used.has(ex.localKey)&&ex.occurrenceId===b.id)
      ||app.trainingState.sessionExercises.find(ex=>!used.has(ex.localKey)&&ex.id===b.exerciseId);
    if(sx){sx.occurrenceId=b.id;sx.fromPlanBlockId=b.id;sx.localKey=app.planExerciseLocalKey(b);sx.focus=app.isDualExercise(sx)?(b.focus||sx.focus||null):null;used.add(sx.localKey)}
  });
  app.syncPlanStatExercises();
};

app.captureTrainingPlan = function captureTrainingPlan(){
  app.$$('#trainingPlanTimeline [data-plan-id]').forEach(card=>{
    const b=app.trainingState.planBlocks.find(x=>x.id===card.dataset.planId);if(!b)return;
    b.duration=Math.max(0,Number(card.querySelector('.planDuration')?.value)||0);
    b.track=card.querySelector('.planTrack')?.value||'both';
    b.title=card.querySelector('.planTitle')?.value.trim()||'';
    b.details=card.querySelector('.planDetails')?.value||'';
    b.attention=card.querySelector('.planAttention')?.value||'';
    b.sourceType=card.querySelector('.planSourceType')?.value||'free';
    b.exerciseId=b.sourceType==='library'?(card.querySelector('.planExercise')?.value||null):null;
    b.collectStats=b.sourceType==='library'&&!!card.querySelector('.planCollectStats')?.checked;
    b.focus=card.querySelector('.planFocus')?.value||null;
  });
  app.syncPlanStatExercises();
};

app.addTrainingPlanBlock = function addTrainingPlanBlock(seed={}){if(!app.trainingLeaseCanMutate())return;app.captureTrainingPlan();app.trainingState.planBlocks.push(app.newPlanBlock(seed));app.recalculateTrainingPlanTimes();app.renderTrainingPlan();app.persistTrainingLocalDraft({checkpointReason:'Ajout d’un bloc'});};

app.moveTrainingPlanBlock = function moveTrainingPlanBlock(id,delta){if(!app.trainingLeaseCanMutate())return;app.captureTrainingPlan();const i=app.trainingState.planBlocks.findIndex(x=>x.id===id);const j=i+delta;if(i<0||j<0||j>=app.trainingState.planBlocks.length)return;[app.trainingState.planBlocks[i],app.trainingState.planBlocks[j]]=[app.trainingState.planBlocks[j],app.trainingState.planBlocks[i]];app.recalculateTrainingPlanTimes();app.renderTrainingPlan();app.persistTrainingLocalDraft({checkpointReason:'Réorganisation du plan'});};

app.duplicateTrainingPlanBlock = function duplicateTrainingPlanBlock(id){if(!app.trainingLeaseCanMutate())return;app.captureTrainingPlan();const i=app.trainingState.planBlocks.findIndex(x=>x.id===id);if(i<0)return;const src=app.trainingState.planBlocks[i];app.trainingState.planBlocks.splice(i+1,0,app.duplicateTrainingPlanBlockData(src));app.recalculateTrainingPlanTimes();app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();app.persistTrainingLocalDraft({checkpointReason:'Duplication d’un bloc'});};

app.removeTrainingPlanBlock = function removeTrainingPlanBlock(id){if(!app.trainingLeaseCanMutate())return;app.captureTrainingPlan();const index=app.trainingState.planBlocks.findIndex(x=>x.id===id);if(index<0)return;app.checkpointTrainingLocalDraft('Avant suppression d’un bloc');const [block]=app.trainingState.planBlocks.splice(index,1);app.recalculateTrainingPlanTimes();app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();app.showTrainingUndo(`Bloc « ${block.title||'sans titre'} » supprimé.`,{type:'block',block,index});app.persistTrainingLocalDraft();};

app.sendTrainingPlanBlockToDraft = function sendTrainingPlanBlockToDraft(id){if(!app.trainingLeaseCanMutate())return;app.captureTrainingPlan();const b=app.trainingState.planBlocks.find(x=>x.id===id);if(!b)return;b.draft=true;b.start='';app.recalculateTrainingPlanTimes();app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();app.trainingLocalState.undo=null;app.$('#trainingUndoMessage').textContent='Bloc déplacé vers « Brouillon / à placer ».';app.$('#trainingUndoNotice').classList.remove('hidden');app.$('#undoTrainingAction').classList.add('hidden');app.persistTrainingLocalDraft({checkpointReason:'Déplacement vers le brouillon'});};

app.restoreTrainingPlanBlockFromDraft = function restoreTrainingPlanBlockFromDraft(id,track){if(!app.trainingLeaseCanMutate())return;app.captureTrainingPlan();const b=app.trainingState.planBlocks.find(x=>x.id===id);if(!b)return;b.draft=false;if(track)b.track=track;app.recalculateTrainingPlanTimes();app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();app.persistTrainingLocalDraft({checkpointReason:'Restauration d’un brouillon'});};

app.reorderTrainingPlanBlock = function reorderTrainingPlanBlock(dragId,targetId,newTrack){
  if(!app.trainingLeaseCanMutate())return;
  app.captureTrainingPlan();
  const from=app.trainingState.planBlocks.findIndex(b=>b.id===dragId);if(from<0)return;
  const [item]=app.trainingState.planBlocks.splice(from,1);
  item.draft=false;
  if(newTrack)item.track=newTrack;
  let to=targetId?app.trainingState.planBlocks.findIndex(b=>b.id===targetId):app.trainingState.planBlocks.length;
  if(to<0)to=app.trainingState.planBlocks.length;
  app.trainingState.planBlocks.splice(to,0,item);
  app.recalculateTrainingPlanTimes();app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();app.persistTrainingLocalDraft({checkpointReason:'Réorganisation du plan'});
};

app.trainingPlanOrganizerSelectedBlock = function trainingPlanOrganizerSelectedBlock(){return app.trainingState.planBlocks.find(b=>b.id===app.trainingState.planOrganizerSelectedId)||null};

app.renderTrainingPlanOrganizer = function renderTrainingPlanOrganizer(){
  const panel=app.$('#trainingPlanOrganizer'),button=app.$('#organizeTrainingPlan'),plan=document.querySelector('.trainingPlan');
  if(!panel||!button)return;
  panel.classList.toggle('hidden',!app.trainingState.planOrganizerMode);
  button.textContent=app.trainingState.planOrganizerMode?'Terminer':'Organiser';
  button.classList.toggle('active',app.trainingState.planOrganizerMode);
  button.setAttribute('aria-pressed',String(app.trainingState.planOrganizerMode));
  plan?.classList.toggle('organizerMode',app.trainingState.planOrganizerMode);
  const selected=app.trainingPlanOrganizerSelectedBlock(),label=app.$('#trainingPlanOrganizerSelection'),hint=app.$('#trainingPlanOrganizerHint');

  if(!app.trainingState.planOrganizerMode){
    if(label)label.textContent='Mode organisation';
    if(hint)hint.textContent='Touchez un exercice à déplacer, puis touchez sa nouvelle position.';
    return;
  }

  if(selected){
    const title=selected.title||app.planExerciseById(selected.exerciseId)?.name||'Bloc sans titre';
    if(label)label.textContent=`${title} sélectionné`;
    if(hint)hint.textContent=selected.draft
      ? 'Touchez un exercice du planning pour replacer ce brouillon avant lui.'
      : 'Touchez directement l’exercice devant lequel le déplacer. Touchez à nouveau le même exercice pour annuler.';
  }else{
    if(label)label.textContent='Mode organisation';
    if(hint)hint.textContent='Touchez un exercice à déplacer.';
  }
};

app.setTrainingPlanOrganizerMode = function setTrainingPlanOrganizerMode(enabled){
  app.captureTrainingPlan();app.trainingState.planOrganizerMode=!!enabled;app.trainingState.planOrganizerSelectedId=null;
  if(app.trainingState.planOrganizerMode)app.trainingState.planBlocks.forEach(b=>b.expanded=false);
  app.renderTrainingPlan();
};

app.selectTrainingPlanOrganizerBlock = function selectTrainingPlanOrganizerBlock(id){
  if(!app.trainingState.planOrganizerMode)return;
  const block=app.trainingState.planBlocks.find(b=>b.id===id);if(!block)return;
  const selected=app.trainingPlanOrganizerSelectedBlock();
  if(!selected){app.trainingState.planOrganizerSelectedId=id;app.renderTrainingPlan();return}
  if(selected.id===id){app.trainingState.planOrganizerSelectedId=null;app.renderTrainingPlan();return}
  if(block.draft){app.trainingState.planOrganizerSelectedId=id;app.renderTrainingPlan();return}
  const selectedId=selected.id;app.trainingState.planOrganizerSelectedId=null;app.reorderTrainingPlanBlock(selectedId,id,null);
};

app.renderTrainingPlan = function renderTrainingPlan(){
  const box=app.$('#trainingPlanTimeline');if(!box)return;app.recalculateTrainingPlanTimes();box.innerHTML='';app.renderTrainingPlanOrganizer();
  const coarsePointer=window.matchMedia?.('(pointer: coarse)').matches||false;
  const scheduled=app.trainingState.planBlocks.filter(b=>!b.draft);
  const drafts=app.trainingState.planBlocks.filter(b=>b.draft);
  if(!scheduled.length)box.innerHTML='<div class="trainingPlanEmpty">Aucun bloc placé pour le moment. Ajoute un bloc ou remets un élément du brouillon dans le planning.</div>';
  const groups=[];
  scheduled.forEach(b=>{const index=app.trainingState.planBlocks.indexOf(b);
    let g=groups.find(x=>x.start===b.start);if(!g){g={start:b.start,items:[]};groups.push(g)}g.items.push({b,index});
  });
  groups.sort((a,b)=>app.planTimeMinutes(a.start)-app.planTimeMinutes(b.start));
  groups.forEach(g=>{
    const slot=document.createElement('div');slot.className='trainingTimelineSlot';
    const endTimes=g.items.map(({b})=>app.planEndTime(b.start,b.duration)).filter(Boolean);
    slot.innerHTML=`<div class="trainingTimelineTime">${app.escapeHtml(g.start||'Heure à définir')}${endTimes.length===1&&endTimes[0]?` <span class="small">→ ${app.escapeHtml(endTimes[0])}</span>`:''}</div><div class="trainingTimelineTracks"></div>`;
    const tracks=slot.querySelector('.trainingTimelineTracks');
    g.items.forEach(({b,index})=>{
      const ex=app.planExerciseById(b.exerciseId);
      const libraryMode=b.sourceType==='library';
      const dual=libraryMode&&ex&&app.isDualExercise(ex);
      const statMeta=ex?`${app.measurementLabel(ex.measurement_type)}${app.categoryLabel(ex)?' · '+app.categoryLabel(ex):''}`:'';
      const organizerSelected=app.trainingState.planOrganizerMode&&app.trainingState.planOrganizerSelectedId===b.id;
      const organizerTarget=app.trainingState.planOrganizerMode&&app.trainingState.planOrganizerSelectedId&&app.trainingState.planOrganizerSelectedId!==b.id;
      const card=document.createElement('div');card.className='trainingPlanBlock'+(b.expanded?' expanded':'')+(organizerSelected?' organizerSelected':'')+(organizerTarget?' organizerTarget':'');card.dataset.planId=b.id;card.dataset.track=b.track||'both';
      card.innerHTML=`<div class="trainingPlanBlockHead"><div class="trainingPlanBlockOverview" data-plan-overview role="button" tabindex="0" aria-expanded="${b.expanded?'true':'false'}"><button type="button" class="ghost trainingPlanDragHandle" draggable="true" data-plan-drag title="Maintenir et déplacer">⠿</button><div class="trainingPlanBlockMain"><div class="trainingPlanBlockTitle">${app.escapeHtml(b.title||ex?.name||'Nouveau bloc')}</div><div class="trainingPlanCompactMeta"><span class="trainingTrackTag">${app.escapeHtml(app.trainingTrackLabel(b.track))}</span><span class="trainingPlanMetaTag">${app.escapeHtml(String(b.duration||0))} min</span>${libraryMode?'<span class="trainingPlanMetaTag">Bibliothèque</span>':''}${b.collectStats?'<span class="trainingPlanMetaTag stats">Stats</span>':''}<span data-training-tactical-inline="${app.escapeAttr(b.id)}" data-training-tactical-mode="badge" data-training-tactical-title="${app.escapeAttr(b.title||ex?.name||'Bloc')}"></span></div></div></div><button type="button" class="ghost trainingPlanToggle" data-plan-toggle title="${b.expanded?'Replier':'Déplier'}" aria-label="${b.expanded?'Replier':'Déplier'}">${b.expanded?'▴':'▾'}</button></div>
      <div class="trainingPlanBlockBody">
       <div class="trainingPlanBlockActions"><button type="button" class="ghost" data-plan-up title="Monter">↑</button><button type="button" class="ghost" data-plan-down title="Descendre">↓</button><button type="button" class="ghost" data-plan-tactical>Schémas tactiques</button><button type="button" class="ghost" data-plan-copy>Dupliquer le bloc</button><button type="button" class="ghost" data-plan-draft>Mettre en brouillon</button><button type="button" class="ghost" data-plan-remove>Supprimer</button></div>
       <div data-training-tactical-inline="${app.escapeAttr(b.id)}" data-training-tactical-mode="section" data-training-tactical-visible="${b.expanded?'true':'false'}" data-training-tactical-title="${app.escapeAttr(b.title||ex?.name||'Bloc')}"></div>
      <div class="trainingPlanFields">
       <div class="field"><label>Heure calculée</label><input class="planStart" readonly value="${app.escapeAttr(b.start||'')}"></div>
       <div class="field"><label>Durée (min)</label><input class="planDuration" type="number" min="0" inputmode="numeric" value="${app.escapeAttr(b.duration??'')}"></div>
       <div class="field planTrackField"><label>Terrain</label><select class="planTrack"><option value="both"${b.track==='both'?' selected':''}>Deux terrains / commun</option><option value="court1"${b.track==='court1'?' selected':''}>Terrain 1 (fond)</option><option value="court2"${b.track==='court2'?' selected':''}>Terrain 2 (entrée)</option><option value="other"${b.track==='other'?' selected':''}>Autre / hors terrain</option></select></div>
       <div class="field planTitleField"><label>Nom du bloc</label><input class="planTitle" placeholder="ex. Frappe 1 bras" value="${app.escapeAttr(b.title||'')}"></div>
      </div>
      <div class="trainingPlanLibraryRow">
       <div class="field"><label>Type</label><select class="planSourceType"><option value="free"${!libraryMode?' selected':''}>Bloc libre</option><option value="library"${libraryMode?' selected':''}>Exercice de la bibliothèque</option></select></div>
       <div class="field libraryExerciseField${libraryMode?'':' hidden'}"><label>Exercice de la bibliothèque</label><select class="planExercise">${app.planExerciseOptions(b.exerciseId||'')}</select></div>
      </div>
      <div class="trainingPlanNotes">
       <div class="field trainingPlanNoteField"><label>Contenu / consignes / variantes</label><div class="trainingPlanNoteRead" data-plan-note-read="details" tabindex="0">${b.details?app.escapeHtml(b.details):'<span class="trainingPlanNoteEmpty">Ajouter une note…</span>'}</div><textarea class="planDetails trainingPlanNoteEditor" placeholder="Organisation, répétitions, contraintes, variantes…">${app.escapeHtml(b.details||'')}</textarea><div class="trainingPlanNoteActions"><button type="button" class="ghost" data-plan-note-edit="details">Modifier</button><button type="button" class="ghost hidden" data-plan-note-done="details">Terminer</button></div></div>
       <div class="field trainingPlanNoteField"><label>Encadrement / points d’attention</label><div class="trainingPlanNoteRead" data-plan-note-read="attention" tabindex="0">${b.attention?app.escapeHtml(b.attention):'<span class="trainingPlanNoteEmpty">Ajouter une note…</span>'}</div><textarea class="planAttention trainingPlanNoteEditor" placeholder="Ce que le staff observe, corrections, joueurs concernés…">${app.escapeHtml(b.attention||'')}</textarea><div class="trainingPlanNoteActions"><button type="button" class="ghost" data-plan-note-edit="attention">Modifier</button><button type="button" class="ghost hidden" data-plan-note-done="attention">Terminer</button></div></div>
      </div>
      <div class="trainingPlanStatBox${libraryMode&&ex?'':' hidden'}">
       <div><label class="check"><input type="checkbox" class="planCollectStats"${b.collectStats?' checked':''}> Collecter les statistiques de cet exercice</label><div class="trainingPlanStatMeta">${app.escapeHtml(statMeta||'Mesure définie dans la bibliothèque')}</div></div>
       <div class="trainingPlanStatActions">${dual?`<select class="planFocus"><option value="">Focus…</option><option value="attaque"${b.focus==='attaque'?' selected':''}>Attaque</option><option value="defense"${b.focus==='defense'?' selected':''}>Défense</option></select>`:''}${b.collectStats?'<button type="button" class="ghost" data-plan-results>↓ Saisir les résultats</button>':''}</div>
      </div>
      </div>`;
      const togglePlanBlock=()=>{app.captureTrainingPlan();b.expanded=!b.expanded;app.renderTrainingPlan()};
      card.querySelector('[data-plan-toggle]').onclick=e=>{e.stopPropagation();if(app.trainingState.planOrganizerMode){app.selectTrainingPlanOrganizerBlock(b.id);return}togglePlanBlock()};
      const overview=card.querySelector('[data-plan-overview]');
      overview.onclick=e=>{if(e.target.closest('button,input,select,textarea,a'))return;if(app.trainingState.planOrganizerMode){app.selectTrainingPlanOrganizerBlock(b.id);return}togglePlanBlock()};
      overview.onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&!e.target.closest('button,input,select,textarea,a')){e.preventDefault();if(app.trainingState.planOrganizerMode)app.selectTrainingPlanOrganizerBlock(b.id);else togglePlanBlock()}};
      card.querySelector('[data-plan-up]').disabled=index===0;card.querySelector('[data-plan-down]').disabled=index===app.trainingState.planBlocks.length-1;
      card.querySelector('[data-plan-up]').onclick=()=>app.moveTrainingPlanBlock(b.id,-1);card.querySelector('[data-plan-down]').onclick=()=>app.moveTrainingPlanBlock(b.id,1);card.querySelector('[data-plan-tactical]').onclick=()=>app.openTrainingTacticalDiagrams?.(b.id,b.title||ex?.name||'Bloc');card.querySelector('[data-plan-copy]').onclick=()=>app.duplicateTrainingPlanBlock(b.id);card.querySelector('[data-plan-draft]').onclick=()=>app.sendTrainingPlanBlockToDraft(b.id);card.querySelector('[data-plan-remove]').onclick=()=>{if(confirm('Supprimer définitivement ce bloc ?'))app.removeTrainingPlanBlock(b.id)};
       card.querySelector('.planSourceType').onchange=e=>{app.captureTrainingPlan();b.sourceType=e.target.value;b.exerciseId=b.sourceType==='library'?b.exerciseId:null;b.collectStats=b.sourceType==='library'?b.collectStats:false;app.renderTrainingPlan();app.renderTrainingExerciseCards();app.persistTrainingLocalDraft({checkpointReason:'Changement du type de bloc'})};
       const exSel=card.querySelector('.planExercise');if(exSel)exSel.onchange=e=>{app.captureTrainingPlan();const prev=b.exerciseId;b.exerciseId=e.target.value||null;const chosen=app.planExerciseById(b.exerciseId);if(chosen){if(!b.title||b.title===app.planExerciseById(prev)?.name)b.title=chosen.name;if(!b.details)b.details=app.planExerciseDetails(chosen,b.focus)}else{b.collectStats=false;b.focus=null}app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();app.persistTrainingLocalDraft({checkpointReason:'Changement d’exercice'})};
       const collect=card.querySelector('.planCollectStats');if(collect)collect.onchange=e=>{app.captureTrainingPlan();b.collectStats=!!e.target.checked;app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards();app.persistTrainingLocalDraft({checkpointReason:'Modification de la collecte statistique'})};
      const focus=card.querySelector('.planFocus');if(focus)focus.onchange=e=>{app.captureTrainingPlan();b.focus=e.target.value||null;app.syncPlanStatExercises();app.renderTrainingPlan();app.renderTrainingExerciseCards()};
       card.querySelector('[data-plan-results]')?.addEventListener('click',()=>{app.syncPlanStatExercises();app.renderTrainingExerciseCards();const ex=app.planGeneratedExercise(b);const key=ex?.localKey;if(key&&document.querySelector(`[data-exercise-card="${key}"]`)){ex.expanded=true;app.renderTrainingExerciseCards();document.querySelector(`[data-exercise-card="${key}"]`)?.scrollIntoView({behavior:'smooth',block:'center'})}});
      card.querySelectorAll('.planDuration,.planTrack,.planTitle').forEach(el=>{el.onchange=()=>{app.captureTrainingPlan();app.recalculateTrainingPlanTimes();app.renderTrainingPlan();app.renderTrainingExerciseCards()}});
      card.querySelectorAll('.planDetails,.planAttention').forEach(el=>{app.autoGrowPlanTextarea(el);el.addEventListener('input',()=>{const target=app.trainingState.planBlocks.find(x=>x.id===b.id);if(!target)return;const key=el.classList.contains('planDetails')?'details':'attention';target[key]=el.value;const read=card.querySelector(`[data-plan-note-read="${key}"]`);if(read)read.innerHTML=el.value?app.escapeHtml(el.value):'<span class="trainingPlanNoteEmpty">Ajouter une note…</span>';app.autoGrowPlanTextarea(el)});el.addEventListener('change',app.captureTrainingPlan)});
      const tabletNotes=window.matchMedia?.('(pointer: coarse)').matches||window.innerWidth<=1024;
      card.querySelectorAll('[data-plan-note-edit]').forEach(btn=>{const key=btn.dataset.planNoteEdit;const field=btn.closest('.trainingPlanNoteField');const editor=field?.querySelector(key==='details'?'.planDetails':'.planAttention');const read=field?.querySelector('[data-plan-note-read]');const done=field?.querySelector('[data-plan-note-done]');const startEdit=()=>{if(!field||!editor)return;field.classList.add('editing');read?.classList.add('hidden');btn.classList.add('hidden');done?.classList.remove('hidden');app.autoGrowPlanTextarea(editor);editor.focus()};btn.addEventListener('click',startEdit);read?.addEventListener('click',()=>{if(tabletNotes)startEdit()});read?.addEventListener('keydown',e=>{if(tabletNotes&&(e.key==='Enter'||e.key===' ')){e.preventDefault();startEdit()}});done?.addEventListener('click',()=>{app.captureTrainingPlan();field.classList.remove('editing');read?.classList.remove('hidden');btn.classList.remove('hidden');done.classList.add('hidden');editor.blur()})});
      const dragHandle=card.querySelector('[data-plan-drag]');
      if(dragHandle)dragHandle.draggable=!app.trainingState.planOrganizerMode&&!coarsePointer;
      dragHandle?.addEventListener('dragstart',e=>{if(app.trainingState.planOrganizerMode||coarsePointer){e.preventDefault();return}app.captureTrainingPlan();card.classList.add('dragging');e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',b.id)});
      dragHandle?.addEventListener('dragend',()=>{card.classList.remove('dragging');box.classList.remove('drag-over')});
       app.refreshTrainingTacticalInline?.(null,card);tracks.append(card);
    });
    box.append(slot);
  });
  const draftBox=app.$('#trainingPlanDraft');
  if(draftBox){
    draftBox.innerHTML='';
    if(!drafts.length)draftBox.innerHTML='<div class="trainingDraftEmpty">Aucun élément en brouillon. Tu peux y envoyer un bloc avec « Mettre en brouillon », via « Organiser », ou en le faisant glisser ici sur ordinateur.</div>';
    drafts.forEach(b=>{
      const ex=app.planExerciseById(b.exerciseId);
      const organizerSelected=app.trainingState.planOrganizerMode&&app.trainingState.planOrganizerSelectedId===b.id;
      const card=document.createElement('div');card.className='trainingDraftCard'+(organizerSelected?' organizerSelected':'');card.dataset.planId=b.id;card.draggable=!app.trainingState.planOrganizerMode&&!coarsePointer;
      const preview=(b.details||b.attention||'').trim();
      card.innerHTML=`<div class="trainingDraftCardTitle">${app.escapeHtml(b.title||ex?.name||'Bloc sans titre')}</div><div class="trainingDraftCardMeta">${app.escapeHtml(b.sourceType==='library'&&ex?'Bibliothèque · '+ex.name:'Bloc libre')} · ${app.escapeHtml(app.trainingTrackLabel(b.track))} · ${app.escapeHtml(String(b.duration||0))} min <span data-training-tactical-inline="${app.escapeAttr(b.id)}" data-training-tactical-mode="badge" data-training-tactical-title="${app.escapeAttr(b.title||ex?.name||'Bloc')}"></span></div>${preview?`<div class="trainingDraftCardText">${app.escapeHtml(preview)}</div>`:''}<div data-training-tactical-inline="${app.escapeAttr(b.id)}" data-training-tactical-mode="draft" data-training-tactical-title="${app.escapeAttr(b.title||ex?.name||'Bloc')}"></div><div class="trainingDraftCardActions"><button type="button" class="primary" data-draft-restore>Remettre dans le planning</button><button type="button" class="ghost" data-draft-tactical>Schémas tactiques</button><button type="button" class="ghost" data-draft-copy>Dupliquer</button><button type="button" class="ghost" data-draft-remove>Supprimer</button></div>`;
      card.querySelector('[data-draft-restore]').onclick=()=>app.restoreTrainingPlanBlockFromDraft(b.id,b.track);
      card.querySelector('[data-draft-tactical]').onclick=()=>app.openTrainingTacticalDiagrams?.(b.id,b.title||ex?.name||'Bloc');
       card.querySelector('[data-draft-copy]').onclick=()=>{app.captureTrainingPlan();const i=app.trainingState.planBlocks.findIndex(x=>x.id===b.id);if(i<0)return;app.trainingState.planBlocks.splice(i+1,0,app.duplicateTrainingPlanBlockData(b,{draft:true}));app.renderTrainingPlan();app.persistTrainingLocalDraft({checkpointReason:'Duplication d’un brouillon'})};
      card.querySelector('[data-draft-remove]').onclick=()=>{if(confirm('Supprimer définitivement ce brouillon ?'))app.removeTrainingPlanBlock(b.id)};
      card.addEventListener('click',e=>{if(app.trainingState.planOrganizerMode&&!e.target.closest('button,input,select,textarea,a'))app.selectTrainingPlanOrganizerBlock(b.id)});
      card.addEventListener('dragstart',e=>{if(app.trainingState.planOrganizerMode||coarsePointer){e.preventDefault();return}card.classList.add('dragging');e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',b.id)});
      card.addEventListener('dragend',()=>card.classList.remove('dragging'));
      app.refreshTrainingTacticalInline?.(null,card);draftBox.append(card);
    });
    draftBox.ondragover=e=>{e.preventDefault();draftBox.classList.add('drag-over');if(e.dataTransfer)e.dataTransfer.dropEffect='move'};
    draftBox.ondragleave=e=>{if(!draftBox.contains(e.relatedTarget))draftBox.classList.remove('drag-over')};
    draftBox.ondrop=e=>{e.preventDefault();draftBox.classList.remove('drag-over');const id=e.dataTransfer?.getData('text/plain');if(id)app.sendTrainingPlanBlockToDraft(id)};
  }
  box.ondragover=e=>{e.preventDefault();box.classList.add('drag-over');if(e.dataTransfer)e.dataTransfer.dropEffect='move'};
  box.ondragleave=e=>{if(!box.contains(e.relatedTarget))box.classList.remove('drag-over')};
  box.ondrop=e=>{
    e.preventDefault();box.classList.remove('drag-over');
    const dragId=e.dataTransfer?.getData('text/plain');if(!dragId)return;
    const rect=box.getBoundingClientRect(),ratio=(e.clientX-rect.left)/Math.max(1,rect.width);
    const newTrack=ratio<0.38?'court1':ratio>0.62?'court2':'both';
    const cards=[...box.querySelectorAll('.trainingPlanBlock:not(.dragging)')];
    let targetId=null,best=Infinity;
    cards.forEach(c=>{const r=c.getBoundingClientRect(),d=Math.abs(e.clientY-(r.top+r.height/2));if(d<best){best=d;targetId=c.dataset.planId}});
    app.reorderTrainingPlanBlock(dragId,targetId,newTrack);
  };
};

// Libellé du bouton unique de sortie : « Terminer l'édition » pour le détenteur
// du bail, « ← Retour » pour un observateur en lecture seule (aucun envoi).
app.syncTrainingFinishButton = function syncTrainingFinishButton(){
  const button=app.$('#cancelTraining');if(!button)return;
  const readOnly=!!app.trainingState.currentSessionId&&app.trainingLeaseState.status==='readonly';
  // Le libellé n'est réécrit que s'il change : applyTrainingLeaseControls est
  // rappelée par un MutationObserver, une écriture systématique du texte
  // relancerait l'observateur en boucle.
  const label=readOnly?'← Retour':'Terminer l’édition';
  if(button.textContent!==label)button.textContent=label;
  button.classList.toggle('primary',!readOnly);
  button.classList.toggle('ghost',readOnly);
  button.classList.toggle('backNav',readOnly);
};

app.startNewTraining = async function startNewTraining({skipRecovery=false,draftId=null,withoutAttendance=false}={}){
  const loadToken=++app.trainingState.editorLoadToken;
  await app.releaseTrainingSessionLease();
  if(loadToken!==app.trainingState.editorLoadToken)return;
  if(!app.trainingState.exercises.length)await app.fetchTrainingExercises();
  if(loadToken!==app.trainingState.editorLoadToken)return;
  app.trainingState.sessionExercises=[];
  app.trainingState.planBlocks=[];
  app.trainingState.currentSessionId=null;
  app.trainingState.planWithoutAttendance=withoutAttendance;
  app.trainingState.persistedOccurrenceIds=new Set();
  app.resetTrainingTacticalSessionCache?.();
  app.resetTrainingSessionContext();
  app.trainingState.resultDraft={};
  app.trainingState.resultMeta={};
  app.trainingState.planOrganizerMode=false;app.trainingState.planOrganizerSelectedId=null;
  app.syncTrainingFinishButton();
  if(!app.groupState.groups.length)await app.fetchMyGroups();
  if(!app.groupState.groups.length){
    alert('Crée ou rejoins d’abord un groupe dans le volet Groupes.');
    return;
  }
  app.$('#trainingDate').value=app.isoToFrInput(app.today());
  app.$('#trainingTheme').value='';
  app.$('#trainingDuration').value='';
  app.$('#trainingNotes').value='';
  app.autoGrowPlanTextarea(app.$('#trainingNotes'));
  app.trainingState.planBlocks=[];
  if(app.$('#trainingPlanStart'))app.$('#trainingPlanStart').value='13:30';
  app.syncPlanStatExercises();
  app.clearTrainingStatus();
  app.$('#trainingGroup').value=app.groupState.groups[0]?.id||'';
  app.trainingPreviousGroupId=app.$('#trainingGroup').value;
  await app.fetchTrainingPlayers(app.$('#trainingGroup').value||null);
  if(loadToken!==app.trainingState.editorLoadToken)return;
  if(app.$('#trainingAttendancePreset'))app.$('#trainingAttendancePreset').value='';
  if(app.$('#trainingAttendancePresetStatus'))app.$('#trainingAttendancePresetStatus').textContent='';
  app.renderTrainingExerciseCards({capture:false});
  app.renderTrainingPlan();
  app.hideMainModules();app.setMatchHeaderMode(false);app.$('#trainingSession').classList.remove('hidden');window.scrollTo({top:0,behavior:'instant'});
  app.setTrainingLeaseStatus('idle');
  app.markTrainingSessionBaseline();
  app.beginTrainingLocalDraft({draftId});
  app.resetTrainingAttendancePoll?.();
};

app.focusLabel = function focusLabel(f){return f==='attaque'?'Attaque':f==='defense'?'Défense':''};

app.focusInstruction = function focusInstruction(ex){
  if(ex.focus==='attaque') return ex.attack_instruction||'';
  if(ex.focus==='defense') return ex.defense_instruction||'';
  return '';
};

app.updateExistingExerciseFocusUI = function updateExistingExerciseFocusUI(){
  const ex=app.trainingState.exercises.find(x=>x.id===app.$('#trainingExerciseSelect').value);
  const dual=app.isDualExercise(ex);
  app.$('#trainingExerciseFocusWrap').classList.toggle('hidden',!dual);
  if(!dual) app.$('#trainingExerciseFocus').value='';
};

app.updateCreateDualUI = function updateCreateDualUI(){
  const dual=!!app.categoryById(app.$('#exerciseCreateCategory').value)?.is_dual_focus;
  app.$('#exerciseCreateDualFields').classList.toggle('hidden',!dual);
  const needSessionFocus=dual && app.trainingState.exerciseCreateTarget==='session';
  app.$('#exerciseCreateSessionFocusWrap').classList.toggle('hidden',!needSessionFocus);
  if(!needSessionFocus) app.$('#exerciseCreateSessionFocus').value='';
};

app.updateEditDualUI = function updateEditDualUI(){
  const dual=!!app.categoryById(app.$('#exerciseEditCategory').value)?.is_dual_focus;
  app.$('#exerciseEditDualFields').classList.toggle('hidden',!dual);
};

app.measurementLabel = function measurementLabel(t){
  return ({success_attempts:'Réussites / tentatives',count:'Nombre',time_seconds:'Temps (s)',distance:'Distance',score:'Score',rating_5:'Note / 5',rating_10:'Note / 10'})[t]||t;
};

app.collapseAllTrainingExercises = function collapseAllTrainingExercises(exceptKey=null){
  app.trainingState.sessionExercises.forEach(ex=>{
    const keep=exceptKey && ex.localKey===exceptKey;
    ex.expanded=!!keep;
    const card=document.querySelector(`[data-exercise-card="${ex.localKey}"]`);
    if(!card)return;
    card.querySelector('.trainingResults')?.classList.toggle('hidden',!keep);
    card.querySelector('[data-close]')?.classList.toggle('hidden',!keep);
  });
};

app.addSessionExercise = function addSessionExercise(ex,focus=null){
  if(!app.trainingLeaseCanMutate())return;
  app.trainingState.sessionExercises.push({...ex,focus:app.isDualExercise(ex)?focus:null,localKey:app.newUuid(),occurrenceId:app.newUuid(),expanded:false,fromPlanBlockId:null});
  app.renderTrainingExerciseCards();
  app.persistTrainingLocalDraft({checkpointReason:'Ajout d’un exercice'});
};

app.removeSessionExercise = function removeSessionExercise(key){if(!app.trainingLeaseCanMutate())return;app.captureTrainingResultDraft();const index=app.trainingState.sessionExercises.findIndex(x=>x.localKey===key);if(index<0)return;app.checkpointTrainingLocalDraft('Avant retrait d’un exercice');const [exercise]=app.trainingState.sessionExercises.splice(index,1);app.renderTrainingExerciseCards();app.showTrainingUndo(`Exercice « ${exercise.name||'sans titre'} » retiré.`,{type:'exercise',exercise,index});app.persistTrainingLocalDraft()};

app.trainingDraftKey = function trainingDraftKey(exKey,playerId){return `${exKey}__${playerId}`};

app.captureTrainingResultDraft = function captureTrainingResultDraft(){
  app.$$('.resultRow').forEach(row=>{
    const exKey=row.dataset.exercise,playerId=row.dataset.player;
    if(!exKey||!playerId)return;
    const key=app.trainingDraftKey(exKey,playerId);
    const faults=row.querySelector('.tr-direct-faults');
    const previous=app.trainingState.resultDraft[key];
    app.trainingState.resultDraft[key]={
      successes:row.querySelector('.tr-success')?.value ?? '',
      attempts:row.querySelector('.tr-attempts')?.value ?? '',
      ...(faults&&(faults.value!==''||Object.hasOwn(previous||{},'directFaults'))?{directFaults:faults.value}:{}),
      value:row.querySelector('.tr-value')?.value ?? '',
      note:row.querySelector('.tr-note')?.value ?? ''
    };
  });
};

app.getTrainingDraft = function getTrainingDraft(exKey,playerId){
  return app.trainingState.resultDraft[app.trainingDraftKey(exKey,playerId)]||{successes:'',attempts:'',value:'',note:''};
};

app.trainingResultCountIssue = function trainingResultCountIssue(document){
  if(app.$$('.trainingCountGrid input').some(input=>input.validity.badInput)){
    return 'Termine la saisie des compteurs avant d’enregistrer.';
  }
  const validate=window.KinballCoach.utils.trainingCountsError;
  for(const ex of document.sessionExercises){
    if(ex.measurement_type!=='success_attempts')continue;
    if(!validate)return 'Actualise la page pour valider les compteurs.';
    for(const {playerId,present} of document.attendance){
      const result=document.resultDraft[app.trainingDraftKey(ex.localKey,playerId)];
      if(!present||!result)continue;
      const issue=validate(result.successes,result.attempts,result.directFaults);
      if(issue)return `${ex.name} · ${issue}`;
    }
  }
  return '';
};

app.resultInputsHtml = function resultInputsHtml(ex,p){
  const key=app.escapeAttr(`${ex.localKey}__${p.id}`);
  const d=app.getTrainingDraft(ex.localKey,p.id);
  if(ex.measurement_type==='success_attempts') return `<div class="miniGrid trainingCountGrid">
    <label class="field">Réussites<input class="tr-success" data-key="${key}" type="number" min="0" step="1" inputmode="numeric" value="${app.escapeAttr(d.successes)}"></label>
    <label class="field">Tentatives<input class="tr-attempts" data-key="${key}" type="number" min="0" step="1" inputmode="numeric" value="${app.escapeAttr(d.attempts)}"></label>
    <label class="field">Fautes directes<input class="tr-direct-faults" data-key="${key}" type="number" min="0" step="1" inputmode="numeric" value="${app.escapeAttr(d.directFaults??'')}"></label>
  </div>`;
  let max=''; if(ex.measurement_type==='rating_5')max=' max="5"';if(ex.measurement_type==='rating_10')max=' max="10"';
  return `<label>${app.escapeHtml(app.measurementLabel(ex.measurement_type))}</label><input class="tr-value" data-key="${key}" type="number" step="any" inputmode="decimal"${max} value="${app.escapeAttr(d.value)}">`;
};

app.trainingPlayerCollectionFor = function trainingPlayerCollectionFor(occurrenceId){
  return (app.trainingState.playerCollectionRows||[]).filter(row=>row.occurrence_id===occurrenceId);
};

app.trainingResultValueText = function trainingResultValueText(type,row,prefix){
  if(type==='success_attempts'){
    const successes=row?.[`${prefix}_successes`],attempts=row?.[`${prefix}_attempts`];
    const faults=row?.[`${prefix}_direct_faults`];
    if(successes==null&&attempts==null&&faults==null)return 'À compléter';
    return `${successes??'—'}/${attempts??'—'} · Fautes directes ${faults??'—'}`;
  }
  const value=row?.[`${prefix}_numeric_value`];
  return value==null?'À compléter':String(value);
};

app.trainingPlayerValuesHtml = function trainingPlayerValuesHtml(type,row){
  return [['Joueur','player'],['Coach','coach']].map(([label,prefix])=>{
    const note=row[`${prefix}_note`];
    return `<span>${label} <strong>${app.escapeHtml(app.trainingResultValueText(type,row,prefix))}</strong>${note?`<small>${app.escapeHtml(note)}</small>`:''}</span>`;
  }).join('');
};

app.trainingPlayerCollectionHtml = function trainingPlayerCollectionHtml(ex){
  const rows=app.trainingPlayerCollectionFor(ex.occurrenceId);
  if(!rows.length)return `<div class="trainingPlayerCollection"><button type="button" class="ghost" data-player-collection-open>Ouvrir la saisie joueurs</button></div>`;
  const submitted=rows.filter(row=>row.declaration_id).length;
  const missing=rows.filter(row=>row.account_linked&&!row.declaration_id).map(row=>row.player_name);
  const unlinked=rows.filter(row=>!row.account_linked).map(row=>row.player_name);
  const pending=rows.filter(row=>row.resolution_state==='pending');
  const state=rows[0].collection_state;
  const discrepancies=pending.map(row=>`<div class="trainingPlayerDiscrepancy" data-declaration-id="${app.escapeAttr(row.declaration_id)}">
    <div class="name">${app.escapeHtml(row.player_name)}</div>
    <div class="trainingPlayerValues">${app.trainingPlayerValuesHtml(ex.measurement_type,row)}</div>
    <div class="trainingPlayerCollectionActions"><button type="button" class="ghost" data-player-arbitrate="coach">Conserver la valeur coach</button><button type="button" class="primary" data-player-arbitrate="player">Utiliser la valeur joueur</button></div>
  </div>`).join('');
  return `<div class="trainingPlayerCollection ${state==='locked'?'locked':''}">
    <div class="trainingPlayerCollectionHead"><strong>${submitted} joueur${submitted>1?'s':''} sur ${rows.length} ${submitted>1?'ont':'a'} saisi ${submitted>1?'leurs':'ses'} résultats</strong><span class="small">${state==='open'?'Saisie ouverte':'Saisie verrouillée'}</span></div>
    ${missing.length?`<div class="small">Manquants : ${app.escapeHtml(missing.join(', '))}</div>`:'<div class="small">Toutes les déclarations ont été reçues.</div>'}
    ${unlinked.length?`<div class="small">Sans compte joueur lié : ${app.escapeHtml(unlinked.join(', '))}</div>`:''}
    ${state==='open'?'<button type="button" class="primary" data-player-collection-retrieve>Récupérer et verrouiller</button>':''}
    ${pending.length?`<div class="trainingPlayerDiscrepancies"><strong>${pending.length} écart${pending.length>1?'s':''} à traiter</strong>${discrepancies}</div>`:''}
  </div>`;
};

app.loadTrainingPlayerCollections = async function loadTrainingPlayerCollections({merge=null}={}){
  const sessionId=app.trainingState.currentSessionId;
  if(!sessionId){app.trainingState.playerCollectionRows=[];return []}
  const loadToken=app.trainingState.editorLoadToken;
  const {data,error}=await app.db.rpc('get_training_player_collection_details',{p_session_id:sessionId});
  if(error)throw error;
  if(app.trainingState.currentSessionId!==sessionId||app.trainingState.editorLoadToken!==loadToken)return [];
  app.trainingState.playerCollectionRows=data||[];
  if(!merge)return app.trainingState.playerCollectionRows;
  app.captureTrainingResultDraft();
  const byOccurrence=new Map(app.trainingState.sessionExercises.map(ex=>[ex.occurrenceId,ex]));
  const baseline=app.trainingSessionBaseline?JSON.parse(app.trainingSessionBaseline):null;
  app.trainingState.playerCollectionRows.forEach(row=>{
    if(row.occurrence_id!==merge.occurrenceId||!row.result_id||!row.declaration_id||
      (merge.declarationId&&row.declaration_id!==merge.declarationId))return;
    const ex=byOccurrence.get(row.occurrence_id);if(!ex)return;
    const key=app.trainingDraftKey(ex.localKey,row.player_id);
    const value={successes:String(row.coach_successes??''),attempts:String(row.coach_attempts??''),
      ...(ex.measurement_type==='success_attempts'?{directFaults:String(row.coach_direct_faults??'')}:{}),
      value:String(row.coach_numeric_value??''),note:row.coach_note||''};
    const entry=baseline?.results.find(item=>item.occurrenceId===row.occurrence_id&&item.playerId===row.player_id);
    if(entry)Object.assign(entry,value);
    // Preserve input typed while the RPC was in flight. Keep its old version
    // too, so a later save cannot silently overwrite a different official value.
    if(JSON.stringify(app.trainingState.resultDraft[key])!==merge.before[key])return;
    app.trainingState.resultMeta[key]={id:row.result_id,version:row.result_version};
    app.trainingState.resultDraft[key]=value;
  });
  if(baseline)app.trainingSessionBaseline=JSON.stringify(baseline);
  return app.trainingState.playerCollectionRows;
};

app.trainingCollectionMergeSnapshot = function trainingCollectionMergeSnapshot(ex,declarationId=null){
  app.captureTrainingResultDraft();
  return {occurrenceId:ex.occurrenceId,declarationId,before:Object.fromEntries(
    Object.entries(app.trainingState.resultDraft).map(([key,value])=>[key,JSON.stringify(value)]))};
};

app.openTrainingPlayerCollection = async function openTrainingPlayerCollection(ex){
  if(app.trainingState.playerCollectionBusy)return;
  app.trainingState.playerCollectionBusy=true;
  try{
    await app.saveTrainingSession();
    if(app.trainingState.planWithoutAttendance&&!app.trainingState.attendanceStartedAt){
      throw new Error('Démarre la séance depuis le panneau Sondage de présence avant d’ouvrir la saisie.');
    }
    const sessionId=app.trainingState.currentSessionId;
    if(!sessionId||app.trainingLocalState.conflict||!app.trainingState.persistedOccurrenceIds?.has(ex.occurrenceId)||app.trainingSessionIsDirty())throw new Error('La séance doit être synchronisée avant d’ouvrir la saisie.');
    const {error}=await app.db.rpc('open_training_player_collection',{p_session_id:sessionId,p_occurrence_id:ex.occurrenceId});
    if(error)throw error;
    await app.loadTrainingPlayerCollections();
    void app.refreshTrainingGroupTransferStatus();
    app.renderTrainingExerciseCards();
  }finally{app.trainingState.playerCollectionBusy=false}
};

app.retrieveTrainingPlayerCollection = async function retrieveTrainingPlayerCollection(ex){
  if(app.trainingState.playerCollectionBusy||!app.trainingLeaseCanMutate())return;
  const rows=app.trainingPlayerCollectionFor(ex.occurrenceId);
  const missing=rows.filter(row=>row.account_linked&&!row.declaration_id).length;
  const warning=missing?`${missing} joueur${missing>1?'s n’ont':' n’a'} pas encore saisi de résultat. `:'';
  if(!confirm(`${warning}Récupérer les déclarations reçues et fermer la saisie ?`))return;
  app.trainingState.playerCollectionBusy=true;
  try{
    const sessionId=app.trainingState.currentSessionId;
    const loadToken=app.trainingState.editorLoadToken;
    app.captureTrainingResultDraft();
    const saved=await app.saveTrainingSession();
    if(!saved||app.trainingLocalState.conflict||!app.trainingLeaseCanMutate()||
      app.trainingState.currentSessionId!==sessionId||app.trainingState.editorLoadToken!==loadToken)return;
    if(app.trainingSessionIsDirty()){
      app.trainingStatus('Des modifications restent à enregistrer. La saisie joueurs reste ouverte.',true);
      return;
    }
    const merge=app.trainingCollectionMergeSnapshot(ex);
    const lease=app.trainingLeaseState;
    const {error}=await app.db.rpc('retrieve_training_player_results',{
      p_session_id:sessionId,p_occurrence_id:ex.occurrenceId,p_operation_id:app.newUuid(),
      p_editor_instance_id:lease.instanceId,p_lease_token:lease.token
    });
    if(error)throw error;
    const parent=await app.fetchTrainingSessionParent(sessionId);
    if(app.trainingState.currentSessionId!==sessionId||app.trainingState.editorLoadToken!==loadToken)return;
    if(parent){app.trainingLocalState.baseVersion=parent.version;app.trainingLocalState.baseUpdatedAt=parent.updatedAt??parent.updated_at??null}
    await app.loadTrainingPlayerCollections({merge});
    if(app.trainingState.currentSessionId!==sessionId||app.trainingState.editorLoadToken!==loadToken)return;
    app.renderTrainingExerciseCards({capture:false});
    if(app.trainingSessionIsDirty())app.persistTrainingLocalDraft();
  }finally{
    app.trainingState.playerCollectionBusy=false;
    if(app.trainingSessionIsDirty())app.scheduleTrainingCloudSave();
  }
};

app.arbitrateTrainingPlayerResult = async function arbitrateTrainingPlayerResult(ex,row,choice){
  if(app.trainingState.playerCollectionBusy||!app.trainingLeaseCanMutate())return;
  app.trainingState.playerCollectionBusy=true;
  try{
    const sessionId=app.trainingState.currentSessionId;
    const loadToken=app.trainingState.editorLoadToken;
    const merge=app.trainingCollectionMergeSnapshot(ex,row.declaration_id);
    const lease=app.trainingLeaseState;
    const rpc=ex.measurement_type==='success_attempts'
      ?'arbitrate_training_player_result_with_direct_faults':'arbitrate_training_player_result';
    const {data,error}=await app.db.rpc(rpc,{
      p_declaration_id:row.declaration_id,p_choice:choice,p_expected_result_id:row.result_id,
      p_expected_result_version:row.result_version,p_editor_instance_id:lease.instanceId,p_lease_token:lease.token
    });
    if(error)throw error;
    if(app.trainingState.currentSessionId!==sessionId||app.trainingState.editorLoadToken!==loadToken)return;
    if(data?.status==='conflict'){
      await app.loadTrainingPlayerCollections();
      app.renderTrainingExerciseCards();
      alert('Le résultat coach a été modifié depuis l’affichage. La valeur à jour est maintenant affichée.');
      return;
    }
    const parent=await app.fetchTrainingSessionParent(sessionId);
    if(app.trainingState.currentSessionId!==sessionId||app.trainingState.editorLoadToken!==loadToken)return;
    if(parent){app.trainingLocalState.baseVersion=parent.version;app.trainingLocalState.baseUpdatedAt=parent.updatedAt??parent.updated_at??null}
    await app.loadTrainingPlayerCollections({merge});
    if(app.trainingState.currentSessionId!==sessionId||app.trainingState.editorLoadToken!==loadToken)return;
    app.renderTrainingExerciseCards({capture:false});
    if(app.trainingSessionIsDirty())app.persistTrainingLocalDraft();
  }finally{
    app.trainingState.playerCollectionBusy=false;
    if(app.trainingSessionIsDirty())app.scheduleTrainingCloudSave();
  }
};

app.renderTrainingExerciseCards = function renderTrainingExerciseCards({capture=true}={}){
  if(capture)app.captureTrainingResultDraft();
  const box=app.$('#trainingExerciseCards');if(!box)return;box.innerHTML='';
  const present=app.trainingPresentPlayers();
  if(!app.trainingState.sessionExercises.length){box.innerHTML='<div class="small">Ajoute au moins un exercice à la séance.</div>';return}
  app.trainingState.sessionExercises.forEach((ex,idx)=>{
    if(typeof ex.expanded!=='boolean') ex.expanded=false;
    const card=document.createElement('div');
    card.className='trainingCard';
    card.dataset.exerciseCard=ex.localKey;
    card.innerHTML=`
      <div class="row trainingExerciseHeader" style="justify-content:space-between;align-items:flex-start;gap:8px;cursor:pointer">
        <div style="min-width:0;flex:1">
          <h3>${idx+1}. ${app.escapeHtml(ex.name)}</h3>
          <div class="small">${app.escapeHtml(app.categoryLabel(ex))} · ${app.escapeHtml(app.measurementLabel(ex.measurement_type))}${ex.objective?' · '+app.escapeHtml(ex.objective):''}</div>
          ${app.isDualExercise(ex)?`<div class="small" style="margin-top:5px"><strong>Focus : ${app.escapeHtml(app.focusLabel(ex.focus)||'à choisir')}</strong>${app.focusInstruction(ex)?' · '+app.escapeHtml(app.focusInstruction(ex)):''}</div>`:''}
          <div class="small" style="margin-top:5px">${present.length} joueur${present.length>1?'s':''} présent${present.length>1?'s':''} <span data-training-tactical-inline="${app.escapeAttr(ex.occurrenceId)}" data-training-tactical-mode="badge" data-training-tactical-title="${app.escapeAttr(ex.name||'Exercice')}"></span></div>
        </div>
        <div class="row" style="gap:6px;flex:0 0 auto">
          <button class="ghost" data-tactical="${ex.localKey}">Schémas</button>
          <button class="ghost${ex.expanded?'':' hidden'}" data-close="${ex.localKey}" aria-label="Fermer l’exercice">×</button>
          <button class="ghost" data-remove="${ex.localKey}">Retirer</button>
        </div>
      </div>
      <div class="trainingResults${ex.expanded?'':' hidden'}">
        <div data-training-tactical-inline="${app.escapeAttr(ex.occurrenceId)}" data-training-tactical-mode="section" data-training-tactical-visible="${ex.expanded?'true':'false'}" data-training-tactical-title="${app.escapeAttr(ex.name||'Exercice')}"></div>
        ${app.trainingPlayerCollectionHtml(ex)}
        ${app.isDualExercise(ex)?`<div class="field" style="margin-bottom:10px">
          <label>Focus de l’exercice dans cette séance</label>
          <select class="sessionExerciseFocus">
            <option value="">— Choisir —</option>
            <option value="attaque"${ex.focus==='attaque'?' selected':''}>Attaque</option>
            <option value="defense"${ex.focus==='defense'?' selected':''}>Défense</option>
          </select>
        </div>`:''}
      </div>`;
    const rb=card.querySelector('.trainingResults');
    const closeBtn=card.querySelector('[data-close]');
    const removeBtn=card.querySelector('[data-remove]');
    const header=card.querySelector('.trainingExerciseHeader');
    const focusSelect=card.querySelector('.sessionExerciseFocus');
    if(focusSelect){
      focusSelect.onclick=ev=>ev.stopPropagation();
      focusSelect.onchange=ev=>{
        ev.stopPropagation();
        ex.focus=focusSelect.value||null;
        const summary=card.querySelector('.trainingExerciseHeader .small:nth-of-type(2)');
        app.renderTrainingExerciseCards();
      };
    }

    header.onclick=(ev)=>{
      if(ev.target.closest('button')||ev.target.closest('input')||ev.target.closest('textarea')||ev.target.closest('select')) return;
      app.collapseAllTrainingExercises(ex.localKey);
    };

    closeBtn.onclick=(ev)=>{
      ev.stopPropagation();
      app.collapseAllTrainingExercises();
    };

    removeBtn.onclick=(ev)=>{
      ev.stopPropagation();
      app.removeSessionExercise(ex.localKey);
    };

    card.querySelector('[data-tactical]').onclick=(ev)=>{
      ev.stopPropagation();
      app.openTrainingTacticalDiagrams?.(ex.occurrenceId,ex.name||'Exercice');
    };
    card.querySelector('[data-player-collection-open]')?.addEventListener('click',ev=>{ev.stopPropagation();app.openTrainingPlayerCollection(ex).catch(error=>app.handleError('open player result entry',error))});
    card.querySelector('[data-player-collection-retrieve]')?.addEventListener('click',ev=>{ev.stopPropagation();app.retrieveTrainingPlayerCollection(ex).catch(error=>app.handleError('retrieve player results',error))});
    card.querySelectorAll('[data-player-arbitrate]').forEach(button=>button.addEventListener('click',ev=>{
      ev.stopPropagation();
      const declarationId=button.closest('[data-declaration-id]')?.dataset.declarationId;
      const row=app.trainingPlayerCollectionFor(ex.occurrenceId).find(item=>item.declaration_id===declarationId);
      if(row)app.arbitrateTrainingPlayerResult(ex,row,button.dataset.playerArbitrate).catch(error=>app.handleError('arbitrate player result',error));
    }));

    if(!present.length) rb.insertAdjacentHTML('beforeend','<div class="small">Sélectionne au moins un joueur présent.</div>');
    present.forEach(p=>{
      const row=document.createElement('div');row.className='resultRow';row.dataset.exercise=ex.localKey;row.dataset.player=p.id;
      const draft=app.getTrainingDraft(ex.localKey,p.id);
      const collectionRow=app.trainingPlayerCollectionFor(ex.occurrenceId).find(item=>item.player_id===p.id);
      const incomplete=collectionRow?.collection_state==='locked'&&!collectionRow.declaration_id&&!collectionRow.result_id;
      row.innerHTML=`<div class="name">${app.escapeHtml(p.name)}${incomplete?' <span class="small">· À compléter</span>':''}</div>${app.resultInputsHtml(ex,p)}<div class="trainingResultNoteField"><label>Note facultative</label><textarea class="tr-note" rows="2" placeholder="Observation, correction, point d’attention…">${app.escapeHtml(draft.note||'')}</textarea></div>`;
      const noteEl=row.querySelector('.tr-note');
      if(noteEl){
        app.autoGrowPlanTextarea(noteEl);
        noteEl.addEventListener('input',()=>app.autoGrowPlanTextarea(noteEl));
        noteEl.addEventListener('focus',()=>app.autoGrowPlanTextarea(noteEl));
      }
      rb.append(row);
    });

    app.refreshTrainingTacticalInline?.(null,card);box.append(card);
  });
};

app.renderExerciseLibrary = function renderExerciseLibrary(){
  const box=app.$('#exerciseLibraryList');if(!box)return;
  const q=(app.$('#exerciseLibrarySearch')?.value||'').trim().toLowerCase();
  const category=app.$('#exerciseLibraryCategory')?.value||'';
  const filter=app.$('#exerciseLibraryActive').value;
  const filtered=app.trainingState.exercises.filter(ex=>{
    if(filter==='active'&&!ex.active)return false;
    if(filter==='archived'&&ex.active)return false;
    const hay=[ex.name,app.categoryLabel(ex),ex.description,ex.objective,ex.attack_instruction,ex.defense_instruction]
      .filter(Boolean).join(' ').toLowerCase();
    if(q && !hay.includes(q)) return false;
    if(category && ex.category_id!==category) return false;
    return true;
  });

  const count=app.$('#exerciseLibraryCount');
  if(count) count.textContent=`${filtered.length} exercice${filtered.length>1?'s':''} affiché${filtered.length>1?'s':''} sur ${app.trainingState.exercises.length}`;

  box.innerHTML='';
  if(!app.trainingState.exercises.length){
    box.innerHTML='<div class="small">Aucun exercice dans la bibliothèque pour le moment.</div>';
    return;
  }
  if(!filtered.length){
    box.innerHTML='<div class="small">Aucun exercice ne correspond à ces critères.</div>';
    return;
  }

  filtered.forEach(ex=>{
    const d=document.createElement('div');
    d.className='exerciseLibraryCard';
    d.innerHTML=`<div class="exerciseLibraryMain">
      <div class="exerciseLibraryInfo">
        <div class="exerciseLibraryTitle">${app.statsEscape(ex.name)}${ex.active?'':'<span class="exerciseArchivedTag">Archivé</span>'}</div>
        <div class="exerciseLibraryMeta">${app.statsEscape(app.categoryLabel(ex))} · ${app.statsEscape(app.measurementLabel(ex.measurement_type))}</div>
        ${ex.objective?`<div class="exerciseLibraryObjective" title="${app.statsEscape(ex.objective)}">${app.statsEscape(ex.objective)}</div>`:''}
      </div>
      <div class="exerciseLibraryActions">
        <button class="ghost" data-ex-edit="${ex.id}">Modifier</button>
        <button class="ghost" data-ex-duplicate="${ex.id}">Dupliquer</button>
        <button class="ghost" data-ex-lifecycle="${ex.id}">${ex.active?'Supprimer / Archiver':'Réactiver'}</button>
      </div>
    </div>`;

    d.querySelector('[data-ex-edit]').onclick=ev=>{
      ev.stopPropagation();
      app.openExerciseEditPopup(ex.id).catch(e=>app.handleError('editExercise',e));
    };
    d.querySelector('[data-ex-duplicate]').onclick=ev=>{
      ev.stopPropagation();
      app.duplicateSharedExercise(ex.id).catch(e=>app.handleError('duplicateExercise',e));
    };
    d.querySelector('[data-ex-lifecycle]').onclick=ev=>{
      ev.stopPropagation();
      app.changeExerciseLifecycleFromLibrary(ex.id).catch(e=>app.handleError('exerciseLifecycle',e));
    };

    d.onclick=()=>app.openExerciseEditPopup(ex.id).catch(e=>app.handleError('editExercise',e));
    box.append(d);
  });
};

app.duplicateSharedExercise = async function duplicateSharedExercise(exerciseId){
  const ex=app.trainingState.exercises.find(x=>x.id===exerciseId);
  if(!ex)return;

  await app.fetchExerciseCategories();
  const sourceCategory=app.exerciseCategory(ex);
  if(!sourceCategory)throw new Error('La catégorie de l’exercice source est introuvable.');
  const {data:created,error}=await app.db.from('exercises').insert({
    name:(ex.name||'')+' - copie',
    category_id:sourceCategory.id,
    copied_from_exercise_id:ex.id,
    measurement_type:ex.measurement_type||'success_attempts',
    description:ex.description||null,
    objective:ex.objective||null,
    attack_instruction:ex.attack_instruction||null,
    defense_instruction:ex.defense_instruction||null,
    active:true,
    created_by:app.currentUser?.id||null
  }).select('id,name,category,category_id,copied_from_exercise_id,measurement_type,description,objective,attack_instruction,defense_instruction,created_by,created_at,updated_by,updated_at').single();

  if(error)throw error;

  await app.fetchTrainingExercises();

  await app.openExerciseEditPopup(created.id);

};

app.fetchExerciseUsage = async function fetchExerciseUsage(exerciseId){
  const {data,error}=await app.db.rpc('get_exercise_usage',{p_exercise_id:exerciseId});
  if(error)throw error;
  if(!data)throw new Error('Impossible de vérifier l’utilisation de cet exercice.');
  return data;
};

app.changeExerciseLifecycleFromLibrary = async function changeExerciseLifecycleFromLibrary(exerciseId){
  const ex=app.trainingState.exercises.find(x=>x.id===exerciseId);
  if(!ex)return;

  if(!ex.active){
    if(!confirm(`Réactiver « ${ex.name} » ?`))return;
    const {error}=await app.db.from('exercises').update({active:true}).eq('id',exerciseId).select('id').single();
    if(error)throw error;
  }else{
    const usage=await app.fetchExerciseUsage(exerciseId);
    // Suppression physique uniquement si la RPC confirme explicitement l'absence de
    // toute référence (has_history===false). Un champ absent ou indéterminé (ancienne
    // version de la RPC) est traité de façon conservatrice : on archive.
    if(usage.has_history===false){
      if(!confirm(`Supprimer définitivement « ${ex.name} » ?\n\nCet exercice n’a jamais été utilisé dans une séance.`))return;
      const {error}=await app.db.from('exercises').delete().eq('id',exerciseId).select('id').single();
      if(error){
        if(error.code==='23503')throw new Error('Cet exercice vient d’être utilisé. Recharge la bibliothèque pour l’archiver.');
        throw error;
      }
      app.trainingState.sessionExercises=app.trainingState.sessionExercises.filter(x=>x.id!==exerciseId);
    }else{
      if(!confirm(`Archiver « ${ex.name} » ?\n\nIl ne sera plus proposé pour les nouvelles séances, mais restera visible dans l’historique et les statistiques.`))return;
      const {error}=await app.db.from('exercises').update({active:false}).eq('id',exerciseId).select('id').single();
      if(error)throw error;
      app.trainingState.sessionExercises.forEach(x=>{if(x.id===exerciseId)x.active=false});
    }
  }

  await app.fetchTrainingExercises();
  app.renderTrainingExerciseCards();
};

app.changeExerciseLifecycle = async function changeExerciseLifecycle(reactivate=false){
  const id=app.trainingState.editingExerciseId;
  const ex=app.trainingState.exercises.find(x=>x.id===id);
  if(!ex)return;
  const status=app.$('#exerciseEditStatus');
  const controls=app.$$('#exerciseEditPopup button');
  controls.forEach(b=>b.disabled=true);
  try{
    // Refresh before deletion: usage may have changed since opening the popup.
    const usage=await app.fetchExerciseUsage(id);
    // has_history===false est la seule preuve que la suppression est sûre ; absent ou
    // indéterminé, on archive pour ne jamais détruire une référence historique.
    if(!reactivate&&usage.has_history===false){
      if(!confirm(`Supprimer définitivement « ${ex.name} » ? Cet exercice n’a aucune utilisation enregistrée.`))return;
      const {error}=await app.db.from('exercises').delete().eq('id',id).select('id').single();
      if(error){
        if(error.code==='23503')throw new Error('Cet exercice vient d’être utilisé. Rouvre sa fiche pour l’archiver.');
        throw error;
      }
      app.trainingState.sessionExercises=app.trainingState.sessionExercises.filter(x=>x.id!==id);
    }else{
      if(!reactivate && ex.active){
        if(!confirm(`Archiver « ${ex.name} » ?\n\nIl ne sera plus proposé pour les nouvelles séances, mais restera visible dans les anciennes séances et les statistiques.`))return;
      }
      const {error}=await app.db.from('exercises').update({active:reactivate}).eq('id',id).select('id').single();
      if(error)throw error;
      app.trainingState.sessionExercises.forEach(x=>{if(x.id===id)x.active=reactivate});
    }
    await app.fetchTrainingExercises();
    app.renderTrainingExerciseCards();
    app.closeExerciseEditPopup();
  }catch(e){status.textContent=e.message||String(e);status.className='authStatus cloudErr'}
  finally{controls.forEach(b=>b.disabled=false)}
};

app.openExerciseEditPopup = async function openExerciseEditPopup(exerciseId){
  const ex=app.trainingState.exercises.find(x=>x.id===exerciseId);
  if(!ex)return;
  app.trainingState.editingExerciseId=exerciseId;
  app.trainingState.editingExerciseMeasureLocked=false;

  app.$('#exerciseEditName').value=ex.name||'';
  await app.fetchExerciseCategories();
  app.populateCategorySelect(app.$('#exerciseEditCategory'),{selected:ex.category_id,includeArchivedId:ex.category_id});
  app.$('#exerciseEditMeasure').value=ex.measurement_type||'success_attempts';
  app.$('#exerciseEditDescription').value=ex.description||'';
  app.$('#exerciseEditObjective').value=ex.objective||'';
  app.$('#exerciseEditAttackInstruction').value=ex.attack_instruction||'';
  app.$('#exerciseEditDefenseInstruction').value=ex.defense_instruction||'';
  const archivedCopy=!!ex.copied_from_exercise_id&&!app.exerciseCategory(ex)?.active;
  app.$('#exerciseEditStatus').textContent=archivedCopy?'Cette copie conserve une catégorie archivée. Choisis une catégorie active avant d’enregistrer des modifications. Tu peux fermer sans modifier la copie.':'';
  app.$('#exerciseEditStatus').className='authStatus '+(archivedCopy?'cloudErr':'');

  const usage=await app.fetchExerciseUsage(exerciseId);
  app.$('#exerciseLifecycleAction').textContent=usage.used?'Archiver':'Supprimer';
  app.$('#exerciseLifecycleAction').classList.toggle('hidden',!ex.active&&usage.used);
  app.$('#reactivateExercise').classList.toggle('hidden',!!ex.active);
  app.trainingState.editingExerciseMeasureLocked=usage.has_results;
  app.$('#exerciseEditMeasure').disabled=app.trainingState.editingExerciseMeasureLocked;
  app.$('#exerciseEditMeasureLock').classList.toggle('hidden',!app.trainingState.editingExerciseMeasureLocked);

  app.updateEditDualUI();
  app.$('#exerciseEditPopup').classList.remove('hidden');
  app.resetPopupScroll('#exerciseEditPopup');
};

app.closeExerciseEditPopup = function closeExerciseEditPopup(){
  app.trainingState.editingExerciseId=null;
  app.trainingState.editingExerciseMeasureLocked=false;
  app.$('#exerciseEditMeasure').disabled=false;
  app.$('#exerciseEditMeasureLock').classList.add('hidden');
  app.$('#exerciseEditPopup').classList.add('hidden');
};

app.saveExerciseEdits = async function saveExerciseEdits(){
  const id=app.trainingState.editingExerciseId;
  if(!id)return;
  const status=app.$('#exerciseEditStatus');
  const name=app.$('#exerciseEditName').value.trim();
  if(!name){status.textContent='Renseigne le nom de l’exercice.';status.className='authStatus cloudErr';return}
  const dual=!!app.categoryById(app.$('#exerciseEditCategory').value)?.is_dual_focus;
  status.textContent='Enregistrement…';status.className='authStatus';
  const current=app.trainingState.exercises.find(x=>x.id===id);
  const payload={
    name,
    category_id:app.requireCategory(app.$('#exerciseEditCategory').value,current?.copied_from_exercise_id?null:current?.category_id).id,
    measurement_type:app.trainingState.editingExerciseMeasureLocked?(current?.measurement_type||'success_attempts'):app.$('#exerciseEditMeasure').value,
    description:app.$('#exerciseEditDescription').value.trim()||null,
    objective:app.$('#exerciseEditObjective').value.trim()||null,
    attack_instruction:dual?(app.$('#exerciseEditAttackInstruction').value.trim()||null):null,
    defense_instruction:dual?(app.$('#exerciseEditDefenseInstruction').value.trim()||null):null
  };
  const {error}=await app.db.from('exercises').update(payload).eq('id',id).select('id').single();
  if(error)throw error;
  app.trainingState.sessionExercises.forEach(ex=>{if(ex.id===id)Object.assign(ex,payload)});
  await app.fetchTrainingExercises();
  app.renderTrainingExerciseCards();
  app.closeExerciseEditPopup();
};

app.duplicateCurrentExercise = async function duplicateCurrentExercise(){
  const id=app.trainingState.editingExerciseId;
  if(!id)return;
  app.closeExerciseEditPopup();
  await app.duplicateSharedExercise(id);
};

app.openExerciseLibrary = async function openExerciseLibrary(){
  try{
    await app.fetchTrainingExercises();
    app.$('#exerciseLibrarySearch').value='';
    app.$('#exerciseLibraryCategory').value='';
    app.$('#exerciseLibraryActive').value='active';
    app.renderExerciseLibrary();
    app.hideMainModules();
    app.setMatchHeaderMode(false);
    app.$('#exerciseLibrary').classList.remove('hidden');
    window.scrollTo({top:0,behavior:'instant'});
  }catch(e){app.handleError('exerciseLibrary',e)}
};

app.openExerciseCreatePopup = async function openExerciseCreatePopup(target='library'){
  await app.fetchExerciseCategories();
  app.trainingState.exerciseCreateTarget=target;
  app.$('#exerciseCreateName').value='';
  app.populateCategorySelect(app.$('#exerciseCreateCategory'),{selected:app.categoryState.categories.find(c=>c.slug==='attaque')?.id||app.fallbackCategory()?.id});
  app.$('#exerciseCreateMeasure').value='success_attempts';
  app.$('#exerciseCreateDescription').value='';
  app.$('#exerciseCreateObjective').value='';
  app.$('#exerciseCreateAttackInstruction').value='';
  app.$('#exerciseCreateDefenseInstruction').value='';
  app.$('#exerciseCreateSessionFocus').value='';
  app.$('#exerciseCreateStatus').textContent='';
  app.$('#exerciseCreateMeta').textContent=target==='session'
    ? 'L’exercice sera enregistré dans la bibliothèque et ajouté à cette séance.'
    : 'L’exercice sera enregistré dans la bibliothèque.';
  app.$('#confirmExerciseCreate').textContent=target==='session'?'Créer et ajouter':'Créer l’exercice';
  app.updateCreateDualUI();
  app.$('#exerciseCreatePopup').classList.remove('hidden');
  app.resetPopupScroll('#exerciseCreatePopup');
  setTimeout(()=>app.$('#exerciseCreateName')?.focus(),50);
};

app.closeExerciseCreatePopup = function closeExerciseCreatePopup(){
  app.$('#exerciseCreatePopup').classList.add('hidden');
};

app.createExerciseFromPopup = async function createExerciseFromPopup(){
  const status=app.$('#exerciseCreateStatus');
  const name=app.$('#exerciseCreateName').value.trim();
  if(!name){status.textContent='Renseigne le nom de l’exercice.';status.className='authStatus cloudErr';return}
  status.textContent='Enregistrement…';status.className='authStatus';
  const dual=!!app.categoryById(app.$('#exerciseCreateCategory').value)?.is_dual_focus;
  const sessionFocus=dual && app.trainingState.exerciseCreateTarget==='session' ? app.$('#exerciseCreateSessionFocus').value : null;
  if(dual && app.trainingState.exerciseCreateTarget==='session' && !sessionFocus){
    status.textContent='Choisis le focus Attaque ou Défense pour cette séance.';
    status.className='authStatus cloudErr';
    return;
  }
  const payload={
    name,
    category_id:app.requireCategory(app.$('#exerciseCreateCategory').value).id,
    measurement_type:app.$('#exerciseCreateMeasure').value,
    description:app.$('#exerciseCreateDescription').value.trim()||null,
    objective:app.$('#exerciseCreateObjective').value.trim()||null,
    attack_instruction:dual?(app.$('#exerciseCreateAttackInstruction').value.trim()||null):null,
    defense_instruction:dual?(app.$('#exerciseCreateDefenseInstruction').value.trim()||null):null,
    active:true
  };
  const {data,error}=await app.db.from('exercises').insert(payload).select('id,name,category,category_id,copied_from_exercise_id,measurement_type,description,objective,attack_instruction,defense_instruction,created_by').single();
  if(error) throw error;
  const target=app.trainingState.exerciseCreateTarget;
  await app.fetchTrainingExercises();
  if(target==='session') app.addSessionExercise(data,sessionFocus);
  app.closeExerciseCreatePopup();
  if(target==='library') app.renderExerciseLibrary();
};

app.fetchRecentTrainingSessions = async function fetchRecentTrainingSessions({withProfiles=true}={}){
  const ids=app.groupState.groups.map(g=>g.id);
  if(!ids.length){app.trainingState.recentSessions=[];return}
  const {data,error}=await app.db.from('training_sessions')
    .select('id,trained_on,label,theme,duration_minutes,notes,created_at,updated_at,created_by,updated_by,group_id,version,attendance_planned,attendance_started_at,workspace_id,team_id,group:coaching_groups!training_sessions_group_id_fkey(name),team:teams!training_sessions_team_id_fkey(name)')
    .in('group_id',ids)
    .order('trained_on',{ascending:false})
    .limit(200);
  if(error) throw error;
  app.trainingState.recentSessions=data||[];
  if(withProfiles)await app.fetchProfiles(app.trainingState.recentSessions.flatMap(x=>[x.created_by,x.updated_by]));
};

app.trainingSeasonLabel = function trainingSeasonLabel(dateValue){
  const d=dateValue?new Date(dateValue+'T12:00:00'):new Date();
  const y=d.getFullYear();
  const start=d.getMonth()>=6?y:y-1;
  return `${start}-${start+1}`;
};

app.currentTrainingSeasonLabel = function currentTrainingSeasonLabel(){return app.trainingSeasonLabel(new Date().toISOString().slice(0,10))};

app.deleteTrainingSessionById = async function deleteTrainingSessionById(sessionId){
  const sess=(app.trainingState.recentSessions||[]).find(x=>x.id===sessionId);
  const date=sess?.trained_on?app.formatDateShort(sess.trained_on):'';
  const name=sess?.theme||sess?.label||'cette séance';
  const label=date?`${date} · ${name}`:name;
  if(!confirm(`Supprimer définitivement ${label} ?

Les présences, exercices et résultats enregistrés pour cette séance seront également supprimés. Cette action est irréversible.`))return false;
  let acquiredForDelete=false;
  try{
    app.setCloud('Suppression…',true);
    if(app.trainingLeaseState.sessionId&&app.trainingLeaseState.sessionId!==sessionId)await app.releaseTrainingSessionLease();
    const acquired=app.trainingLeaseState.sessionId===sessionId&&app.trainingLeaseState.status==='owned'
      ?true:await app.acquireTrainingSessionLease(sessionId);
    if(!acquired)throw new Error('Cette séance est en cours de modification. Réessaie lorsqu’elle sera disponible.');
    acquiredForDelete=true;
    const {data,error}=await app.db.rpc('delete_training_session_with_lease',{
      p_session_id:sessionId,p_instance_id:app.trainingLeaseState.instanceId,
      p_lease_token:app.trainingLeaseState.token
    });
    if(error)throw error;
    if(data!==true)throw new Error('La séance n’a pas pu être supprimée. Vérifie tes droits sur ce groupe.');
    await app.releaseTrainingSessionLease();
    app.trainingState.recentSessions=(app.trainingState.recentSessions||[]).filter(x=>x.id!==sessionId);
    if(app.trainingState.currentSessionId===sessionId){app.trainingState.currentSessionId=null;app.resetTrainingSessionContext();app.trainingState.resultDraft={}}
    if(app.trainingTacticalState?.cacheSessionId===sessionId)app.resetTrainingTacticalSessionCache?.();
    app.renderTrainingSavedHome();
    if(app.$('#trainingDuplicate')&&!app.$('#trainingDuplicate').classList.contains('hidden'))app.renderDuplicateTrainingSessions();
    app.setCloud('Synchronisé',true);
    return true;
  }catch(e){
    if(acquiredForDelete)await app.releaseTrainingSessionLease();
    app.setCloud('Erreur',false);
    app.handleError('delete training session',e);
    return false;
  }
};

app.renderTrainingSavedHome = function renderTrainingSavedHome(){
  const box=app.$('#trainingSavedSeasons'),count=app.$('#trainingSavedCount');
  if(!box)return;
  const sessions=app.trainingState.recentSessions||[];
  if(count)count.textContent=`${sessions.length} séance${sessions.length>1?'s':''}`;
  box.innerHTML='';
  if(!sessions.length){box.innerHTML='<div class="small">Aucune séance enregistrée.</div>';return}
  const groups=new Map();
  sessions.forEach(sess=>{const key=app.trainingSeasonLabel(sess.trained_on);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(sess)});
  const current=app.currentTrainingSeasonLabel();
  [...groups.keys()].sort((a,b)=>b.localeCompare(a)).forEach(season=>{
    const list=groups.get(season);
    const details=document.createElement('details');
    details.className='trainingSeason';
    if(season===current)details.open=true;
    const summary=document.createElement('summary');
    summary.innerHTML=`<span>Saison ${app.escapeHtml(season)}</span><span class="trainingSeasonMeta">${list.length} séance${list.length>1?'s':''}${season===current?' · en cours':''}</span>`;
    const body=document.createElement('div');body.className='trainingSeasonBody';
    list.forEach(sess=>{
      const row=document.createElement('div');row.className='trainingSavedSession';
      row.innerHTML=`<div class="trainingSavedSessionTop"><div class="trainingSavedSessionTitle"><strong>${app.escapeHtml(sess.trained_on?app.formatDateShort(sess.trained_on):'')}${sess.theme?' · '+app.escapeHtml(sess.theme):(sess.label?' · '+app.escapeHtml(sess.label):'')}</strong><div class="small" style="margin-top:4px">${app.escapeHtml(sess.group?.name||sess.team?.name||'Groupe')}${sess.duration_minutes?' · '+app.escapeHtml(sess.duration_minutes)+' min':''}</div></div><div class="trainingSavedSessionActions"><button class="ghost" data-home-duplicate-session="${sess.id}">Dupliquer</button><button class="ghost dangerAction" data-home-delete-session="${sess.id}">Supprimer</button></div></div>`;
      row.setAttribute('role','button');
      row.tabIndex=0;
      const openSession=()=>app.editTrainingSessionById(sess.id).catch(e=>app.handleError('open training session',e));
      row.onclick=openSession;
      row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openSession()}};
      row.querySelector('[data-home-duplicate-session]').onclick=e=>{e.stopPropagation();app.duplicateTrainingSessionById(sess.id).catch(err=>app.handleError('duplicate training session',err))};
      row.querySelector('[data-home-delete-session]').onclick=e=>{e.stopPropagation();app.deleteTrainingSessionById(sess.id).catch(err=>app.handleError('delete training session',err))};
      body.append(row);
    });
    details.append(summary,body);box.append(details);
  });
};

app.renderDuplicateTrainingSessions = function renderDuplicateTrainingSessions(){
  const box=app.$('#trainingDuplicateList');
  const status=app.$('#trainingDuplicateStatus');
  if(!box)return;
  box.innerHTML='';
  status.textContent=`${app.trainingState.recentSessions.length} séance${app.trainingState.recentSessions.length>1?'s':''} récente${app.trainingState.recentSessions.length>1?'s':''}`;
  if(!app.trainingState.recentSessions.length){
    box.innerHTML='<div class="small">Aucune séance enregistrée.</div>';
    return;
  }

  app.trainingState.recentSessions.forEach(sess=>{
    const d=document.createElement('div');
    d.className='historyItem';
    d.innerHTML=`<div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px">
      <div style="min-width:0;flex:1">
        <strong>${app.escapeHtml(sess.trained_on?app.formatDateShort(sess.trained_on):'')}${sess.theme?' · '+app.escapeHtml(sess.theme):(sess.label?' · '+app.escapeHtml(sess.label):'')}</strong>
        <div class="small" style="margin-top:4px">${app.escapeHtml(sess.group?.name||sess.team?.name||'Groupe')}${sess.duration_minutes?' · '+app.escapeHtml(sess.duration_minutes)+' min':''}</div>
        <div class="small" style="margin-top:4px">Créé par ${app.escapeHtml(app.auditName(sess.created_by))}${sess.created_at?' le '+app.escapeHtml(app.formatAuditDate(sess.created_at)):''}${sess.updated_at&&sess.updated_at!==sess.created_at?' · Modifié par '+app.escapeHtml(app.auditName(sess.updated_by))+(sess.updated_at?' le '+app.escapeHtml(app.formatAuditDate(sess.updated_at)):''):''}</div>
      </div>
      <div class="row" style="gap:6px;flex:0 0 auto">
        <button class="ghost" data-duplicate-session="${sess.id}">Dupliquer</button>
        <button class="ghost dangerAction" data-delete-session="${sess.id}">Supprimer</button>
      </div>
    </div>`;
    d.style.cursor='pointer';
    d.setAttribute('role','button');
    d.tabIndex=0;
    const openSession=()=>app.editTrainingSessionById(sess.id).catch(e=>app.handleError('open training session',e));
    d.onclick=openSession;
    d.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openSession()}};
    d.querySelector('[data-duplicate-session]').onclick=e=>{e.stopPropagation();app.duplicateTrainingSessionById(sess.id).catch(err=>app.handleError('duplicate training session',err))};
    d.querySelector('[data-delete-session]').onclick=e=>{e.stopPropagation();app.deleteTrainingSessionById(sess.id).catch(err=>app.handleError('delete training session',err))};
    box.append(d);
  });
};

app.openTrainingDuplicate = async function openTrainingDuplicate(){
  try{
    await app.fetchMyGroups();
    await Promise.all([app.fetchTrainingExercises(),app.fetchRecentTrainingSessions()]);
    app.renderDuplicateTrainingSessions();
    app.hideMainModules();
    app.setMatchHeaderMode(false);
    app.$('#trainingDuplicate').classList.remove('hidden');
    window.scrollTo({top:0,behavior:'instant'});
  }catch(e){app.handleError('training duplicate',e)}
};

app.duplicateTrainingSessionById = async function duplicateTrainingSessionById(sessionId){
  const source=app.trainingState.recentSessions.find(s=>s.id===sessionId);
  if(!source) return;
  const loadToken=++app.trainingState.editorLoadToken;
  await app.releaseTrainingSessionLease();
  if(loadToken!==app.trainingState.editorLoadToken)return;
  app.trainingState.currentSessionId=null;
  app.trainingState.planWithoutAttendance=!!source.attendance_planned&&!source.attendance_started_at;
  app.resetTrainingTacticalSessionCache?.();
  app.resetTrainingSessionContext();
  app.trainingState.resultDraft={};
  app.trainingState.planOrganizerMode=false;app.trainingState.planOrganizerSelectedId=null;
  app.syncTrainingFinishButton();
  const sourcePlan=app.unpackTrainingNotes(source.notes||'');

  const [{data:attendance,error:ae},{data:sessionExercises,error:xe},{data:sourceOccurrences,error:oe}]=await Promise.all([
    app.db.from('training_attendance').select('player_id,present').eq('session_id',sessionId),
    app.db.from('training_session_exercises')
      .select('position,variant,target,focus,occurrence_id,exercise:exercises!training_session_exercises_exercise_id_fkey(id,name,category,category_id,copied_from_exercise_id,measurement_type,description,objective,attack_instruction,defense_instruction)')
      .eq('session_id',sessionId)
      .order('position'),
    app.db.from('training_exercise_occurrences').select('id').eq('session_id',sessionId).eq('active',true)
  ]);
  if(loadToken!==app.trainingState.editorLoadToken)return;
  if(ae) throw ae;
  if(xe) throw xe;
  if(oe) throw oe;

  const sourceOccurrenceIds=new Set((sourceOccurrences||[]).map(item=>item.id));
  app.trainingState.persistedOccurrenceIds=new Set();
  app.trainingState.planBlocks=app.hydrateTrainingPlanBlocks(sourcePlan.plan,{copyFromSessionId:sessionId,copyableOccurrenceIds:sourceOccurrenceIds});
  const copiedPlanIds=new Map((sourcePlan.plan||[]).map((block,index)=>[block.id,app.trainingState.planBlocks[index]?.id]));
  app.trainingState.sessionExercises=(sessionExercises||[])
    .filter(x=>x.exercise)
    .map(x=>{
      const oldOccurrence=app.isTrainingOccurrenceId(x.occurrence_id)&&sourceOccurrenceIds.has(x.occurrence_id)?x.occurrence_id:null;
      const planId=oldOccurrence?copiedPlanIds.get(oldOccurrence)||null:null;
      return {...x.exercise,localKey:app.newUuid(),occurrenceId:planId||app.newUuid(),expanded:false,
        variant:x.variant||null,target:x.target||null,focus:x.focus||null,fromPlanBlockId:planId,
        copyDiagramsFromSessionId:oldOccurrence?sessionId:null,copyDiagramsFromOccurrenceId:oldOccurrence};
    });

  app.$('#trainingDate').value=app.isoToFrInput(app.today());
  app.$('#trainingGroup').value=source.group_id||'';
  await app.fetchTrainingPlayers(source.group_id||null);
  if(loadToken!==app.trainingState.editorLoadToken)return;
  if(app.$('#trainingAttendancePreset'))app.$('#trainingAttendancePreset').value='';
  if(app.$('#trainingAttendancePresetStatus'))app.$('#trainingAttendancePresetStatus').textContent='';
  app.$('#trainingTheme').value=source.theme||source.label||'';
  app.$('#trainingDuration').value=source.duration_minutes||'';
  app.$('#trainingNotes').value=sourcePlan.notes||'';
  app.autoGrowPlanTextarea(app.$('#trainingNotes'));
  if(app.$('#trainingPlanStart')&&app.trainingState.planBlocks.length){const mins=app.trainingState.planBlocks.filter(b=>!b.draft).map(b=>app.planTimeMinutes(b.start)).filter(x=>x!==99999);if(mins.length)app.$('#trainingPlanStart').value=app.minutesToPlanTime(Math.min(...mins))}
  app.bindLoadedStatsToPlanBlocks();
  app.clearTrainingStatus();

  const presentIds=new Set((attendance||[]).filter(a=>a.present).map(a=>a.player_id));
  app.$$('#trainingAttendance input').forEach(c=>{c.checked=presentIds.has(c.value);delete c.dataset.attendanceDefault});
  app.renderTrainingExerciseCards({capture:false});
  app.renderTrainingPlan();

  app.hideMainModules();
  app.$('#trainingSession').classList.remove('hidden');
  app.setTrainingLeaseStatus('idle');
  window.scrollTo({top:0,behavior:'instant'});
  app.markTrainingSessionBaseline();
  app.beginTrainingLocalDraft({sourceSessionId:sessionId,baseUpdatedAt:source.updated_at||null,baseVersion:null});
  app.resetTrainingAttendancePoll?.();
};

app.editTrainingSessionById = async function editTrainingSessionById(sessionId,{skipRecovery=false}={}){
  let source=app.trainingState.recentSessions.find(s=>s.id===sessionId);
  if(!source)return;
  const loadToken=++app.trainingState.editorLoadToken;
  if(app.trainingLeaseState.sessionId!==sessionId)await app.releaseTrainingSessionLease();
  if(loadToken!==app.trainingState.editorLoadToken)return;

  const archive=app.trainingLocalState.store.list({userId:app.currentUser?.id,workspaceId:app.state.workspaceId,includeSynchronized:true})
    .records.find(record=>record.synchronized&&record.sessionId===sessionId);
  const [{data:attendance,error:ae},{data:sessionExercises,error:xe},{data:results,error:re},{data:occurrences,error:oe},{data:tacticalDiagrams,error:te},parent]=await Promise.all([
    app.db.from('training_attendance').select('player_id,present').eq('session_id',sessionId),
    app.db.from('training_session_exercises')
      .select('position,variant,target,focus,occurrence_id,exercise:exercises!training_session_exercises_exercise_id_fkey(id,name,category,category_id,copied_from_exercise_id,measurement_type,description,objective,attack_instruction,defense_instruction)')
      .eq('session_id',sessionId).order('position'),
    app.db.from('training_results')
      .select('id,occurrence_id,exercise_id,player_id,successes,attempts,direct_faults,numeric_value,note,variant,result_version')
      .eq('session_id',sessionId),
    app.db.from('training_exercise_occurrences').select('id').eq('session_id',sessionId).eq('active',true),
    app.db.from('training_tactical_diagrams').select('id,occurrence_id,document,position,version,updated_at').eq('session_id',sessionId).order('position',{ascending:true}),
    archive?app.fetchTrainingSessionParent(sessionId):null
  ]);
  if(loadToken!==app.trainingState.editorLoadToken)return;
  if(ae)throw ae;if(xe)throw xe;if(re)throw re;if(oe)throw oe;
  if(parent)source=parent;

  app.trainingState.currentSessionId=sessionId;
  app.trainingState.sessionGroupId=source.group_id;
  app.trainingPreviousGroupId=source.group_id;
  app.trainingState.groupTransferBlocker=undefined;
  app.trainingState.attendanceBeforeGroupTransfer=null;
  app.trainingLocalState.groupTransition=false;
  app.trainingState.planWithoutAttendance=!!source.attendance_planned;
  app.trainingState.attendanceStartedAt=source.attendance_started_at||null;
  app.trainingState.persistedOccurrenceIds=new Set((occurrences||[]).map(item=>item.id));
  if(te){
    const tactical=app.trainingTacticalState;if(tactical){++tactical.cacheToken;tactical.cacheSessionId=sessionId;tactical.cacheStatus='error';tactical.cacheError=te.message||String(te);tactical.cachePromise=null;tactical.diagramsByOccurrence=new Map()}
  }else app.setTrainingTacticalSessionCache?.(sessionId,tacticalDiagrams||[]);
  app.trainingState.sessionWorkspaceId=source.workspace_id??null;
  app.trainingState.sessionTeamId=source.team_id??null;
  app.trainingState.resultDraft={};
  app.trainingState.resultMeta={};
  app.trainingState.planOrganizerMode=false;app.trainingState.planOrganizerSelectedId=null;
  const sourcePlan=app.unpackTrainingNotes(source.notes||'');
  app.trainingState.planBlocks=app.hydrateTrainingPlanBlocks(sourcePlan.plan);
  app.trainingState.sessionExercises=(sessionExercises||[])
    .filter(x=>x.exercise)
    .map(x=>({...x.exercise,localKey:app.newUuid(),occurrenceId:app.isTrainingOccurrenceId(x.occurrence_id)?x.occurrence_id:app.newUuid(),expanded:false,variant:x.variant||null,target:x.target||null,focus:x.focus||null,fromPlanBlockId:null}));

  app.$('#trainingDate').value=app.isoToFrInput(source.trained_on||app.today());
  app.$('#trainingGroup').value=source.group_id||'';
  await app.fetchTrainingPlayers(source.group_id||null);
  if(loadToken!==app.trainingState.editorLoadToken)return;
  if(app.$('#trainingAttendancePreset'))app.$('#trainingAttendancePreset').value='';
  if(app.$('#trainingAttendancePresetStatus'))app.$('#trainingAttendancePresetStatus').textContent='';
  app.$('#trainingTheme').value=source.theme||source.label||'';
  app.$('#trainingDuration').value=source.duration_minutes||'';
  app.$('#trainingNotes').value=sourcePlan.notes||'';
  app.autoGrowPlanTextarea(app.$('#trainingNotes'));
  if(app.$('#trainingPlanStart')&&app.trainingState.planBlocks.length){const mins=app.trainingState.planBlocks.filter(b=>!b.draft).map(b=>app.planTimeMinutes(b.start)).filter(x=>x!==99999);if(mins.length)app.$('#trainingPlanStart').value=app.minutesToPlanTime(Math.min(...mins))}
  app.bindLoadedStatsToPlanBlocks();
  app.clearTrainingStatus();
  app.syncTrainingFinishButton();

  const presentIds=new Set((attendance||[]).filter(a=>a.present).map(a=>a.player_id));
  app.$$('#trainingAttendance input').forEach(c=>{c.checked=presentIds.has(c.value);delete c.dataset.attendanceDefault});

  const exByOccurrence=new Map(app.trainingState.sessionExercises.map(ex=>[ex.occurrenceId,ex]));
  const occurrencesByExercise=new Map();
  app.trainingState.sessionExercises.forEach(ex=>{if(!occurrencesByExercise.has(ex.id))occurrencesByExercise.set(ex.id,[]);occurrencesByExercise.get(ex.id).push(ex)});
  const ordinary=(results||[]).filter(r=>r.variant==null);
  const legacyCounts=new Map();
  ordinary.forEach(r=>{
    const key=`${r.exercise_id}:${r.player_id}`;
    legacyCounts.set(key,(legacyCounts.get(key)||0)+1);
  });
  ordinary.forEach(r=>{
    const legacy=occurrencesByExercise.get(r.exercise_id)||[];
    const ex=r.occurrence_id?exByOccurrence.get(r.occurrence_id):
      (legacy.length===1&&legacyCounts.get(`${r.exercise_id}:${r.player_id}`)===1?legacy[0]:null);
    if(!ex)return;
    app.trainingState.resultDraft[app.trainingDraftKey(ex.localKey,r.player_id)]={
      successes:r.successes==null?'':String(r.successes),
      attempts:r.attempts==null?'':String(r.attempts),
      ...(ex.measurement_type==='success_attempts'&&Object.hasOwn(r,'direct_faults')?{directFaults:String(r.direct_faults??'')}:{}),
      value:r.numeric_value==null?'':String(r.numeric_value),
      note:r.note||''
    };
    app.trainingState.resultMeta[app.trainingDraftKey(ex.localKey,r.player_id)]={id:r.id,version:r.result_version};
  });

  await app.loadTrainingPlayerCollections();

  app.renderTrainingExerciseCards({capture:false});
  app.renderTrainingPlan();
  app.hideMainModules();app.setMatchHeaderMode(false);
  app.$('#trainingSession').classList.remove('hidden');
  window.scrollTo({top:0,behavior:'instant'});
  app.markTrainingSessionBaseline();
  app.beginTrainingLocalDraft({draftId:archive?.draftId,revision:archive?.revision,baseVersion:source.version??null,baseUpdatedAt:source.updated_at||null});
  if(archive)app.$('#openTrainingLocalHistory')?.classList.remove('hidden');
  if(!app.trainingLeaseCanMutate())await app.acquireTrainingSessionLease(sessionId);
  if(!skipRecovery)app.offerTrainingDraftRecovery({sessionId});
  app.resetTrainingAttendancePoll?.();
  void app.refreshTrainingGroupTransferStatus();
};

app.addTrainingPlayers = async function addTrainingPlayers(){
  if(app.hasPendingTrainingGroupTransfer())return;
  const names=app.$('#trainingAddPlayers').value.split(',').map(x=>x.trim()).filter(Boolean);
  if(!names.length)return;
  const previous=new Map(app.$$('#trainingAttendance input').map(input=>[input.value,{checked:input.checked,defaultValue:input.dataset.attendanceDefault,coachChoice:input.dataset.coachChoice}]));
  await app.ensurePlayers(names);
  await app.fetchTrainingPlayers();
  const wanted=new Set(names.map(x=>x.toLowerCase()));
  app.$$('#trainingAttendance input').forEach(c=>{
    const old=previous.get(c.value),added=wanted.has(c.dataset.name.toLowerCase());
    c.checked=added||!!old?.checked;
    if(added)markTrainingAttendanceChoice(c);
    else{
      if(old?.defaultValue!==undefined)c.dataset.attendanceDefault=old.defaultValue;
      else delete c.dataset.attendanceDefault;
      if(old?.coachChoice)c.dataset.coachChoice=old.coachChoice;
    }
  });
  app.renderTrainingExerciseCards();
};

app.trainingStatus = function trainingStatus(text,error=false){
  // Message de sauvegarde manuelle (récupération de brouillon) redirigé vers
  // l'indicateur unique : une erreur reste prioritaire, une réussite réutilise
  // l'état synchronisé.
  app.setTrainingCloudStatus(error?'error':'saved',{text:text||''});
  if(error)app.$('#trainingCloudStatus')?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
};

app.clearTrainingStatus = function clearTrainingStatus(){
  if(app.TRAINING_SYNC_BLOCKING_STATES.includes(app.trainingCloudState.display))return;
  app.setTrainingCloudStatus('idle');
};

app.showTrainingSaveConflict = function showTrainingSaveConflict(remoteUpdatedAt){
  app.openTrainingRecoveryDialog('La séance a été modifiée ailleurs','Choisis explicitement la version à conserver. Aucune donnée distante n’a été supprimée.');
  app.$('#trainingRecoveryBody').innerHTML=`<div class="warning">Ton brouillon local reste sauvegardé sur cet appareil.</div>${remoteUpdatedAt?`<div class="small" style="margin-top:9px">Version cloud mise à jour le ${app.escapeHtml(new Date(remoteUpdatedAt).toLocaleString('fr-FR'))}.</div>`:''}`;
  const actions=app.$('#trainingRecoveryActions');
  const stay=document.createElement('button');stay.type='button';stay.className='ghost';stay.textContent='Continuer sans enregistrer';stay.onclick=app.closeTrainingRecoveryDialog;
  const cloud=document.createElement('button');cloud.type='button';cloud.className='ghost';cloud.textContent='Charger la version cloud';cloud.onclick=async()=>{const id=app.trainingState.currentSessionId;app.checkpointTrainingLocalDraft('Avant chargement de la version cloud');app.closeTrainingRecoveryDialog();if(!id)return;try{const source=await app.fetchTrainingSessionParent(id);if(!source)throw new Error('La séance cloud est introuvable.');await app.editTrainingSessionById(id,{skipRecovery:true})}catch(error){app.handleError('reload cloud training',error)}};
  // Copie : nouvelle séance sans lien de version vers une séance existante.
  const copy=document.createElement('button');copy.type='button';copy.className='ghost';copy.textContent='Enregistrer comme copie';copy.onclick=async()=>{const sourceSessionId=app.trainingState.currentSessionId;const copyDocument=app.rekeyTrainingEditorDocument(app.trainingEditorDocument(),sourceSessionId);app.closeTrainingRecoveryDialog();await app.releaseTrainingSessionLease();app.trainingState.currentSessionId=null;app.resetTrainingSessionContext();app.trainingLocalState.baseUpdatedAt=null;app.trainingLocalState.baseVersion=null;app.setTrainingLeaseStatus('idle');await app.applyTrainingEditorDocument(copyDocument,{loadPlayers:false});app.saveTrainingSession({forceOverwrite:true}).catch(error=>app.handleError('save training copy',error))};
  const overwrite=document.createElement('button');overwrite.type='button';overwrite.className='primary';overwrite.textContent='Écraser avec ma version';overwrite.onclick=()=>{app.closeTrainingRecoveryDialog();app.trainingLocalState.conflict=false;app.saveTrainingSession({forceOverwrite:true}).catch(error=>app.handleError('overwrite training session',error))};
  actions.append(stay,cloud,copy);
  if(!app.trainingCloudState.conflict?.resultConflict)actions.append(overwrite);
};

// Advance a checkpoint only along the acknowledged version chain of this
// draft. Its values stay historical, but the next save still uses real tokens.
app.advanceTrainingCheckpoint = function advanceTrainingCheckpoint(entry,saved,result,changes){
  if(entry.sessionId!==saved.p_session_id||entry.baseVersion!==saved.p_expected_version)return entry;
  const document=entry.document;
  const resultMeta={...document.resultMeta};
  const exercises=new Map(document.sessionExercises.map(ex=>[ex.occurrenceId,ex.localKey]));
  for(const {row,before,after} of changes){
    const localKey=exercises.get(row.occurrence_id);
    if(!localKey)continue;
    const key=app.trainingDraftKey(localKey,row.player_id);
    const current=resultMeta[key];
    if((current?.id??null)!==before.id||(current?.version??null)!==before.version)return entry;
    if(after)resultMeta[key]=after;
    else delete resultMeta[key];
  }
  return {...entry,sessionId:result.session_id,baseVersion:result.version,document:{...document,resultMeta}};
};

app.trainingSavePromise=null;

app.trainingOccurrenceManifest = function trainingOccurrenceManifest(document){
  const statsByOccurrence=new Map();
  document.sessionExercises.forEach((exercise,index)=>{
    if(!app.isTrainingOccurrenceId(exercise.occurrenceId))exercise.occurrenceId=app.newUuid();
    statsByOccurrence.set(exercise.occurrenceId,{exercise,statsPosition:index+1});
  });
  const planIds=new Set();
  const occurrences=document.planBlocks.map((block,index)=>{
    if(!app.isTrainingOccurrenceId(block.id)||planIds.has(block.id))block.id=app.newUuid();
    planIds.add(block.id);
    const stats=statsByOccurrence.get(block.id)||null;
    const copySessionId=block.copyDiagramsFromSessionId||null;
    const copyOccurrenceId=app.isTrainingOccurrenceId(block.copyDiagramsFromOccurrenceId)?block.copyDiagramsFromOccurrenceId:null;
    return {id:block.id,kind:'plan_block',position:index,exercise_id:block.sourceType==='library'?(block.exerciseId||null):null,
      collects_stats:!!stats,stats_position:stats?.statsPosition||null,
      copy_diagrams_from_session_id:copySessionId&&copyOccurrenceId?copySessionId:null,
      copy_diagrams_from_occurrence_id:copySessionId&&copyOccurrenceId?copyOccurrenceId:null};
  });
  document.sessionExercises.forEach((exercise,index)=>{
    if(planIds.has(exercise.occurrenceId))return;
    const copySessionId=exercise.copyDiagramsFromSessionId||null;
    const copyOccurrenceId=app.isTrainingOccurrenceId(exercise.copyDiagramsFromOccurrenceId)?exercise.copyDiagramsFromOccurrenceId:null;
    occurrences.push({id:exercise.occurrenceId,kind:'manual_stat',position:document.planBlocks.length+index,
      exercise_id:exercise.id,collects_stats:true,stats_position:index+1,
      copy_diagrams_from_session_id:copySessionId&&copyOccurrenceId?copySessionId:null,
      copy_diagrams_from_occurrence_id:copySessionId&&copyOccurrenceId?copyOccurrenceId:null});
  });
  return occurrences;
};

app.clearSavedTrainingOccurrenceCopySources = function clearSavedTrainingOccurrenceCopySources(manifest){
  const copied=new Set(manifest.filter(item=>item.copy_diagrams_from_occurrence_id).map(item=>item.id));
  [...app.trainingState.planBlocks,...app.trainingState.sessionExercises].forEach(item=>{
    const occurrenceId=item.occurrenceId||item.id;
    if(!copied.has(occurrenceId))return;
    item.copyDiagramsFromSessionId=null;
    item.copyDiagramsFromOccurrenceId=null;
  });
};

// Point d'entrée unique : les appels concurrents partagent la même promesse afin
// de pouvoir attendre la fin d'une sauvegarde déjà en cours (« Terminer l'édition »).
app.saveTrainingSession = function saveTrainingSession(options={}){
  if(app.trainingSavePromise)return app.trainingSavePromise;
  if(app.trainingAttendanceInitializing)return app.trainingAttendanceInitializing.catch(()=>{}).then(()=>app.saveTrainingSession(options));
  app.trainingSavePromise=app.runTrainingSessionSave(options).finally(()=>{app.trainingSavePromise=null});
  return app.trainingSavePromise;
};
app.runTrainingSessionSave = async function runTrainingSessionSave({forceOverwrite=false,autosave=false}={}){
  const existingSessionId=app.trainingState.currentSessionId||null;
  if(app.trainingLocalState.groupTransition)return;
  if(existingSessionId&&!app.trainingLeaseCanMutate()){
    if(!autosave)app.trainingStatus('Cette séance est en lecture seule. Passe en édition avant d’enregistrer.',true);
    return;
  }
  if(app.trainingLocalState.conflict&&!forceOverwrite){app.openTrainingConflictResolution();return}
  const lease=app.trainingLeaseState;
  const operationEpoch=lease.epoch;
  app.trainingSaveInFlight=true;
  app.applyTrainingLeaseControls();
  app.stopTrainingCloudTimers();
  try{
    updateTrainingAttendanceDefaults();
    app.captureTrainingResultDraft();
    app.captureTrainingPlan();
    app.syncPlanStatExercises();
    const localCheckpoint=app.persistTrainingLocalDraft({checkpointReason:'Avant enregistrement cloud'});
    if(!localCheckpoint.ok&&localCheckpoint.kind==='conflict'){app.openTrainingConflictResolution();return}
    const saveDocument=app.trainingEditorDocument({capture:false});
    const saveSnapshot=app.trainingSessionSnapshot();
    app.setTrainingCloudStatus('saving');
    if(!autosave)app.trainingStatus(app.trainingState.currentSessionId?'Mise à jour…':'Enregistrement…');
    const groupId=saveDocument.fields.groupId;
    const group=app.groupState.groups.find(g=>g.id===groupId);
    const date=app.frInputToIso(saveDocument.fields.date||app.isoToFrInput(app.today()));
    const presentIds=new Set(saveDocument.attendance.filter(item=>item.present).map(item=>String(item.playerId)));
    if(!groupId||!group){if(autosave)app.setTrainingCloudStatus('incomplete');else app.trainingStatus('Choisis un groupe.',true);return}
    const withoutFocus=saveDocument.sessionExercises.find(ex=>app.isDualExercise(ex)&&!ex.focus);
    if(withoutFocus){if(autosave)app.setTrainingCloudStatus('incomplete');else app.trainingStatus(`Choisis le focus Attaque ou Défense pour « ${withoutFocus.name} ».`,true);return}
    const countIssue=app.trainingResultCountIssue(saveDocument);
    if(countIssue){
      app.setTrainingCloudStatus('incomplete',{text:countIssue});
      if(!autosave)app.trainingStatus(countIssue,true);
      return;
    }

    // La sauvegarde transite exclusivement par l'enveloppe transactionnelle occurrence-aware
    // qui délègue à save_training_session_player_results : aucune écriture directe sur les tables
    // enfants (training_attendance, training_session_exercices, training_results) ne
    // subsiste ici. Les autorisations sont contrôlées par les policies RLS du parent ;
    // les appels aux fonctions du schéma private ne sont pas réintroduits.
    const sessionId=app.trainingState.currentSessionId||null;
    const transferring=app.hasPendingTrainingGroupTransfer();
    if(transferring&&saveDocument.fields.transferSourceGroupId!==app.trainingState.sessionGroupId){
      throw new Error('Confirme le changement de groupe dans l’éditeur avant de sauvegarder.');
    }
    // Brouillons créés avant le suivi de version : une séance existante sans version
    // connue démarre un verrou optimiste sur la version courante, lue à la sauvegarde.
    // Une version inconnue ne produit ainsi ni faux conflit (expected_version null
    // signifierait TOUJOURS conflit côté RPC) ni écriture forcée (jamais p_force auto).
    // La lecture récupère aussi l'équipe et le workspace historiques : la modification
    // doit rester dans le workspace d'origine de la séance, jamais dans le workspace actif.
    if(sessionId&&(app.trainingLocalState.baseVersion==null||app.trainingState.sessionTeamId==null)){
      const {data:sessionRow,error:sessionError}=await app.db.from('training_sessions').select('version,team_id,workspace_id').eq('id',sessionId).maybeSingle();
      if(sessionError)throw sessionError;
      if(app.trainingLocalState.baseVersion==null)app.trainingLocalState.baseVersion=sessionRow?.version??null;
      if(app.trainingState.sessionTeamId==null)app.trainingState.sessionTeamId=sessionRow?.team_id??null;
      if(app.trainingState.sessionWorkspaceId==null)app.trainingState.sessionWorkspaceId=sessionRow?.workspace_id??null;
    }

    // Équipe transmise à la RPC. Séance existante : exclusivement l'équipe historique
    // (jamais ensureTeam, qui opère dans le workspace actif et déclencherait
    // « Équipe hors du workspace de la séance »). Nouvelle séance : équipe du workspace
    // courant, comme auparavant. Si l'équipe historique est introuvable, on refuse
    // d'écrire et on conserve le brouillon local (voir le catch plus bas).
    let teamId;
    if(sessionId){
      teamId=app.trainingState.sessionTeamId;
      if(teamId==null)throw new Error('Équipe de la séance introuvable. Tes modifications sont conservées localement.');
    }else{
      teamId=await app.ensureTeam(group.name);
    }
    const duration=saveDocument.fields.duration?Number(saveDocument.fields.duration):null;

    const attendance=saveDocument.attendance.map(item=>({player_id:item.playerId,present:!!item.present,
      ...(item.coachChoice?{coach_choice:true}:{})}));
    const sessionExercises=saveDocument.sessionExercises.map((ex,i)=>({
      exercise_id:ex.id,position:i+1,variant:ex.variant||null,target:ex.target||null,focus:app.isDualExercise(ex)?ex.focus:null
    }));
    const occurrences=app.trainingOccurrenceManifest(saveDocument);
    const results=[];
    const lockedResults=new Set((app.trainingState.playerCollectionRows||[])
      .filter(row=>row.collection_state==='locked'&&row.declaration_id).map(row=>row.result_id));
    saveDocument.sessionExercises.forEach(ex=>{
      presentIds.forEach(playerId=>{
        const resultKey=app.trainingDraftKey(ex.localKey,playerId);
        const d=saveDocument.resultDraft[resultKey]||{successes:'',attempts:'',value:'',note:''};
        const meta=app.trainingState.resultMeta[resultKey]||null;
        const note=(d.note||'').trim()||null;
        if(ex.measurement_type==='success_attempts'){
          const faults=d.directFaults??'';
          const faultPatch=Object.hasOwn(d,'directFaults')?{direct_faults:faults===''?null:Number(faults)}:{};
          if(d.successes===''&&d.attempts===''&&faults===''&&!note&&!lockedResults.has(meta?.id)){
            if(meta)results.push({occurrence_id:ex.occurrenceId,exercise_id:ex.id,player_id:playerId,delete_result:true,
              expected_result_id:meta.id,expected_result_version:meta.version,...faultPatch});
            return;
          }
          results.push({
            occurrence_id:ex.occurrenceId,exercise_id:ex.id,player_id:playerId,
            successes:d.successes===''?null:Number(d.successes),
            attempts:d.attempts===''?null:Number(d.attempts),...faultPatch,note,
            expected_result_id:meta?.id||null,expected_result_version:meta?.version??null
          });
        }else{
          if(d.value===''&&!note){if(meta)results.push({occurrence_id:ex.occurrenceId,exercise_id:ex.id,player_id:playerId,delete_result:true,expected_result_id:meta.id,expected_result_version:meta.version});return}
          results.push({
            occurrence_id:ex.occurrenceId,exercise_id:ex.id,player_id:playerId,
            numeric_value:d.value===''?null:Number(d.value),note,
            expected_result_id:meta?.id||null,expected_result_version:meta?.version??null
          });
        }
      });
    });

    if(!sessionId)app.setTrainingLeaseStatus('pending');

    const saveArgs={
      p_session_id:sessionId,
      p_expected_version:sessionId?app.trainingLocalState.baseVersion:null,
      p_editor_instance_id:lease.instanceId,
      p_lease_token:sessionId?lease.token:null,
      p_workspace_id:sessionId?null:app.state.workspaceId,
      p_group_id:groupId,
      p_team_id:teamId,
      p_trained_on:date,
      p_label:saveDocument.fields.theme.trim()||'Entraînement',
      p_theme:saveDocument.fields.theme.trim()||null,
      p_duration_minutes:duration,
      p_notes:app.packTrainingNotes(saveDocument.fields.notes,saveDocument.planBlocks),
      p_attendance:attendance,
      p_exercises:sessionExercises,
      p_results:results,
      p_occurrences:occurrences,
      p_force:!!forceOverwrite
    };
    const planned=!sessionId&&(saveDocument.fields.attendancePlanned||!presentIds.size||trainingDateIsFuture(date));
    const {data:rpcResult,error:rpcError}=transferring
      ?await app.db.rpc('save_training_preparation_group_transfer',{
        p_save:saveArgs,p_source_group:app.trainingState.sessionGroupId
      })
      :await app.db.rpc('save_training_session_with_attendance_choices',{p_save:saveArgs,p_planned:planned});
    if(operationEpoch!==lease.epoch){
      app.persistTrainingLocalDraft({checkpointReason:'Réponse de sauvegarde ignorée',scheduleCloud:false});
      return;
    }
    if(rpcError)throw rpcError;
    const result=Array.isArray(rpcResult)?rpcResult[0]:rpcResult;
    if(!result||(result.status!=='saved'&&result.status!=='conflict')||(result.status==='saved'&&!result.session_id)){
      throw new Error('Réponse de sauvegarde inattendue.');
    }
    if(result.status==='conflict'){
      // Conflit de version : jamais considéré comme une sauvegarde réussie. Le brouillon
      // local (capturé plus haut) reste récupérable et baseVersion n'est pas actualisé :
      // seul l'utilisateur décide (continuer, charger le cloud, copie, ou écraser via
      // p_force explicite après confirmation). En autosauvegarde, on suspend l'envoi et
      // on affiche un bandeau non bloquant ; une sauvegarde manuelle ouvre le dialogue.
      app.registerTrainingCloudConflict(result.updated_at||null);
      if(!autosave)app.showTrainingSaveConflict(result.updated_at||null);
      return;
    }

    if(!sessionId){
      app.trainingState.planWithoutAttendance=planned;
      if(!result.lease_token)throw new Error('La séance a été créée sans bail d’édition. Recharge la page avant de continuer.');
      lease.sessionId=result.session_id;lease.token=result.lease_token;lease.expiresAt=result.lease_expires_at||null;lease.lost=false;
      app.setTrainingLeaseStatus('owned',{expiresAt:lease.expiresAt});
      app.scheduleTrainingLeaseHeartbeat();
    }
    const copiedTacticalDiagrams=occurrences.some(item=>item.copy_diagrams_from_occurrence_id);
    const previousPersistedOccurrenceIds=app.trainingState.persistedOccurrenceIds;
    app.trainingState.currentSessionId=result.session_id;
    app.trainingState.sessionGroupId=groupId;
    app.trainingPreviousGroupId=groupId;
    if(transferring){
      app.trainingState.sessionTeamId=result.team_id;
      app.trainingState.attendanceBeforeGroupTransfer=null;
      void app.refreshTrainingAttendancePoll?.();
    }
    app.trainingState.persistedOccurrenceIds=new Set(occurrences.map(item=>item.id));
    const changes=[];
    if(results.length){
      const {data:stored,error}=await app.db.from('training_results')
        .select('id,occurrence_id,player_id,result_version,variant,session:training_sessions!inner(version)').eq('session_id',result.session_id);
      if(error)throw error;
      if(operationEpoch!==lease.epoch)return;
      const byKey=new Map((stored||[]).filter(row=>row.occurrence_id&&row.variant==null).map(row=>[`${row.occurrence_id}:${row.player_id}`,row]));
      if((stored||[]).some(row=>row.session?.version!==result.version)){
        throw {code:'40001',message:'Les résultats cloud ont changé pendant la synchronisation.'};
      }
      for(const row of results){
        const remote=byKey.get(`${row.occurrence_id}:${row.player_id}`);
        const before={id:row.expected_result_id??null,version:row.expected_result_version??null};
        const matches=row.delete_result?!remote:remote&&(before.id
          ?remote.id===before.id&&(remote.result_version===before.version||remote.result_version===before.version+1)
          :remote.result_version===1);
        if(!matches)throw {code:'40001',message:'Les résultats cloud ont changé pendant la synchronisation.'};
        changes.push({row,before,after:remote?{id:remote.id,version:remote.result_version}:null});
      }
      for(const ex of saveDocument.sessionExercises)for(const playerId of presentIds){
        const key=app.trainingDraftKey(ex.localKey,playerId);
        const row=byKey.get(`${ex.occurrenceId}:${playerId}`);
        if(row)app.trainingState.resultMeta[key]={id:row.id,version:row.result_version};
        else if(results.some(r=>r.occurrence_id===ex.occurrenceId&&r.player_id===playerId))delete app.trainingState.resultMeta[key];
      }
    }
    if(app.trainingState.playerCollectionRows.length){
      const collectionRows=await app.loadTrainingPlayerCollections().catch(error=>{
        console.warn('[training collections] refresh after save',error);
        return [];
      });
      const displayed=new Map(app.$$('.trainingPlayerDiscrepancy').map(el=>[el.dataset.declarationId,el]));
      for(const row of collectionRows){
        const values=displayed.get(row.declaration_id)?.querySelector('.trainingPlayerValues');
        if(values)values.innerHTML=app.trainingPlayerValuesHtml(row.measurement_type,row);
      }
    }
    app.clearSavedTrainingOccurrenceCopySources(occurrences);
    app.syncTrainingTacticalReadOnly?.();
    occurrences.filter(item=>!previousPersistedOccurrenceIds?.has(item.id)).forEach(item=>app.refreshTrainingTacticalInline?.(item.id));
    if(copiedTacticalDiagrams)app.loadTrainingTacticalSessionDiagrams?.(result.session_id,{force:true,required:true}).catch(error=>app.handleError('refresh training tactical diagrams',error));
    else if(!sessionId)app.setTrainingTacticalSessionCache?.(result.session_id,[]);
    app.applyTrainingLeaseControls();
    app.trainingLocalState.baseUpdatedAt=result.updated_at||null;
    app.trainingLocalState.baseVersion=result.version??null;
    if(!autosave)app.trainingStatus('Séance enregistrée sur le cloud');
    app.syncTrainingFinishButton();
    app.setCloud('Synchronisé',true);
    app.clearTrainingCloudConflict();
    app.trainingCloudState.backoffMs=0;
    app.trainingSessionBaseline=saveSnapshot;
    const advanceCheckpoint=!saveArgs.p_force&&!transferring
      ?entry=>app.advanceTrainingCheckpoint(entry,saveArgs,result,changes):null;
    const local=app.trainingLocalState;
    if(advanceCheckpoint&&local.undo?.type==='document')local.undo=advanceCheckpoint(local.undo);
    const currentSnapshot=app.trainingSessionSnapshot();
    if(currentSnapshot===saveSnapshot&&!app.trainingResultsChangedDuringSave(saveDocument)){
      const settled=app.settleTrainingLocalDraft(advanceCheckpoint);
      if(settled.ok){app.setTrainingLocalStatus('Séance enregistrée sur le cloud','cloud');app.refreshTrainingLocalHome()}
      app.setTrainingCloudStatus('saved');
    }else{
      // Des modifications sont arrivées pendant la RPC : on conserve le brouillon et on
      // reprogramme l'envoi des nouvelles modifications (le snapshot initial est enregistré).
      app.persistTrainingLocalDraft({checkpointReason:'Modifications pendant l’enregistrement',scheduleCloud:false,advanceCheckpoint});
      app.setTrainingCloudStatus('pending');
      app.scheduleTrainingCloudSave();
    }
    if(!sessionId)app.refreshTrainingAttendancePoll?.();
    if(!sessionId||transferring||results.length)void app.refreshTrainingGroupTransferStatus();
    return result;
  }catch(e){
    app.persistTrainingLocalDraft({scheduleCloud:false});
    if(e?.code==='40001'){
      app.registerTrainingCloudConflict(null,{resultConflict:true});
      if(!autosave)app.showTrainingSaveConflict(null);
      return;
    }
    const leaseLost=e?.code==='55000'||/Bail d.edition|verrou/i.test(e?.message||'');
    const message=e?.message||String(e);
    if(leaseLost&&existingSessionId)await app.loseTrainingSessionLease();
    else if(!existingSessionId&&app.trainingLeaseState.status==='pending')app.setTrainingLeaseStatus('idle');
    if(!autosave)app.trainingStatus(message,true);
    if(!leaseLost)app.registerTrainingCloudError(autosave?null:message);
    app.handleError('saveTrainingSession',e);
  }
  finally{app.trainingSaveInFlight=false;app.applyTrainingLeaseControls()}
};

// « Terminer l'édition » : tente d'abord de synchroniser, puis ferme l'éditeur en
// libérant le bail uniquement après la fin de la sauvegarde. Si la synchronisation
// est impossible, aucune réussite n'est annoncée : le brouillon local est conservé
// et le coach choisit explicitement de rester ou de partir.
app.finishTrainingEditing = async function finishTrainingEditing(){
  if(app.trainingLocalState.groupTransition){
    app.trainingStatus('Attends le chargement du groupe avant de terminer.',true);
    return;
  }
  const box=app.$('#trainingSession');
  if(!box||box.classList.contains('hidden'))return app.openTrainingModule();
  // Observateur en lecture seule : simple retour, aucun envoi ni attente de bail.
  if(app.trainingState.currentSessionId&&app.trainingLeaseState.status==='readonly')return app.openTrainingModule();
  app.captureTrainingResultDraft();
  app.captureTrainingPlan();
  app.syncPlanStatExercises();
  // Annule la minuterie de debounce : toute sauvegarde attendue part sans délai.
  app.stopTrainingCloudTimers();
  try{
    if(app.trainingAttendanceInitializing)await app.trainingAttendanceInitializing;
    if(app.trainingSaveInFlight){
      // Une sauvegarde est déjà en cours : on attend sa fin sans en lancer une autre.
      await app.trainingSavePromise;
    }else if(app.trainingSessionIsDirty()&&app.trainingSessionIsSavable()&&app.trainingLeaseCanMutate()){
      await app.saveTrainingSession({autosave:true});
    }
    // Des modifications ont pu arriver pendant la requête : on réévalue ensuite.
    if(!app.trainingSessionIsDirty())return app.openTrainingModule();
  }catch(error){
    app.handleError('finishTrainingEditing',error);
  }
  const recovery=app.$('#trainingRecoveryPopup');
  if(app.trainingLocalState.conflict||(recovery&&!recovery.classList.contains('hidden')))return;
  const leave=await app.confirmTrainingSessionLeave();
  if(!leave)return;
  await app.releaseTrainingSessionLease();
  return app.openTrainingModule();
};
// The historical UI had a handler pointing to an absent function. Reuse the
// existing group-scoped read contracts rather than introduce SQL or a new RPC.
app.openTrainingHistory = async () => {
  const groupId=app.$('#historyGroup').value||app.groupState.groups[0]?.id||'';
  await app.fetchTrainingPlayers(groupId);
  app.$('#historyGroup').value=groupId;
  app.hideMainModules();
  app.$('#trainingHistory').classList.remove('hidden');
  app.$('#historyPlayer').value='';
  app.$('#historySummary').textContent='';
  app.$('#historyResults').innerHTML='';
};

app.loadPlayerHistory = async playerId => {
  const groupId=app.$('#historyGroup').value;
  const summary=app.$('#historySummary'),box=app.$('#historyResults');
  summary.textContent='';box.innerHTML='';
  if(!playerId)return;
  if(!groupId||!app.groupState.groups.some(g=>g.id===groupId))throw new Error('Choisis un groupe entraîneur.');
  const player=app.trainingState.players.find(p=>p.id===playerId);
  if(!player)throw new Error('Ce joueur ne fait pas partie du groupe sélectionné.');
  summary.textContent='Chargement…';
  const sessions=await app.services.trainingSessions(groupId);
  const rows=await app.services.trainingResults(sessions.map(s=>s.id));
  // Do not apply a late response after a change of player or group.
  if(app.$('#historyPlayer').value!==playerId||app.$('#historyGroup').value!==groupId)return;
  const present=new Set(rows.attendance.filter(r=>r.player_id===playerId&&r.present).map(r=>r.session_id));
  const results=rows.results.filter(r=>r.player_id===playerId);
  summary.textContent=`${player.display_name} · ${present.size} présence${present.size===1?'':'s'} · ${results.length} résultat${results.length===1?'':'s'}`;
  const exercises=new Map(rows.sessionExercises.filter(row=>row.exercise).map(row=>[row.exercise_id,row.exercise]));
  const entries=[...sessions].reverse().filter(s=>present.has(s.id)||results.some(r=>r.session_id===s.id));
  if(!entries.length){box.textContent='Aucune séance enregistrée pour ce joueur.';return}
  box.innerHTML=entries.map(session=>{
    const body=results.filter(r=>r.session_id===session.id).map(r=>{
      const exercise=exercises.get(r.exercise_id);
      const counts=exercise?.measurement_type==='success_attempts'||r.attempts!=null||r.successes!=null||r.direct_faults!=null;
      const value=counts?`${r.successes??'—'} / ${r.attempts??'—'} · Fautes directes ${r.direct_faults??'—'}`:r.numeric_value??'—';
      return `<div class="historyItem"><strong>${app.escapeHtml(exercise?.name||'Exercice historique')}</strong><div>${app.escapeHtml(value)}</div>${r.note?`<div class="small">${app.escapeHtml(r.note)}</div>`:''}</div>`;
    }).join('');
    return `<section class="historyItem"><strong>${app.escapeHtml(app.formatDateShort(session.trained_on))} · ${app.escapeHtml(session.theme||session.label||'Entraînement')}</strong>${body||'<div class="small">Présent, sans résultat individuel enregistré.</div>'}</section>`;
  }).join('');
};
})(window.KinballCoach.app);

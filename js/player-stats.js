const SUPABASE_URL='https://chrbzchthloxowlzdvpe.supabase.co';
const SUPABASE_KEY='sb_publishable_4pQGJ5DSzMRBuHLrAUb30g_MGZVYvEY';
const db=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const params=new URLSearchParams(location.search);

function sameOriginReferrer(){
  try{return document.referrer && new URL(document.referrer).origin===location.origin}catch{return false}
}
function referrerFile(){
  try{return new URL(document.referrer).pathname.split('/').pop()||'index.html'}catch{return ''}
}
function returnToIndexWithoutReload(){
  if(sameOriginReferrer() && (referrerFile()==='index.html' || referrerFile()==='')){
    history.back();
    return;
  }
  location.href='index.html#player-home';
}


const state={user:null,accesses:[],matchStatsGroups:[],groupId:null,playerId:null,playerName:'',groupName:'',isCoach:false,matches:[],selected:[],scope:'all',restartLocation:'all',request:0,trainingData:null,trainingExercises:[],trainingFilter:'all',trainingExercise:null,personalEditing:null,personalEditingOriginal:null,personalBusy:false,personalRequestId:null,personalFormOpen:false,personalDraft:null,personalRenderedExercise:null};

function err(e){return e?.message||String(e)||'Erreur'}
function formatDateShort(v){if(!v)return'';try{return new Date(v+'T12:00:00').toLocaleDateString('fr-FR',{day:'2-digit',month:'2-digit',year:'2-digit'})}catch{return String(v)}}
function num(v){const n=Number(v);return Number.isFinite(n)?n:null}
function signed(v){const n=num(v);if(n==null)return'—';const x=Math.round(n*10)/10;return`${x>0?'+':''}${x.toFixed(1).replace('.',',')}`}
function pct(v){const n=num(v);if(n==null)return'—';return`${(Math.round(n*10)/10).toFixed(1).replace('.',',')} %`}
function impactClass(v){const n=num(v)||0;return n>.05?'positive':n<-.05?'negative':'neutral'}
function reliability(n){n=Number(n)||0;if(n<5)return{cls:'low',label:'Très faible'};if(n<=15)return{cls:'limited',label:'Limité'};return{cls:'ok',label:''}}
function scopeLabel(s){return s==='center'?'Jeu au centre':s==='restart_center'?'Remise en jeu · centre':s==='restart_line'?'Remise en jeu · ligne':s==='restart_corner'?'Remise en jeu · coin':s==='restart'?'Remise en jeu · toutes':'Cumulé'}
function contextLabel(c){return({game_center:'Jeu au centre',restart_center:'Remise · centre',restart_line:'Remise · ligne',restart_corner:'Remise · coin'})[c]||c}
function effectiveScope(){if(state.scope!=='restart')return state.scope||'all';const l=state.restartLocation||'all';return l==='center'?'restart_center':l==='line'?'restart_line':l==='corner'?'restart_corner':'restart'}

function takeaways(x,n){
  n=Number(n)||0;const creation=num(x?.creation100),safety=num(x?.safety100),items=[];
  if(n<5){items.push('Le volume est trop faible pour interpréter Création et Sécurité comme un niveau établi.');items.push('Le principal objectif pour l’instant est d’accumuler davantage d’actions analysées.')}
  else{
    if(n<=15)items.push('Le volume donne une première tendance seulement : quelques actions peuvent encore modifier nettement les scores.');
    const describe=(value,positive,neutral,negative)=>value==null?null:value>=3?positive:value<=-3?negative:neutral;
    const c=describe(creation,'Tu marques plus de points que ce que le référentiel prévoit pour les situations que tu as jouées.','Ton nombre de points marqués est proche de ce que le référentiel prévoit pour les situations que tu as jouées.','Tu marques moins de points que ce que le référentiel prévoit pour les situations que tu as jouées.');
    const s=describe(safety,'Ta sécurité offensive est au-dessus du référentiel : tu fais moins de fautes qu’attendu.','Ta sécurité offensive est proche du référentiel sur la sélection actuelle.','La réduction des fautes ressort comme un axe de travail sur la sélection actuelle.');
    if(c)items.push(c);if(s)items.push(s)
  }
  return`<div class="takeaways"><h4>À retenir</h4>${items.slice(0,3).map(t=>`<div class="takeaway"><span class="takeawayDot"></span><span>${esc(t)}</span></div>`).join('')}</div>`
}
function warning(n){n=Number(n)||0;if(n<5)return`<div class="warning critical"><strong>⚠ Très faible volume (N = ${n}).</strong> Ces scores peuvent varier fortement avec une seule action et ne doivent pas être interprétés comme un niveau établi.</div>`;if(n<=15)return`<div class="warning"><strong>⚠ Volume encore limité (N = ${n}).</strong> Les scores donnent une première tendance mais restent sensibles à quelques actions.</div>`;return''}
function detailsHtml(details){
  const map=Object.fromEntries((details||[]).map(d=>[d.context,d])),contexts=['game_center','restart_center','restart_line','restart_corner'];
  return`<details open><summary>Détail par situation</summary><div class="small" style="margin:0 0 8px">Jeu au centre et remises en jeu séparés. Le référentiel est indiqué sous tes taux.</div><div class="tableWrap"><table class="table"><thead><tr><th>Situation</th><th>N</th><th>% points</th><th>% fautes</th><th>Création /100</th><th>Sécurité /100</th></tr></thead><tbody>${contexts.map(c=>{const d=map[c]||{},n=Number(d.n)||0;return`<tr><td>${esc(contextLabel(c))}</td><td>${n}</td><td>${n?`<div>${pct(d.point_rate)}</div><div class="small">Réf. ${pct(d.expected_point_rate)}</div>`:'—'}</td><td>${n?`<div>${pct(d.fault_rate)}</div><div class="small">Réf. ${pct(d.expected_fault_rate)}</div>`:'—'}</td><td class="${impactClass(d.creation100)}">${n?signed(d.creation100):'—'}</td><td class="${impactClass(d.safety100)}">${n?signed(d.safety100):'—'}</td></tr>`}).join('')}</tbody></table></div></details>`
}
function sheet(data,allDetails){
  const x=data?.metrics||{},avg=data?.group_average||{},n=Number(x.n)||0,ref=data?.reference_version||'référence active',rel=reliability(n);
  return`<div class="sheet"><div class="sheetHeader"><div><div class="analysisSubtle">${esc(scopeLabel(effectiveScope()))}</div><h3>${esc(data.player_name||'')}</h3></div></div>${data?.is_test_mirror?`<div class="testNotice">Profil de test : les statistiques affichées sont une copie de celles de ${esc(data.stats_source_player_name||'un joueur source')} afin de tester un profil complet.</div>`:''}<div class="counts"><div class="count"><span>Nombre de frappes</span><strong>${n}</strong>${rel.label?`<span class="reliability">${esc(rel.label)}</span>`:''}</div><div class="count"><span>Points marqués</span><strong>${Number(x.points)||0}</strong></div><div class="count"><span>Fautes</span><strong>${Number(x.faults)||0}</strong></div></div>${warning(n)}${takeaways(x,n)}<div class="mainMetrics"><div class="metric"><span>Création /100</span><strong class="${impactClass(x.creation100)}">${n?signed(x.creation100):'—'}</strong><small>Moyenne groupe ${signed(avg.creation100)}</small></div><div class="metric"><span>Sécurité /100</span><strong class="${impactClass(x.safety100)}">${n?signed(x.safety100):'—'}</strong><small>Moyenne groupe ${signed(avg.safety100)}</small></div></div><div class="secondaryMetrics"><div class="secondary"><span>% points</span><strong>${n?pct(x.point_rate):'—'}</strong><small>${Number(x.points)||0} point${Number(x.points)===1?'':'s'} marqué${Number(x.points)===1?'':'s'} · Référentiel ${pct(x.expected_point_rate)} · Moyenne groupe ${pct(avg.point_rate)}</small></div><div class="secondary"><span>% fautes</span><strong>${n?pct(x.fault_rate):'—'}</strong><small>${Number(x.faults)||0} faute${Number(x.faults)===1?'':'s'} · Référentiel ${pct(x.expected_fault_rate)} · Moyenne groupe ${pct(avg.fault_rate)}</small></div></div><div class="small benchmark">La moyenne du groupe est calculée sans afficher les résultats des autres joueurs. Elle sert uniquement de repère collectif.</div><details open><summary>Comprendre le référentiel et les scores</summary><div class="explain"><p><strong>Le référentiel</strong> (${esc(ref)}) est construit à partir des attaques de la compétition de référence sélectionnées par le staff. Les données Hommes et Femmes sont séparées, ainsi que les différents contextes d’attaque.</p><div class="formula"><strong>Création /100</strong> : nombre de points produits en plus ou en moins sur 100 attaques par rapport au nombre attendu.</div><div class="formula"><strong>Sécurité /100</strong> : nombre de fautes évitées ou ajoutées sur 100 attaques par rapport au nombre attendu.</div><p>Un score de 0 correspond au niveau attendu du référentiel pour les situations réellement jouées. Positif = au-dessus du référentiel ; négatif = en dessous.</p><p>Le volume reste important : N &lt; 5 est trop faible pour conclure ; entre 5 et 15, le score donne surtout une tendance ; au-delà de 15 il devient plus stable.</p></div></details>${detailsHtml(allDetails||data.details||[])}</div>`
}

function opponentHtml(rows){
  const data=rows||[];
  if(!data.length){
    return `<div class="opponentBlock"><h4>Performance par adversaire</h4><div class="small">Aucune attaque exploitable avec adversaire renseigné sur la sélection actuelle.</div></div>`;
  }
  const body=data.map((r,idx)=>{
    const matches=Array.isArray(r.matches)?r.matches:[];
    const expandable=matches.length>1;
    const parent=`<tr class="opponentParentRow">
      <td>
        ${expandable
          ?`<div class="opponentToggle" data-opponent-toggle="${idx}"><span class="chev">▶</span><strong>${esc(r.opponent_name||'Adversaire')}</strong><span class="small">${matches.length} matchs</span></div>`
          :`<strong>${esc(r.opponent_name||'Adversaire')}</strong>`}
      </td>
      <td>${Number(r.n)||0}</td>
      <td>${Number(r.points)||0}</td>
      <td>${Number(r.faults)||0}</td>
      <td>${Number(r.defended)||0}</td>
      <td>${pct(r.point_rate)}</td>
      <td>${pct(r.fault_rate)}</td>
      <td class="${impactClass(r.creation100)}">${signed(r.creation100)}</td>
      <td class="${impactClass(r.safety100)}">${signed(r.safety100)}</td>
    </tr>`;
    const children=expandable?matches.map(mm=>`<tr class="opponentMatchRow hidden" data-opponent-child="${idx}">
      <td class="opponentMatchLabel">
        <strong>${esc(mm.match_label||'Match')}</strong>
        <span class="opponentMatchMeta">${esc(formatDateShort(mm.played_on)||'')}${mm.competition?' · '+esc(mm.competition):''}</span>
      </td>
      <td>${Number(mm.n)||0}</td>
      <td>${Number(mm.points)||0}</td>
      <td>${Number(mm.faults)||0}</td>
      <td>${Number(mm.defended)||0}</td>
      <td>${pct(mm.point_rate)}</td>
      <td>${pct(mm.fault_rate)}</td>
      <td class="${impactClass(mm.creation100)}">${signed(mm.creation100)}</td>
      <td class="${impactClass(mm.safety100)}">${signed(mm.safety100)}</td>
    </tr>`).join(''):'';
    return parent+children;
  }).join('');
  return `<div class="opponentBlock">
    <h4>Performance par adversaire</h4>
    <div class="small opponentIntro">Les mêmes filtres de matchs et de contexte s’appliquent. Quand un adversaire a été rencontré plusieurs fois, clique sur son nom pour afficher le détail de chaque match.</div>
    <div class="tableWrap"><table class="table">
      <thead><tr>
        <th>Adversaire</th><th>N</th><th>Points</th><th>Fautes</th><th>Défendus</th>
        <th>% points</th><th>% fautes</th><th>Création /100</th><th>Sécurité /100</th>
      </tr></thead>
      <tbody>${body}</tbody>
    </table></div>
  </div>`;
}
function bindOpponentBreakdowns(){
  document.querySelectorAll('[data-opponent-toggle]').forEach(el=>{
    el.onclick=()=>{
      const id=el.dataset.opponentToggle;
      const rows=document.querySelectorAll(`[data-opponent-child="${CSS.escape(id)}"]`);
      const opening=[...rows].some(r=>r.classList.contains('hidden'));
      rows.forEach(r=>r.classList.toggle('hidden',!opening));
      el.classList.toggle('open',opening);
    };
  });
}

function renderMatches(){
  const selected=new Set(state.selected||[]),box=$('#matches');
  box.innerHTML=(state.matches||[]).map(m=>`<label class="matchItem ${selected.has(m.id)?'checked':''}"><input type="checkbox" data-match="${esc(m.id)}" ${selected.has(m.id)?'checked':''}><span><strong>${esc(m.label||'Match')}</strong><span class="small">${esc(formatDateShort(m.played_on)||'Date ?')}${m.competition?' · '+esc(m.competition):''}</span></span></label>`).join('');
  $('#selectionStatus').textContent=`${selected.size} match${selected.size>1?'s':''} sélectionné${selected.size>1?'s':''}`;
  box.querySelectorAll('[data-match]').forEach(i=>i.onchange=()=>{const s=new Set(state.selected);i.checked?s.add(i.dataset.match):s.delete(i.dataset.match);state.selected=[...s];renderMatches();render().catch(showError)})
}
function args(ids,scope){return{p_group_id:state.groupId,p_match_ids:ids,p_scope:scope,p_player_id:state.isCoach?state.playerId:null}}
async function render(){
  const token=++state.request;
  const box=$('#content'),ids=state.selected||[];
  if(!ids.length){box.innerHTML='<div class="statsEmpty">Sélectionne au moins un match.</div>';return}
  box.innerHTML='<div class="statsEmpty">Calcul de tes statistiques…</div>';
  try{
    const scope=effectiveScope();
    const metricCalls=[
      db.rpc('get_player_portal_metrics',args(ids,scope)),
      db.rpc('get_player_portal_opponent_metrics',args(ids,scope))
    ];
    if(scope!=='all')metricCalls.push(db.rpc('get_player_portal_metrics',args(ids,'all')));
    const results=await Promise.all(metricCalls);
    if(token!==state.request)return;
    results.forEach(r=>{if(r.error)throw r.error});
    const data=results[0].data||{};
    const opponents=results[1].data||[];
    const details=(scope!=='all'?(results[2]?.data||data):data).details||[];
    box.innerHTML=sheet(data,details)+opponentHtml(opponents);bindOpponentBreakdowns();
  }catch(error){if(token===state.request)showError(error)}
}
function showError(e){console.error(e);$('#content').innerHTML=`<div class="statsEmpty error">${esc(err(e))}</div>`}

const view=params.get('view');
const matchView=view==='match',trainingView=view==='training';
function metric(label,value,sample=''){
  return `<div class="metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(sample)}</small></div>`;
}

function trainingRate(rows,key,label){
  let total=null,events=0,attempts=0;
  for(const row of rows){
    if(row[key]==null)continue;
    total=(total??0)+Number(row[key]);
    if(row.attempts>0){
      attempts+=Number(row.attempts);
      events+=Number(row[key]);
    }
  }
  const sample=attempts?`${events} sur ${attempts} tentative${attempts>1?'s':''}`:'Taux indisponible';
  const display=attempts?`${(100*events/attempts).toLocaleString('fr-FR',{maximumFractionDigits:1})} %`:'—';
  return metric(label,display,total===events&&attempts?sample:`Total · ${total??'—'} · ${sample}`);
}

function localDateValue(date=new Date()){
  const y=date.getFullYear(),m=String(date.getMonth()+1).padStart(2,'0'),d=String(date.getDate()).padStart(2,'0');
  return `${y}-${m}-${d}`;
}
function newRequestId(){
  const c=typeof crypto!=='undefined'?crypto:(window.crypto||null);
  if(c&&typeof c.randomUUID==='function')return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,ch=>{
    const n=Math.floor(Math.random()*16),v=ch==='x'?n:(n&3|8);
    return v.toString(16);
  });
}
function confirmAction(message){
  if(typeof window!=='undefined'&&typeof window.confirm==='function')return window.confirm(message);
  if(typeof confirm==='function')return confirm(message);
  return false;
}
function personalCountsError(successes,attempts,directFaults){
  const values=[successes,attempts,directFaults].map(value=>value==null||value===''?null:Number(value));
  if(values.some(value=>value!==null&&(!Number.isInteger(value)||value<0||value>2147483647))){
    return 'Saisis des nombres entiers positifs ou nuls.';
  }
  const [successCount,attemptCount,faultCount]=values;
  if(attemptCount!==null&&(successCount??0)+(faultCount??0)>attemptCount){
    return 'Les réussites et les fautes directes ne peuvent pas dépasser les tentatives.';
  }
  return '';
}
function trainingMeasurementLabel(type){
  return ({success_attempts:'Réussites / tentatives',count:'Nombre',time_seconds:'Temps (s)',distance:'Distance',score:'Score',rating_5:'Note / 5',rating_10:'Note / 10'})[type]||'Valeur';
}
function normalizedVariant(value){return String(value??'').trim()}
function trainingPercent(value){
  const n=Number(value);
  if(value==null||!Number.isFinite(n))return'—';
  return `${(Math.round(n*10)/10).toLocaleString('fr-FR',{maximumFractionDigits:1})} %`;
}
function trainingAggregateRate(rows){
  let successes=0,attempts=0;
  for(const row of rows){
    if(row.measurement_type!=='success_attempts')continue;
    if(row.successes==null||!(Number(row.attempts)>0))continue;
    successes+=Number(row.successes);
    attempts+=Number(row.attempts);
  }
  if(!attempts)return null;
  return {rate:100*successes/attempts,sample:`${successes} sur ${attempts} tentative${attempts>1?'s':''}`};
}
function trainingRows(data){
  const official=(Array.isArray(data?.results)?data.results:[]).map(row=>({
    ...row,
    source:row.source==='personal'?'personal':'group',
    variant:normalizedVariant(row.variant)
  }));
  const personal=(Array.isArray(data?.personal_results)?data.personal_results:[]).map(row=>({
    ...row,
    source:'personal',
    variant:normalizedVariant(row.variant),
    declared_by_player:true
  }));
  return [...official,...personal];
}
function trainingExercises(data,rows){
  const map=new Map();
  for(const exercise of Array.isArray(data?.exercises)?data.exercises:[]){
    if(!exercise?.id)continue;
    map.set(exercise.id,{id:exercise.id,name:exercise.name||'Exercice',measurement_type:exercise.measurement_type||'success_attempts'});
  }
  for(const row of rows){
    if(!row?.exercise_id||map.has(row.exercise_id))continue;
    map.set(row.exercise_id,{id:row.exercise_id,name:row.exercise_name||'Exercice',measurement_type:row.measurement_type||'success_attempts'});
  }
  return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name,'fr'));
}
function groupTrainingRows(rows){
  const groups=new Map();
  for(const row of rows){
    if(!row?.exercise_id)continue;
    const variant=normalizedVariant(row.variant);
    const key=`${row.exercise_id}\u0000${variant}`;
    if(!groups.has(key)){
      groups.set(key,{
        key,exercise_id:row.exercise_id,variant,
        label:(row.exercise_name||'Exercice')+(variant?` · ${variant}`:''),
        rows:[]
      });
    }
    groups.get(key).rows.push(row);
  }
  const list=[...groups.values()].sort((a,b)=>a.label.localeCompare(b.label,'fr'));
  for(const group of list){
    group.rows.sort((a,b)=>{
      const byDate=String(b.trained_on||'').localeCompare(String(a.trained_on||''));
      if(byDate)return byDate;
      return String(b.created_at||'').localeCompare(String(a.created_at||''));
    });
    group.optionValue=group.variant?`${group.exercise_id}|variant:${group.variant}`:group.exercise_id;
  }
  return list;
}
function trainingSourceLabel(source){
  return source==='personal'?'Entraînement personnel':'Entraînement officiel du groupe';
}
function exerciseDetails(rows,{canManage=false,isCoach=false}={}){
  const type=rows[0].measurement_type;
  const counts=type==='success_attempts';
  const suffix=({time_seconds:' s',rating_5:' / 5',rating_10:' / 10'})[type]||'';
  const value=n=>n==null?'—':Number(n).toLocaleString('fr-FR',{maximumFractionDigits:3})+suffix;
  let summary;
  if(counts){
    summary=trainingRate(rows,'successes','Réussites')+trainingRate(rows,'direct_faults','Fautes directes');
  }else{
    const values=rows.filter(r=>r.numeric_value!=null).map(r=>Number(r.numeric_value));
    summary=metric('Dernier résultat',value(rows[0].numeric_value))+
      metric('Moyenne',value(values.length?values.reduce((sum,n)=>sum+n,0)/values.length:null));
  }
  const history=rows.map(r=>{
    const result=counts?`Réussites · ${r.successes??'—'}/${r.attempts??'—'} · Fautes directes · ${r.direct_faults??'—'}`:value(r.numeric_value);
    const source=r.source==='personal'?'personal':'group';
    const declared=isCoach&&source==='personal'?' · Déclaré par le joueur':'';
    const note=r.note?`<div class="small trainingHistoryNote">${esc(r.note)}</div>`:'';
    const actions=canManage&&source==='personal'&&r.id?`<div class="trainingHistoryActions"><button type="button" data-personal-edit="${esc(r.id)}">Modifier</button><button type="button" class="dangerAction" data-personal-delete="${esc(r.id)}">Supprimer</button></div>`:'';
    return `<li class="trainingHistoryItem ${source}" data-history-source="${source}"><div class="trainingHistoryMain"><time datetime="${esc(r.trained_on)}">${esc(formatDateShort(r.trained_on))}</time><span class="trainingSourceTag">${esc(trainingSourceLabel(source))}${declared}</span><span>${esc(result)}</span>${note}</div>${actions}</li>`;
  }).join('');
  return `<div class="mainMetrics">${summary}</div>
    ${counts?'<div class="small">Chaque taux utilise les tentatives des résultats où la valeur est renseignée. Un tiret indique une donnée manquante.</div>':''}
    <h2>Historique de l’exercice</h2><ul class="trainingHistory">${history}</ul>`;
}
function autoGrowPersonalNote(el){
  if(!el||!el.style)return;
  el.style.height='auto';
  const height=Number(el.scrollHeight);
  if(Number.isFinite(height)&&height>0)el.style.height=`${Math.max(52,height+2)}px`;
}
function personalMeasurementFieldsHtml(exercise,values={}){
  if(!exercise)return'';
  if(exercise.measurement_type==='success_attempts'){
    return `<div class="miniGrid trainingCountGrid personalCountGrid">
      <div class="field"><label for="personalSuccesses">Réussites</label><input id="personalSuccesses" type="number" min="0" step="1" inputmode="numeric" value="${esc(values.successes??'')}"></div>
      <div class="field"><label for="personalAttempts">Tentatives</label><input id="personalAttempts" type="number" min="0" step="1" inputmode="numeric" value="${esc(values.attempts??'')}"></div>
      <div class="field"><label for="personalDirectFaults">Fautes directes</label><input id="personalDirectFaults" type="number" min="0" step="1" inputmode="numeric" value="${esc(values.direct_faults??'')}"></div>
    </div>`;
  }
  const max=exercise.measurement_type==='rating_5'?' max="5"':exercise.measurement_type==='rating_10'?' max="10"':'';
  return `<div class="field"><label for="personalValue">${esc(trainingMeasurementLabel(exercise.measurement_type))}</label><input id="personalValue" type="number" min="0" step="any" inputmode="decimal"${max} value="${esc(values.numeric_value??'')}"></div>`;
}
function personalFormHtml(exercises){
  const editing=state.personalEditing;
  const draft=!editing?state.personalDraft:null;
  const selectedExercise=(editing&&exercises.some(ex=>ex.id===editing.exercise_id))?editing.exercise_id:
    (draft&&exercises.some(ex=>ex.id===draft.exercise_id))?draft.exercise_id:(exercises[0]?.id||'');
  const exercise=exercises.find(ex=>ex.id===selectedExercise)||exercises[0];
  const values=editing&&editing.exercise_id===exercise?.id?editing:
    (draft&&draft.exercise_id===exercise?.id?draft:{});
  state.personalRenderedExercise=selectedExercise;
  const options=exercises.map(ex=>`<option value="${esc(ex.id)}"${ex.id===selectedExercise?' selected':''}>${esc(ex.name)}</option>`).join('');
  const variants=personalVariantOptions(selectedExercise);
  return `<section class="trainingPersonalEntry" aria-labelledby="personalResultTitle">
    <h2 id="personalResultTitle">${editing?'Modifier un résultat personnel':'Ajouter un résultat personnel'}</h2>
    <p class="small">Tes résultats personnels restent séparés des entraînements officiels du groupe et n’alimentent jamais les statistiques collectives.</p>
    <form id="personalResultForm" class="personalResultForm" novalidate>
      <div class="field"><label for="personalExercise">Exercice</label><select id="personalExercise">${options}</select></div>
      <div class="field"><label for="personalVariant">Variante (facultative)</label><input id="personalVariant" list="personalVariantOptions" type="text" maxlength="120" value="${esc((editing?.variant??draft?.variant)||'')}"><datalist id="personalVariantOptions">${variants.map(variant=>'<option value="'+esc(variant)+'"></option>').join('')}</datalist></div>
      <div class="field"><label for="personalDate">Date</label><input id="personalDate" type="date" value="${esc((editing?.trained_on??draft?.trained_on)||localDateValue())}"></div>
      <div id="personalMeasurementFields">${personalMeasurementFieldsHtml(exercise,values)}</div>
      <div class="field"><label for="personalNote">Commentaire (facultatif)</label><textarea id="personalNote" rows="2" maxlength="2000">${esc((editing?.note??draft?.note)||'')}</textarea></div>
      <div class="trainingPersonalActions">
        <button type="submit" class="primary" id="personalSubmit">${editing?'Enregistrer les modifications':'Enregistrer mon résultat'}</button>
        <button type="button" id="personalCancel">Annuler</button>
        <span class="small" id="personalStatus" role="status"></span>
      </div>
    </form>
  </section>`;
}
function qsa(selector){
  const content=$('#content');
  if(content&&typeof content.querySelectorAll==='function')return[...content.querySelectorAll(selector)];
  return typeof document.querySelectorAll==='function'?[...document.querySelectorAll(selector)]:[];
}
function bindTrainingHistoryActions(canManage){
  if(!canManage)return;
  qsa('[data-personal-edit]').forEach(button=>{
    button.onclick=()=>startEditPersonalResult(button.dataset.personalEdit);
  });
  qsa('[data-personal-delete]').forEach(button=>{
    button.onclick=()=>deletePersonalResult(button.dataset.personalDelete);
  });
}
function renderSelectedTrainingExercise(groups,optionValue){
  const group=groups.find(item=>item.optionValue===optionValue)||groups[0];
  const box=$('#trainingDetails');
  if(!box||!group)return;
  const canManage=!state.isCoach;
  box.innerHTML=exerciseDetails(group.rows,{canManage,isCoach:state.isCoach});
  bindTrainingHistoryActions(canManage);
}
function renderTraining(data){
  if(!state.personalBusy)capturePersonalDraft();
  state.trainingData=data;
  const attendance=(data.attendance||[]).filter(a=>a.present!=null);
  const present=attendance.filter(a=>a.present);
  const allRows=trainingRows(data);
  state.trainingExercises=trainingExercises(data,allRows);
  const rows=allRows.filter(row=>state.trainingFilter==='all'||row.source===state.trainingFilter);
  const groups=groupTrainingRows(rows);
  const showGroup=state.trainingFilter!=='personal';
  const presence=showGroup?(attendance.length?`${present.length}/${attendance.length}`:'—'):'—';
  const aggregate=trainingAggregateRate(rows);
  const filterButtons=[['all','Tous les résultats'],['group','Entraînements du groupe'],['personal','Entraînements personnels']]
    .map(([value,label])=>`<button type="button" class="trainingFilter${state.trainingFilter===value?' active':''}" data-training-filter="${value}" aria-pressed="${state.trainingFilter===value}">${label}</button>`).join('');
  const options=groups.map(group=>`<option value="${esc(group.optionValue)}">${esc(group.label)}</option>`).join('');
  const formHtml=!state.isCoach&&state.trainingExercises.length&&state.personalFormOpen?personalFormHtml(state.trainingExercises):'';
  $('#content').innerHTML=`<div class="sheet trainingSummary">
    <div class="trainingFilters" role="group" aria-label="Filtrer les résultats par provenance">${filterButtons}</div>
    <div class="mainMetrics">
      ${metric('Présences',presence,showGroup?'Séances avec présence renseignée':'Entraînements du groupe uniquement')}
      ${metric('Dernière présence',showGroup?formatDateShort(present[0]?.trained_on)||'—':'—',showGroup?'':'Entraînements du groupe uniquement')}
      ${metric('Résultats',String(rows.length),state.trainingFilter==='all'?'Tous les résultats':state.trainingFilter==='group'?'Entraînements du groupe':'Entraînements personnels')}
      ${metric('Taux de réussite',aggregate?trainingPercent(aggregate.rate):'—',aggregate?aggregate.sample:'Aucun résultat Réussites / tentatives')}
    </div>
    ${!state.isCoach&&state.trainingExercises.length&&!state.personalFormOpen?'<button type="button" class="primary" id="openPersonalForm">Ajouter des résultats personnels</button>':''}
    ${formHtml}
    ${groups.length?`<div class="field"><label for="trainingExercise">Exercice</label><select id="trainingExercise">${options}</select></div>
      <div id="trainingDetails" class="sheet trainingSummary"></div>`:'<div class="statsEmpty">Aucun résultat pour ce filtre.</div>'}
  </div>`;
  qsa('[data-training-filter]').forEach(button=>{
    button.onclick=()=>{
      if(state.personalBusy)return;
      if(state.trainingFilter===button.dataset.trainingFilter)return;
      state.trainingFilter=button.dataset.trainingFilter;
      state.trainingExercise=null;
      renderTraining(state.trainingData);
    };
  });
  const openForm=$('#openPersonalForm');
  if(openForm)openForm.onclick=()=>{state.personalFormOpen=true;state.personalDraft=state.personalDraft||{};renderTraining(state.trainingData);$('#personalExercise')?.focus?.()};
  const form=$('#personalResultForm');
  if(form){
    form.onsubmit=event=>{event?.preventDefault?.();return submitPersonalResult(event)};
    const exerciseSelect=$('#personalExercise');
    if(exerciseSelect){
      exerciseSelect.onchange=()=>{
        capturePersonalDraft();
        const previousExercise=state.personalRenderedExercise;
        const changedExercise=previousExercise&&previousExercise!==exerciseSelect.value;
        const nextValues={...(state.personalDraft||{}),exercise_id:exerciseSelect.value,
          ...(changedExercise?{variant:''}:{})};
        if(state.personalEditing){
          state.personalEditing={...state.personalEditing,exercise_id:exerciseSelect.value,
            ...(changedExercise?{variant:''}:{})};
        }else{
          state.personalDraft=nextValues;
        }
        const exercise=state.trainingExercises.find(ex=>ex.id===exerciseSelect.value);
        const fields=$('#personalMeasurementFields');
        if(fields)fields.innerHTML=personalMeasurementFieldsHtml(exercise,state.personalEditing||state.personalDraft||{});
        const variant=$('#personalVariant');
        if(variant&&changedExercise)variant.value='';
        const options=$('#personalVariantOptions');
        if(options)options.innerHTML=personalVariantOptions(exerciseSelect.value).map(value=>`<option value="${esc(value)}"></option>`).join('');
        state.personalRequestId=null;
      };
    }
    if(typeof form.addEventListener==='function'){
      form.addEventListener('input',()=>{if(!state.personalBusy)state.personalRequestId=null});
    }
    const note=$('#personalNote');
    if(note){
      autoGrowPersonalNote(note);
      if(typeof note.addEventListener==='function')note.addEventListener('input',()=>autoGrowPersonalNote(note));
    }
    const cancel=$('#personalCancel');
    if(cancel){
      cancel.onclick=()=>{
        closePersonalForm();
      };
    }
  }
  if(!groups.length)return;
  const select=$('#trainingExercise');
  const selected=(state.trainingExercise&&groups.some(group=>group.optionValue===state.trainingExercise))?state.trainingExercise:groups[0].optionValue;
  if(select){
    select.value=selected;
    select.onchange=()=>{
      state.trainingExercise=select.value;
      renderSelectedTrainingExercise(groups,select.value);
    };
  }
  renderSelectedTrainingExercise(groups,selected);
}
function setPersonalBusy(busy){
  const form=$('#personalResultForm');
  if(!form)return;
  const controls=typeof form.querySelectorAll==='function'?[...form.querySelectorAll('input,select,textarea,button')]:[];
  controls.forEach(control=>{control.disabled=busy});
  const submit=$('#personalSubmit');
  if(submit)submit.disabled=busy;
  const cancel=$('#personalCancel');
  if(cancel)cancel.disabled=busy;
  qsa('[data-training-filter],#trainingExercise').forEach(control=>{control.disabled=busy});
}
function setPersonalStatus(message){
  const status=$('#personalStatus');
  if(status)status.textContent=message;
}
function capturePersonalDraft(){
  if(state.personalBusy||!$('#personalResultForm'))return;
  const exerciseId=$('#personalExercise')?.value;
  if(!exerciseId)return;
  const counts=state.trainingExercises.find(ex=>ex.id===exerciseId)?.measurement_type==='success_attempts';
  const values={
    exercise_id:exerciseId,
    variant:$('#personalVariant')?.value||'',
    trained_on:$('#personalDate')?.value||localDateValue(),
    note:$('#personalNote')?.value||'',
    ...(counts?{
      successes:$('#personalSuccesses')?.value||'',
      attempts:$('#personalAttempts')?.value||'',
      direct_faults:$('#personalDirectFaults')?.value||''
    }:{numeric_value:$('#personalValue')?.value||''})
  };
  if(state.personalEditing)state.personalEditing={...state.personalEditing,...values};
  else state.personalDraft=values;
}
function personalVariantOptions(exerciseId){
  return [...new Set(trainingRows(state.trainingData||{}).filter(row=>row.exercise_id===exerciseId)
    .map(row=>normalizedVariant(row.variant)).filter(Boolean))];
}
function personalFormDirty(){
  capturePersonalDraft();
  if(state.personalEditing){
    const current=state.personalEditing,original=state.personalEditingOriginal||{};
    return ['exercise_id','trained_on','variant','successes','attempts','direct_faults','numeric_value','note']
      .some(key=>String(current[key]??'')!==String(original[key]??''));
  }
  const draft=state.personalDraft;
  if(!draft)return false;
  return ['variant','note','successes','attempts','direct_faults','numeric_value']
    .some(key=>String(draft[key]??'')!=='')
    || (draft.trained_on&&draft.trained_on!==localDateValue());
}
function closePersonalForm(){
  if(state.personalBusy)return;
  if(personalFormDirty()&&!confirmAction('Des saisies personnelles ne sont pas enregistrées. Fermer le formulaire ?'))return;
  state.personalEditing=null;
  state.personalEditingOriginal=null;
  state.personalRequestId=null;
  state.personalDraft=null;
  state.personalRenderedExercise=null;
  state.personalFormOpen=false;
  renderTraining(state.trainingData);
}
function upsertPersonalResult(saved){
  if(!saved?.id||!state.trainingData)return;
  const list=Array.isArray(state.trainingData.personal_results)?state.trainingData.personal_results:(state.trainingData.personal_results=[]);
  const row={...saved,source:'personal',declared_by_player:true,variant:normalizedVariant(saved.variant)};
  const index=list.findIndex(item=>item.id===row.id);
  if(index>=0)list[index]={...list[index],...row};
  else list.unshift(row);
  state.trainingExercise=row.exercise_id?(row.variant?`${row.exercise_id}|variant:${row.variant}`:row.exercise_id):state.trainingExercise;
}
function startEditPersonalResult(id){
  if(state.isCoach||state.personalBusy)return;
  const row=(state.trainingData?.personal_results||[]).find(item=>item.id===id);
  if(!row)return;
  state.personalEditing={...row};
  state.personalEditingOriginal={...row};
  state.personalFormOpen=true;
  state.personalDraft=null;
  state.personalRequestId=null;
  renderTraining(state.trainingData);
  const form=$('#personalResultForm');
  if(form&&typeof form.scrollIntoView==='function')form.scrollIntoView({block:'start'});
  const exercise=$('#personalExercise');
  if(exercise&&typeof exercise.focus==='function')exercise.focus();
}
async function submitPersonalResult(event){
  event?.preventDefault?.();
  if(state.personalBusy)return;
  const form=$('#personalResultForm');
  if(!form)return;
  const exerciseId=$('#personalExercise')?.value||'';
  const exercise=state.trainingExercises.find(item=>item.id===exerciseId);
  if(!exercise){setPersonalStatus('Choisis un exercice.');return}
  const date=$('#personalDate')?.value||'';
  if(!date){setPersonalStatus('Choisis une date.');return}
  const variant=$('#personalVariant')?.value||'';
  const note=$('#personalNote')?.value||'';
  const counts=exercise.measurement_type==='success_attempts';
  let successes=null,attempts=null,directFaults=null,numericValue=null;
  if(counts){
    const successesRaw=$('#personalSuccesses')?.value??'';
    const attemptsRaw=$('#personalAttempts')?.value??'';
    const faultsRaw=$('#personalDirectFaults')?.value??'';
    const issue=personalCountsError(successesRaw,attemptsRaw,faultsRaw);
    if(issue){setPersonalStatus(issue);return}
    if(successesRaw===''&&attemptsRaw===''&&faultsRaw===''){setPersonalStatus('Saisis au moins une valeur.');return}
    successes=successesRaw===''?null:Number(successesRaw);
    attempts=attemptsRaw===''?null:Number(attemptsRaw);
    directFaults=faultsRaw===''?null:Number(faultsRaw);
  }else{
    const raw=$('#personalValue')?.value??'';
    if(raw===''){setPersonalStatus('Saisis une valeur.');return}
    numericValue=Number(raw);
    if(!Number.isFinite(numericValue)||numericValue<0){setPersonalStatus('Saisis une valeur positive ou nulle.');return}
    if(exercise.measurement_type==='rating_5'&&numericValue>5||exercise.measurement_type==='rating_10'&&numericValue>10){setPersonalStatus('Valeur hors limites.');return}
  }
  const editing=state.personalEditing;
  const requestId=state.personalRequestId||(state.personalRequestId=newRequestId());
  state.personalBusy=true;
  setPersonalBusy(true);
  setPersonalStatus('Enregistrement…');
  const groupId=state.groupId;
  try{
    const {data,error}=await db.rpc('save_my_training_personal_result',{
      p_group_id:groupId,
      p_result_id:editing?.id||null,
      p_exercise_id:exerciseId,
      p_trained_on:date,
      p_variant:variant||null,
      p_successes:successes,
      p_attempts:attempts,
      p_direct_faults:directFaults,
      p_numeric_value:numericValue,
      p_note:note||null,
      p_client_request_id:requestId,
      p_expected_version:editing?.version??null
    });
    if(error)throw error;
    if(state.groupId!==groupId||state.isCoach)return;
    if(data?.status==='conflict'){
      if(data.result)upsertPersonalResult(data.result);
      state.personalEditing=null;
      state.personalEditingOriginal=null;
      state.personalRequestId=null;
      renderTraining(state.trainingData);
      setPersonalStatus('Ce résultat a été modifié ailleurs. La version à jour est affichée.');
      return;
    }
    if(data?.result)upsertPersonalResult(data.result);
    state.personalEditing=null;
    state.personalEditingOriginal=null;
    state.personalRequestId=null;
    state.personalDraft=null;
    state.personalFormOpen=true;
    renderTraining(state.trainingData);
    setPersonalStatus('Résultat personnel enregistré.');
  }catch(error){
    console.warn('[personal training result]',error);
    setPersonalStatus(err(error)||'Enregistrement impossible.');
  }finally{
    state.personalBusy=false;
    setPersonalBusy(false);
  }
}
async function deletePersonalResult(id){
  if(state.isCoach||state.personalBusy)return;
  const row=(state.trainingData?.personal_results||[]).find(item=>item.id===id);
  if(!row)return;
  if(!confirmAction('Supprimer ce résultat personnel ? Cette action est définitive.'))return;
  state.personalBusy=true;
  setPersonalBusy(true);
  setPersonalStatus('Suppression…');
  const groupId=state.groupId;
  try{
    const {data,error}=await db.rpc('delete_my_training_personal_result',{
      p_group_id:groupId,
      p_result_id:id,
      p_expected_version:row.version??null
    });
    if(error)throw error;
    if(state.groupId!==groupId||state.isCoach)return;
    if(data?.status==='conflict'){
      if(data.result)upsertPersonalResult(data.result);
      state.personalEditing=null;
      state.personalEditingOriginal=null;
      renderTraining(state.trainingData);
      setPersonalStatus('Ce résultat a été modifié ailleurs. La version à jour est affichée.');
      return;
    }
    state.trainingData.personal_results=(state.trainingData.personal_results||[]).filter(item=>item.id!==id);
    if(state.personalEditing?.id===id){
      state.personalEditing=null;
      state.personalEditingOriginal=null;
    }
    state.personalRequestId=null;
    state.personalDraft=null;
    state.personalFormOpen=false;
    renderTraining(state.trainingData);
    setPersonalStatus('Résultat personnel supprimé.');
  }catch(error){
    console.warn('[personal training result delete]',error);
    setPersonalStatus(err(error)||'Suppression impossible.');
  }finally{
    state.personalBusy=false;
    setPersonalBusy(false);
  }
}

function updateLinks(groupId,access){
  const q=new URLSearchParams({group:groupId});
  if(state.isCoach)q.set('player',state.playerId);
  const home='player-stats.html?'+q;
  $('#statsBackChoice').href=$('#statsChoiceLink').href=home;
  $('#statsBackChoice').classList.toggle('hidden',!matchView&&!trainingView);
  $('#matchStatsLink').href=home+'&view=match';
  $('#trainingStatsLink').href=home+'&view=training';
  $('#videosLink').href='videos.html?'+q;
  const canGroupStats=access?.stats_access==='group'||access?.match_stats_access===true;
  $('#teamStatsLink')?.classList.toggle('hidden',state.isCoach||!canGroupStats);
  const url=home+(matchView||trainingView?'&view='+view:'');
  history.replaceState(null,'',url);
}

async function loadGroup(groupId){
  const token=++state.request;
  state.groupId=groupId;state.scope='all';state.restartLocation='all';
  state.matches=[];state.selected=[];
  state.trainingData=null;state.trainingExercises=[];state.trainingFilter='all';
  state.trainingExercise=null;state.personalEditing=null;state.personalEditingOriginal=null;state.personalBusy=false;state.personalRequestId=null;state.personalFormOpen=false;state.personalDraft=null;state.personalRenderedExercise=null;
  const access=state.accesses.find(a=>a.group_id===groupId);
  updateLinks(groupId,access);
  $('#title').textContent=matchView?'Mes statistiques de match':trainingView?'Mes statistiques d’entraînement':'Mes statistiques';
  $('#subtitle').textContent=access?.group_name||'';
  $('#matchControls').classList.add('hidden');
  $('#matches').innerHTML='';
  $('#content').innerHTML='';
  if(!matchView&&!trainingView){
    $('#statsChoices').classList.remove('hidden');
    return;
  }
  $('#content').innerHTML='<div class="statsEmpty">Chargement…</div>';
  try{
    if(trainingView){
      const {data,error}=await db.rpc('get_player_training_stats',{p_group_id:groupId,p_player_id:state.isCoach?state.playerId:null});
      if(token!==state.request)return;
      if(error)throw error;
      $('#subtitle').textContent=[data.player_name,data.group_name].filter(Boolean).join(' · ');
      renderTraining(data);
      return;
    }
    $$('[data-scope]').forEach(b=>b.classList.toggle('active',b.dataset.scope==='all'));
    $('#restartField').classList.add('hidden');$('#restart').value='all';
    const [metricsRes,opponentsRes]=await Promise.all([
      db.rpc('get_player_portal_metrics',args(null,'all')),
      db.rpc('get_player_portal_opponent_metrics',args(null,'all'))
    ]);
    if(token!==state.request)return;
    if(metricsRes.error)throw metricsRes.error;
    if(opponentsRes.error)throw opponentsRes.error;
    const data=metricsRes.data||{};
    state.matches=data.matches||[];
    state.selected=state.matches.map(m=>m.id);
    state.playerName=data.player_name||access?.player_name||'';
    $('#subtitle').textContent=data.group_name||access?.group_name||'';
    $('#matchControls').classList.remove('hidden');
    renderMatches();
    $('#content').innerHTML=sheet(data,data.details||[])+opponentHtml(opponentsRes.data||[]);
    bindOpponentBreakdowns();
  }catch(error){if(token===state.request)showError(error)}
}
async function init(){
  const {data:{session}}=await db.auth.getSession();if(!session?.user){location.href='index.html';return}state.user=session.user;
  if(window.KinballWebPush)void window.KinballWebPush.reconcile(session.user.id,db);
  else window.addEventListener('load',()=>window.KinballWebPush?.reconcile(session.user.id,db),{once:true});
  $('#cloudText').textContent='Synchronisé';
  const requestedGroup=params.get('group'),requestedPlayer=params.get('player');
  if(requestedGroup&&requestedPlayer){
    const {data,error}=await db.from('coaching_group_coaches').select('group_id')
      .eq('group_id',requestedGroup).eq('user_id',session.user.id).maybeSingle();
    if(error)throw error;
    if(!data)throw new Error('Accès entraîneur refusé.');
    state.isCoach=true;state.groupId=requestedGroup;state.playerId=requestedPlayer;
    $('#modeLabel').textContent='Vue entraîneur';
  }
  if(!state.groupId){
    const [accessRes,matchRes]=await Promise.all([
      db.rpc('get_my_player_access'),
      Promise.resolve(db.rpc('get_my_player_match_stats_access')).catch(error=>{console.warn('[player match stats]',error);return {data:[]}})
    ]);
    if(accessRes.error)throw accessRes.error;
    if(matchRes.error)console.warn('[player match stats]',matchRes.error);
    state.matchStatsGroups=(matchRes.error?[]:matchRes.data)||[];
    const allowedGroups=new Set(state.matchStatsGroups.filter(x=>x.enabled).map(x=>x.group_id));
    state.accesses=(accessRes.data||[]).map(a=>({...a,match_stats_access:allowedGroups.has(a.group_id)}));
    if(!state.accesses.length)throw new Error("Aucun espace joueur n'est lié à ce compte.");
    const chosen=(requestedGroup&&state.accesses.find(a=>a.group_id===requestedGroup))||state.accesses[0];state.groupId=chosen.group_id;state.playerId=chosen.player_id;state.playerName=chosen.player_name||'';state.groupName=chosen.group_name||'';
    if(state.accesses.length>1){$('#groupField').classList.remove('hidden');$('#groupSelect').innerHTML=state.accesses.map(a=>`<option value="${esc(a.group_id)}">${esc(a.group_name)} · ${esc(a.player_name)}</option>`).join('');$('#groupSelect').value=state.groupId;$('#groupSelect').onchange=()=>loadGroup($('#groupSelect').value).catch(showError)}
  }
  if(state.isCoach){
    const back=`index.html?staff_group=${encodeURIComponent(state.groupId)}&staff_player=${encodeURIComponent(state.playerId)}#player-home`;
    $('#nav').innerHTML=`<a href="${esc(back)}" id="statsBackPlayer" class="ghost backNav">← Espace joueur</a><a href="index.html">Accueil entraîneur</a><a id="statsChoiceLink" class="active">Statistiques</a><a id="videosLink">Vidéos</a>`;
  }
  await loadGroup(state.groupId)
}
$('#selectAll').onclick=()=>{state.selected=state.matches.map(m=>m.id);renderMatches();render().catch(showError)};
$('#latest').onclick=()=>{state.selected=state.matches[0]?.id?[state.matches[0].id]:[];renderMatches();render().catch(showError)};
$$('[data-scope]').forEach(b=>b.onclick=()=>{state.scope=b.dataset.scope;$$('[data-scope]').forEach(x=>x.classList.toggle('active',x===b));$('#restartField').classList.toggle('hidden',state.scope!=='restart');render().catch(showError)});
$('#restart').onchange=e=>{state.restartLocation=e.target.value;render().catch(showError)};
$('#logout').onclick=async()=>{if(!confirm('Voulez-vous vraiment vous déconnecter ?'))return;if(await window.KinballWebPush?.disconnect(db,state.user?.id)===false){alert('Impossible de sécuriser la déconnexion des notifications. Réessaie.');return;}await db.auth.signOut();location.href='index.html'};
document.addEventListener('click',e=>{
  const link=e.target.closest?.('#statsHomeLink');
  if(!link)return;
  e.preventDefault();
  returnToIndexWithoutReload();
});
init().catch(showError).finally(()=>document.getElementById('startupScreen')?.remove());

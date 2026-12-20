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


const state={user:null,accesses:[],matchStatsGroups:[],groupId:null,playerId:null,playerName:'',groupName:'',isCoach:false,matches:[],selected:[],scope:'all',restartLocation:'all',request:0};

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

function exerciseDetails(rows){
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
    return `<li><time datetime="${esc(r.trained_on)}">${esc(formatDateShort(r.trained_on))}</time><span>${esc(result)}</span></li>`;
  }).join('');
  return `<div class="mainMetrics">${summary}</div>
    ${counts?'<div class="small">Chaque taux utilise les tentatives des résultats où la valeur est renseignée. Un tiret indique une donnée manquante.</div>':''}
    <h2>Historique de l’exercice</h2><ul class="trainingHistory">${history}</ul>`;
}

function renderTraining(data){
  const attendance=(data.attendance||[]).filter(a=>a.present!=null);
  const present=attendance.filter(a=>a.present);
  const exercises=new Map();
  for(const r of data.results||[]){
    if(!exercises.has(r.exercise_id))exercises.set(r.exercise_id,[]);
    exercises.get(r.exercise_id).push(r);
  }
  const choices=[...exercises.values()].sort((a,b)=>a[0].exercise_name.localeCompare(b[0].exercise_name,'fr'));
  const options=choices.map(([r])=>`<option value="${esc(r.exercise_id)}">${esc(r.exercise_name)}</option>`).join('');
  const presence=attendance.length?`${present.length}/${attendance.length}`:'—';
  $('#content').innerHTML=`<div class="sheet trainingSummary">
    <div class="mainMetrics">${metric('Présences',presence,'Séances avec présence renseignée')}
      ${metric('Dernière présence',formatDateShort(present[0]?.trained_on)||'—')}</div>
    ${choices.length?`<div class="field"><label for="trainingExercise">Exercice</label><select id="trainingExercise">${options}</select></div>
      <div id="trainingDetails" class="sheet trainingSummary"></div>`:'<div class="statsEmpty">Aucun résultat d’exercice enregistré.</div>'}
  </div>`;
  if(!choices.length)return;
  const select=$('#trainingExercise');
  select.onchange=()=>{$('#trainingDetails').innerHTML=exerciseDetails(exercises.get(select.value))};
  $('#trainingDetails').innerHTML=exerciseDetails(choices[0]);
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

// Actual Chrome, current HTML/CSS/JS, intercepted resources and simulated Supabase.
// No test request is allowed to reach the production backend or the CDN.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
let browser;
before(async()=>{
  execFileSync(process.execPath,[path.join(root,'tools/build-coaching-runtime.cjs'),'--check'],{cwd:root});
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true});
});
after(async()=>{await browser?.close()});

function installMock({staff,populated=false,attendance=null}){
  const user={id:'test-user',email:'lucas@example.test',user_metadata:{}};
  const calls=[];
  window.baseline={calls,subscriptions:0};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const respond=async(kind,name,args)=>{
    const call={kind,name,args,start:performance.now()};calls.push(call);
    const tables={
      coaching_group_coaches:[{role:'owner',group:{id:'test-group',name:'Groupe test',club:'Club test'}}],
      exercise_categories:[],exercises:[],training_sessions:[],
      workspace_members:[{workspace_id:'test-workspace',role:'owner'}],
      user_profiles:[{user_id:user.id,first_name:'Lucas'}]
    };
    if(populated)Object.assign(tables,{
      coaching_group_players:['Alice','Bob','Claire','David'].map((name,i)=>({player:{id:'p'+(i+1),display_name:name},preferred_role:'AP',stats_access:'personal'})),
      coaching_group_selections:[],coaching_group_selection_players:[],matches:[],
      match_types:[{id:'t1',name:'Test',active:true,is_native:true}],
      exercise_categories:[{id:'c1',name:'Attaque',slug:'attaque',active:true,is_native:true,is_dual_focus:false},
        {id:'c2',name:'Dual',slug:'dual',active:true,is_native:true,is_dual_focus:true},
        {id:'c3',name:'Autre',slug:'autre',active:true,is_native:true,is_dual_focus:false}],
      exercises:[{id:'ex1',name:'Précision',category_id:'c1',category:'Attaque',measurement_type:'success_attempts',active:true},
        {id:'ex2',name:'Dual',category_id:'c2',category:'Dual',measurement_type:'success_attempts',active:true,attack_instruction:'Attaquer',defense_instruction:'Défendre'}],
      training_sessions:[{id:'s1',trained_on:'2026-10-03',label:'Séance test',group_id:'test-group',group:{name:'Groupe test'}}],
      training_attendance:[{session_id:'s1',player_id:'p1',present:true}],
      training_session_exercises:[{session_id:'s1',exercise_id:'ex1',exercise:{id:'ex1',name:'Précision',category_id:'c1',measurement_type:'success_attempts'}}],
      training_results:[{session_id:'s1',exercise_id:'ex1',player_id:'p1',successes:7,attempts:10,direct_faults:0,note:'Note test'}]
    });
    const rpcs={get_my_player_access:[],get_player_message_notifications:[],get_my_video_notifications:[],is_app_admin:false,
      get_player_group_invite:{group_name:'Groupe test',players:[{player_id:'test-player',player_name:'Lucas',linked:false}]},
      claim_coaching_player_group_invite:true};
    if(populated)Object.assign(rpcs,{
      get_my_player_access:[{group_id:'test-group',group_name:'Groupe test',player_id:'p1',player_name:'Alice',stats_access:'group'}],
       get_coaching_group_player_access:[],get_player_conversation:[],get_player_objectives:[],get_player_follow_up_objectives:[],get_player_videos:[],get_my_player_match_stats_access:[],get_my_training_result_tasks:[],list_my_training_attendance_polls:[],
      get_training_statistics_dataset:{viewer_role:args?.p_view,sessions:tables.training_sessions,
        players:tables.coaching_group_players.map(row=>row.player),attendance:tables.training_attendance,
        session_exercises:tables.training_session_exercises,results:tables.training_results},
      get_player_portal_metrics:{group_name:'Groupe test',player_name:'Alice',matches:[],details:[],metrics:{n:0},group_average:{}}
    });
    if(attendance){
      rpcs.get_my_player_access=[{group_id:attendance.group,group_name:'Groupe test',player_id:'p1',player_name:'Alice'}];
      rpcs.list_my_training_attendance_polls=[{session_id:attendance.session,label:'Séance de test',trained_on:'2026-12-12',is_open:true,availability:null}];
      rpcs.answer_training_attendance_poll=null;
      if(attendance.networkError&&name==='answer_training_attendance_poll'&&args.p_availability==='absent'){
        return {data:null,error:{message:'Réseau indisponible'}};
      }
    }
    const fixtures=kind==='table'?tables:rpcs;
    if(!Object.hasOwn(fixtures,name))throw new Error(`Unexpected mock ${kind}: ${name}`);
    if(kind==='table'&&args.some(op=>['insert','update','delete','upsert'].includes(op.method)))throw new Error('Unexpected mutation');
    await wait(name==='get_my_player_access'?3000:name==='user_profiles'?700:30);
    call.end=performance.now();
    const single=kind==='table'&&args.some(op=>['single','maybeSingle'].includes(op.method));
    return {data:single?fixtures[name][0]||null:fixtures[name],error:null};
  };
  const client={
    from:name=>{
      const args=[];
      const query=new Proxy({}, {get(_,method){
        if(method==='then')return (resolve,reject)=>respond('table',name,args).then(resolve,reject);
        return (...values)=>{args.push({method,args:values});return query};
      }});
      return query;
    },
    rpc:(name,args)=>respond('rpc',name,args),
    auth:{getSession:async()=>({data:{session:staff?{user}:null}}),
      signInWithPassword:async()=>({data:{user},error:null}),
      onAuthStateChange:()=>{window.baseline.subscriptions++;return {data:{subscription:{unsubscribe(){}}}}},
      updateUser:async args=>{calls.push({kind:'auth',name:'updateUser',args});return {error:null}}}
  };
  window.supabase={createClient:()=>client};
  window.alert=message=>{throw new Error(`Unexpected alert: ${message}`)};
}

async function open(t,name,width,{staff=true,populated=false,attendance=null}={}){
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  t.after(()=>context.close());
  await context.addInitScript(installMock,{staff,populated,attendance});
  const errors=[],requests=[],traces=[];
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error')errors.push(message.text());
    if(message.text().startsWith('[startup]'))traces.push(message.text());
  });
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());requests.push(url.href);
    if(url.hostname==='cdn.jsdelivr.net'&&url.pathname.includes('@supabase/supabase-js')){
      await route.fulfill({contentType:'text/javascript',body:'/* Supabase supplied by init-script mock. */'});return;
    }
    if(url.origin!=='https://baseline.test'){
      errors.push(`External request blocked: ${url.href}`);await route.abort();return;
    }
    const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){
      errors.push(`Missing resource: ${url.pathname}`);await route.fulfill({status:404,body:'Missing resource'});return;
    }
    const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'}[path.extname(file)]||'application/octet-stream';
    await route.fulfill({contentType:type,body:fs.readFileSync(file)});
  });
  await page.goto(`https://baseline.test/${name}.html`+(attendance?`?player_group=${attendance.group}&training_poll=${attendance.session}`:''));
  return {page,errors,requests,traces};
}

for(const [name,width] of [['index',390],['training',390],['index',820],['index',1440]]){
  test(`player results: ${name} submits and displays the locked declaration at ${width}px`,{timeout:20000},async t=>{
    const {page,errors}=await open(t,name,width,{staff:false,populated:true});
    await page.waitForFunction(()=>window.baseline.subscriptions===1);
    await page.evaluate(async()=>{
      const app=window.KinballCoach.app;
      const rpc=app.db.rpc;
      const task={occurrence_id:'occ-1',session_id:'s1',trained_on:'2026-10-03',exercise_name:'Précision',measurement_type:'success_attempts',collection_state:'open'};
      app.db.rpc=async(name,args)=>{
        if(name==='get_my_training_result_tasks')return {data:[{...task}],error:null};
        if(name==='submit_my_training_result_with_direct_faults'){
          window.resultSubmitted=args;
          Object.assign(task,{successes:args.p_successes,attempts:args.p_attempts,direct_faults:args.p_direct_faults,
            note:args.p_note,declaration_id:'d1',declaration_version:(task.declaration_version??0)+1});
          return {data:{state:'saved'},error:null};
        }
        return rpc(name,args);
      };
      window.lockTrainingResult=()=>{task.collection_state='locked';return app.loadPlayerTrainingResults()};
      app.hideMainModules();
      app.$('#playerPortal').classList.remove('hidden');
      app.playerPortalState.groupId='test-group';
      await app.loadPlayerTrainingResults();
    });
    await page.getByRole('button',{name:'Saisir mes résultats'}).click();
    const result=page.locator('#playerTrainingResults');
    await result.locator('[data-player-result-successes]').fill('7');
    await result.locator('[data-player-result-attempts]').fill('10');
    await result.getByLabel('Fautes directes').fill('4');
    await result.getByRole('button',{name:'Enregistrer mes résultats'}).click();
    await result.getByText(/ne peuvent pas dépasser les tentatives/).waitFor();
    assert.equal(await page.evaluate(()=>window.resultSubmitted),undefined);
    await result.getByLabel('Fautes directes').fill('0');
    await result.locator('[data-player-result-note]').fill('Sur téléphone');
    await result.getByRole('button',{name:'Enregistrer mes résultats'}).click();
    await result.getByText(/Résultats enregistrés/).waitFor();
    const submitted=await page.evaluate(()=>window.resultSubmitted);
    assert.equal(submitted.p_occurrence_id,'occ-1');
    assert.equal(submitted.p_successes,7);
    assert.equal(submitted.p_attempts,10);
    assert.equal(submitted.p_direct_faults,0);
    assert.equal(submitted.p_note,'Sur téléphone');
    assert.equal(Object.hasOwn(submitted,'p_player_id'),false);
    await result.getByLabel('Fautes directes').fill('2');
    await result.getByRole('button',{name:'Enregistrer mes résultats'}).click();
    await result.getByText(/Résultats enregistrés/).waitFor();
    assert.equal(await page.evaluate(()=>window.resultSubmitted.p_direct_faults),2);
    assert.equal(await page.evaluate(()=>window.resultSubmitted.p_expected_version),1);
    await page.evaluate(()=>window.lockTrainingResult());
    await result.getByText('Déclaration verrouillée en lecture seule.').waitFor();
    assert.equal(await result.locator('[data-player-result-successes]').isDisabled(),true);
    assert.equal(await result.locator('[data-player-result-successes]').inputValue(),'7');
    assert.equal(await result.getByLabel('Fautes directes').inputValue(),'2');
    assert.equal(await result.getByLabel('Fautes directes').isDisabled(),true);
    assert.equal(await result.getByRole('button',{name:'Enregistrer mes résultats'}).count(),0);
    assert.deepEqual(await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth>innerWidth]),[width,false]);
    assert.deepEqual(errors,[]);
  });
}

for(const name of ['index','training']){
  for(const width of [1440,820,390]){
    test(`${name}: staff startup, viewport ${width}, secondary reads do not gate the page`,{timeout:15000},async t=>{
      const ui=await open(t,name,width);
      const {page}=ui;
      const main=name==='index'?'#appHome':'#trainingHome';
      await page.locator(main).waitFor({state:'visible'});
      await page.waitForFunction(()=>window.baseline.subscriptions===1);
      if(name==='training')await page.waitForFunction(()=>document.querySelector('#trainingSavedSeasons').textContent.includes('Aucune séance'));
      const reference=await page.evaluate(()=>({
        viewport:{width:innerWidth,height:innerHeight},
        horizontalOverflow:document.documentElement.scrollWidth>innerWidth,
        calls:window.baseline.calls,
        splash:!!document.querySelector('#startupScreen'),
        subscriptions:window.baseline.subscriptions
      }));
      assert.equal(reference.viewport.width,width);
      assert.equal(reference.horizontalOverflow,false);
      assert.equal(reference.splash,false);
      const access=reference.calls.find(call=>call.name==='get_my_player_access');
      assert.ok(access);assert.equal(access.end,undefined,'page must be useful while access RPC is still pending');
      // Observe deferred profile/admin/notification requests without waiting for access.
      await page.waitForTimeout(1200);
      assert.deepEqual(ui.errors,[]);
      assert.equal(await page.evaluate(()=>window.baseline.subscriptions),1);
      t.diagnostic(JSON.stringify({page:name,viewport:reference.viewport,traces:ui.traces,
        calls:await page.evaluate(()=>window.baseline.calls.map(c=>({kind:c.kind,name:c.name,duration:c.end?Math.round(c.end-c.start):null}))),
        resources:ui.requests.length}));
      if(process.env.KB_BASELINE_ARTIFACTS){
        await page.screenshot({path:path.join(process.env.KB_BASELINE_ARTIFACTS,`${name}-${width}.png`),fullPage:true});
      }
    });
  }
  test(`${name}: unsigned session shows login without Supabase database calls`,{timeout:15000},async t=>{
    const ui=await open(t,name,390,{staff:false});
    await ui.page.locator('#authPanel').waitFor({state:'visible'});
    await ui.page.waitForFunction(()=>window.baseline.subscriptions===1);
    assert.deepEqual(await ui.page.evaluate(()=>window.baseline.calls),[]);
    assert.deepEqual(ui.errors,[]);
  });

  test(`${name}: confirmation popup at a real 390px, cancel writes nothing`,{timeout:15000},async t=>{
    const ui=await open(t,name,390,{staff:false});
    const page=ui.page;
    await page.waitForFunction(()=>window.baseline.subscriptions===1);
    await page.evaluate(()=>{
      window.KinballCoach.app.currentUser={id:'test-user',email:'lucas@example.test',user_metadata:{}};
      history.replaceState({},'',location.pathname+'?player_group_invite=test-token&player_id=test-player');
      window.claimResult=window.KinballCoach.app.claimPlayerInviteIfPresent().then(()=>({confirmed:true}),e=>({cancelled:!!e.playerClaimCancelled}));
    });
    await page.locator('#playerClaimConfirmPopup').waitFor({state:'visible'});
    const metrics=await page.locator('#playerClaimConfirmPopup .sheet').evaluate(el=>{
      const r=el.getBoundingClientRect();
      return {width:innerWidth,left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:innerHeight};
    });
    assert.equal(metrics.width,390);
    assert.ok(metrics.left>=0&&metrics.right<=390&&metrics.top>=0&&metrics.bottom<=metrics.height);
    await page.locator('#cancelPlayerClaim').click();
    assert.deepEqual(await page.evaluate(()=>window.claimResult),{cancelled:true});
    assert.equal(await page.evaluate(()=>window.baseline.calls.some(c=>c.name==='claim_coaching_player_group_invite'||c.name==='updateUser')),false);
    assert.match(page.url(),/player_group_invite=test-token/);
    assert.deepEqual(ui.errors,[]);
  });

  test(`${name}: populated groups, match setup, settings, statistics and player portal`,{timeout:20000},async t=>{
    const ui=await open(t,name,820,{populated:true}),page=ui.page;
    await page.waitForFunction(()=>window.baseline.subscriptions===1);
    await page.evaluate(()=>window.KinballCoach.app.openMatchLibrary());
    await page.locator('#matchLibrary').waitFor({state:'visible'});
    await page.evaluate(()=>window.KinballCoach.app.openMatchModule());
    await page.locator('#setup').waitFor({state:'visible'});
    assert.equal(await page.locator('#rosterChecks input').count(),4);
    await page.evaluate(()=>window.KinballCoach.app.openGroupsModule());
    await page.waitForFunction(()=>document.querySelectorAll('#groupPlayersList .historyItem').length===4);
    await page.evaluate(()=>window.KinballCoach.app.openSettingsModule());
    await page.locator('#settingsHome').waitFor({state:'visible'});
    assert.equal(await page.locator('#categoryList .trainingCard').count(),3);
    await page.evaluate(()=>window.KinballCoach.app.openStatsModule());
    await page.locator('#statsHome').waitFor({state:'visible'});
    await page.waitForFunction(()=>Object.hasOwn(window.KinballCoach.app.statsState.exerciseMap,'ex1'));
    await page.evaluate(()=>{
      const app=window.KinballCoach.app;
      app.$('#statsExercise').value='ex1';
      app.switchStatsTab('exercise');
    });
    assert.match(await page.locator('#statsExerciseMetrics').textContent(),/Total de fautes directes0.*Taux de fautes directes0 %/);
    await page.evaluate(()=>{
      const app=window.KinballCoach.app;
      app.$('#statsPlayer').value='p1';
      app.populateStatsPlayerExercises();
      app.$('#statsPlayerExercise').value='ex1';
      app.switchStatsTab('player');
    });
    assert.match(await page.locator('#statsPlayerExerciseSummary').textContent(),/Total de fautes directes0.*Taux de fautes directes0 %/);
    await page.evaluate(()=>{
      const app=window.KinballCoach.app;
      for(const [id,date,faults] of [['s2','2026-10-04',null],['s3','2026-10-05',2]]){
        app.statsState.sessionMap[id]={id,trained_on:date};
        app.statsState.sessionExercises.push({session_id:id,exercise_id:'ex1'});
        app.statsState.results.push({session_id:id,exercise_id:'ex1',player_id:'p1',successes:6,attempts:10,direct_faults:faults});
      }
      app.renderStatsPlayer();
      app.renderStatsExercise();
    });
    for(const section of ['#statsPlayerEvolution','#statsExerciseEvolution']){
      const chart=page.locator(`${section} svg[aria-label="Évolution du taux de fautes directes"]`);
      assert.equal(await chart.locator('circle').count(),2);
      assert.equal(await chart.locator('polyline').count(),0);
    }
    assert.match(await page.locator('#statsPlayerExerciseSummary').textContent(),/Échantillon : 2 fautes \/ 20 tentatives/);
    await page.evaluate(()=>window.KinballCoach.app.openPlayerPortal([{group_id:'test-group',group_name:'Groupe test',player_id:'p1',player_name:'Alice',stats_access:'group'}]));
    await page.locator('#playerPortal').waitFor({state:'visible'});
    assert.match(await page.locator('#playerPortalHomeTitle').textContent(),/Alice/);
    await page.evaluate(()=>window.KinballCoach.app.playerPortalSetView('profile'));
    await page.locator('#playerPortalProfileView').waitFor({state:'visible'});
    assert.equal(await page.locator('#playerPortalAccountEmail').textContent(),'lucas@example.test');
    assert.deepEqual(ui.errors,[]);
    assert.equal(await page.evaluate(()=>window.baseline.calls.some(c=>c.kind==='table'&&c.args.some(op=>['insert','update','delete','upsert'].includes(op.method)))),false);
  });
}

for(const width of [1440,820,390]){
  test(`training: populated plan, draft, long notes and dual exercise at ${width}px`,{timeout:20000},async t=>{
    const ui=await open(t,'training',width,{populated:true}),page=ui.page;
    await page.waitForFunction(()=>window.KinballCoach.app.trainingState.exercises.length===2);
    await page.locator('#newTraining').click();
    await page.locator('#trainingSession').waitFor({state:'visible'});
    assert.equal(await page.locator('#trainingAttendance input:checked').count(),4);
    await page.evaluate(()=>{
      const app=window.KinballCoach.app;
      app.trainingState.planBlocks=[{...app.newPlanBlock({title:'Bloc test',duration:10,track:'court1',expanded:true}),id:'a'},
        {...app.newPlanBlock({title:'Brouillon',draft:true}),id:'b'}];
      app.renderTrainingPlan();
      app.addSessionExercise(app.trainingState.exercises.find(ex=>ex.id==='ex2'),'defense');
    });
    assert.equal(await page.locator('.trainingPlanBlock').count(),1);
    assert.equal(await page.locator('.trainingDraftCard').count(),1);
    assert.match(await page.locator('#trainingExerciseCards').textContent(),/Défendre/);
    await page.locator('.trainingExerciseHeader h3').click();
    const faults=page.getByLabel('Fautes directes').first();
    assert.equal(await faults.isVisible(),true);
    assert.equal(await faults.getAttribute('min'),'0');
    assert.equal(await faults.evaluate(el=>getComputedStyle(el.closest('.trainingCountGrid')).gridTemplateColumns.split(' ').length),width<=520?1:3);
    await page.locator('#trainingNotes').fill(Array.from({length:40},(_,i)=>`Ligne ${i} : notes longues de séance.`).join('\n'));
    await page.waitForFunction(()=>{
      const el=document.querySelector('#trainingNotes');return el.clientHeight>=el.scrollHeight-2;
    });
    assert.equal(await page.locator('#trainingNotes').evaluate(el=>getComputedStyle(el).overflowY),'hidden');
    await page.locator('#organizeTrainingPlan').click();
    await page.locator('.trainingDraftCard').click();
    await page.locator('.trainingPlanBlockOverview').click();
    assert.equal(await page.locator('.trainingDraftCard').count(),0);
    assert.equal(await page.locator('.trainingPlanBlock').count(),2);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    if(process.env.KB_BASELINE_ARTIFACTS)await page.screenshot({path:path.join(process.env.KB_BASELINE_ARTIFACTS,`training-plan-${width}.png`),fullPage:true});
    await page.evaluate(()=>window.KinballCoach.app.openTrainingHistory());
    await page.locator('#historyPlayer').selectOption('p1');
    await page.waitForFunction(()=>document.querySelector('#historyResults').textContent.includes('7 / 10'));
    assert.match(await page.locator('#historyResults').textContent(),/Fautes directes 0/);
    assert.match(await page.locator('#historySummary').textContent(),/Alice · 1 présence · 1 résultat/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(ui.errors,[]);
    if(process.env.KB_BASELINE_ARTIFACTS)await page.screenshot({path:path.join(process.env.KB_BASELINE_ARTIFACTS,`training-history-${width}.png`),fullPage:true});
  });
}

for(const width of [1440,820,390,320]){
  test(`training: single finish button stays usable in the sticky header at ${width}px`,{timeout:20000},async t=>{
    const ui=await open(t,'training',width,{populated:true}),page=ui.page;
    await page.waitForFunction(()=>window.KinballCoach.app.trainingState.exercises.length===2);
    await page.locator('#newTraining').click();
    await page.locator('#trainingSession').waitFor({state:'visible'});
    const layout=await page.evaluate(()=>{
      const finish=document.querySelector('#cancelTraining');
      const head=document.querySelector('.trainingSessionHead');
      const rect=el=>el.getBoundingClientRect();
      const finishRect=rect(finish),headRect=rect(head),style=getComputedStyle(head);
      return {
        label:finish.textContent.trim(),
        position:style.position,
        minHeight:finishRect.height,
        withinHead:finishRect.top>=headRect.top-1&&finishRect.bottom<=headRect.bottom+1,
        clipped:finish.scrollWidth>finish.clientWidth+1,
        overflow:document.documentElement.scrollWidth>innerWidth
      };
    });
    assert.equal(layout.label,'Terminer l’édition');
    assert.equal(layout.position,'sticky','the editor header stays reachable while scrolling');
    assert.ok(layout.minHeight>=44);
    assert.equal(layout.withinHead,true);
    assert.equal(layout.clipped,false);
    assert.equal(layout.overflow,false);
    assert.deepEqual(ui.errors,[]);
  });
}

for(const width of [390,820,1440]){
  test(`attendance: Discord link survives login and accepts a revised answer at ${width}px`,{timeout:20000},async t=>{
    const attendance={group:'20000000-0000-4000-8000-000000000001',session:'40000000-0000-4000-8000-000000000001'};
    const {page,errors}=await open(t,'index',width,{staff:false,populated:true,attendance});
    await page.locator('#authEmail').fill('alice@example.test');
    await page.locator('#authPassword').fill('test-password');
    await page.locator('#login').click();
    const poll=page.locator('#attendance-'+attendance.session);
    await poll.waitFor({state:'visible'});
    assert.match(page.url(),/training_poll=/);
    await poll.getByRole('button',{name:'Présent',exact:true}).click();
    await poll.locator('button[aria-pressed="true"]:text-is("Présent")').waitFor();
    await poll.getByRole('button',{name:'Incertain',exact:true}).click();
    await poll.locator('button[aria-pressed="true"]:text-is("Incertain")').waitFor();
    assert.equal(await page.evaluate(()=>innerWidth),width);
    assert.ok(await poll.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.ok(await poll.getByRole('button',{name:'Présent',exact:true}).evaluate(el=>el.getBoundingClientRect().height>=44));
    const answers=await page.evaluate(()=>window.baseline.calls.filter(call=>call.name==='answer_training_attendance_poll').map(call=>call.args));
    assert.deepEqual(answers,['present','unsure'].map(value=>({p_session:attendance.session,p_availability:value})));
    assert.deepEqual(errors,[]);
  });
}

for(const width of [390,820,1440]){
  test(`attendance: coach can plan a session with nobody checked at ${width}px`,{timeout:20000},async t=>{
    const {page,errors}=await open(t,'training',width,{populated:true});
    await page.locator('#planTraining').click();
    const poll=page.locator('#trainingPoll');
    await poll.getByRole('button',{name:'Enregistrer la séance',exact:true}).waitFor();
    assert.ok(await poll.evaluate(el=>el.open&&el.scrollWidth<=el.clientWidth));
    assert.equal(await page.evaluate(()=>innerWidth),width);
    assert.equal(await page.locator('#trainingAttendance input').count(),4);
    assert.equal(await page.locator('#trainingAttendance input:checked').count(),0);
    assert.deepEqual(errors,[]);
  });
}

test('attendance: a mobile network failure leaves the previous response selected and retry available',{timeout:20000},async t=>{
  const attendance={group:'20000000-0000-4000-8000-000000000001',session:'40000000-0000-4000-8000-000000000001',networkError:true};
  const {page,errors}=await open(t,'index',390,{populated:true,attendance});
  const poll=page.locator('#attendance-'+attendance.session);
  await poll.getByRole('button',{name:'Présent',exact:true}).click();
  await poll.locator('button[aria-pressed="true"]:text-is("Présent")').waitFor();
  await poll.getByRole('button',{name:'Absent',exact:true}).click();
  await poll.getByText('Réseau indisponible',{exact:true}).waitFor();
  assert.equal(await poll.getByRole('button',{name:'Présent',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await poll.getByRole('button',{name:'Absent',exact:true}).isEnabled(),true);
  assert.deepEqual(errors,[]);
});

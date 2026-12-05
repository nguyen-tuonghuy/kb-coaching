const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
function mock({coach, delayed=false}) {
  const rows=[{title:'Exemple de frappe',kind:'video',drive_id:'fake-video'},{title:'Dossier technique',kind:'folder',drive_id:'fake-folder'},{title:'Lien invalide',kind:'video',drive_id:'https://unsafe.test'}];
  window.referenceRequests=[];
  window.releaseReferences=null;
  window.referenceNotes=[];
  window.streamCalls=[];
  window.playerRpcs=[];
  const result=data=>({data,error:null});
  const client={
    auth:{getSession:async()=>result({session:{user:{id:'test-user'}}})},
    from(name){
      const filters={};let single=false,mutation='',values;
      const query={select(){return query},eq(key,value){filters[key]=value;return query},order(){return query},
        maybeSingle(){single=true;return query},single(){single=true;return query},
        insert(data){mutation='insert';values=data;return query},update(data){mutation='update';values=data;return query},
        delete(){mutation='delete';return query},
        then(resolve,reject){
          let data;
          if(name==='coaching_groups')data=[{id:'g1',name:'Groupe A'},{id:'g2',name:'Groupe B'}];
          else if(name==='coaching_group_coaches')data=coach&&filters.group_id==='g1'?{group_id:'g1'}:null;
          else if(name==='coaching_group_video_references'){
            const group=filters.group_id;
            if(single){data=group==='g1'?rows.find(r=>r.drive_id===filters.drive_id&&r.kind===filters.kind)||null:null}
            else{
              window.referenceRequests.push(group);
              data=group==='g1'?rows:[];
              if(delayed&&group==='g1')return new Promise(r=>window.releaseReferences=()=>r(result(data))).then(resolve,reject);
            }
          }else if(name==='coaching_group_video_reference_notes'){
            if(mutation==='insert'){
              if(!coach)throw new Error('unexpected mutation by player');
              const row={id:'note1',author_user_id:'test-user',created_at:'2026-12-05',...values};
              window.referenceNotes.push(row);data={id:row.id};
            }else if(mutation==='update'){
              Object.assign(window.referenceNotes.find(n=>n.id===filters.id),values);data={id:filters.id};
            }else if(mutation==='delete'){
              window.referenceNotes=window.referenceNotes.filter(n=>n.id!==filters.id);data={id:filters.id};
            }else data=window.referenceNotes.filter(n=>n.group_id===filters.group_id&&n.drive_id===filters.drive_id);
          }else throw new Error('unexpected table '+name);
          return Promise.resolve(result(data)).then(resolve,reject);
        }};
      return query;
    },
    rpc:async(name,args)=>{
      window.playerRpcs.push(name);
      const data={get_my_player_access:[{group_id:'g1',player_id:'p1',player_name:'Joueur A'}],get_player_video_config:[{player_id:'p1',player_name:'Joueur A'}],get_player_videos:[{id:'v1',title:'Vidéo personnelle',status:'new',drive_file_id:'personal',seen_by_me:true}],get_player_video_notes:[],get_coach_video_dashboard:[{player_id:'p1',player_name:'Joueur A',total_videos:1}]};
      if(!Object.hasOwn(data,name))throw new Error('unexpected RPC '+name);
      return result(data[name]);
    },
    functions:{invoke:async(name,args)=>{window.streamCalls.push({name,args});return result({stream_url:name==='reference-video-stream'?'https://worker.test/fixture.webm':'https://local.test/fixture.webm'})}}
  };
  window.supabase={createClient:()=>client};
  window.KinballWebPush={reconcile:async()=>{}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function open(t,file,options={}){
  const html=fs.readFileSync(path.join(root,file.split('?')[0]),'utf8');
  const dom=new JSDOM(html,{url:'https://local.test/'+file,runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const w=dom.window,ctx=dom.getInternalVMContext();
  w.structuredClone=structuredClone;
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.HTMLMediaElement.prototype.pause=()=>{};
  w.HTMLMediaElement.prototype.play=async()=>{};
  w.HTMLMediaElement.prototype.load=()=>{};
  w.HTMLCanvasElement.prototype.getContext=()=>({clearRect(){},setTransform(){},save(){},restore(){}});
  new vm.Script('('+mock.toString()+')('+JSON.stringify(options)+')').runInContext(ctx);
  for(const script of w.document.querySelectorAll('script')){
    const src=script.getAttribute('src');
    if(src&&['js/video-references.js','js/video-annotations.js'].includes(src))new vm.Script(fs.readFileSync(path.join(root,src),'utf8')).runInContext(ctx);
    if(!src&&script.textContent.includes('const SUPABASE_URL='))new vm.Script(script.textContent).runInContext(ctx);
  }
  await settle();await settle();
  return {w,$:q=>w.document.querySelector(q),evaluate:s=>new vm.Script(s).runInContext(ctx)};
}

test('joueur : chargement indépendant et lien vers le lecteur natif',async t=>{
  const {w,$,evaluate}=await open(t,'videos.html?group=g1',{delayed:true});
  assert.equal($('#startupScreen'),null);
  assert.equal($('#technicalReferences').hidden,true);
  assert.match($('#videoList').textContent,/Vidéo personnelle/);
  w.releaseReferences();await settle();
  const refs=$('#technicalReferences');
  assert.equal(refs.hidden,false);
  assert.equal(refs.querySelectorAll('li').length,2);
  assert.equal(refs.querySelector('iframe'),null);
  const native=refs.querySelector('a[href*="reference="]');
  assert.equal(native.href,'https://local.test/videos.html?group=g1&reference=fake-video');
  assert.equal(refs.querySelector('a[href*="drive.google.com/file"]').target,'_blank');
  await evaluate('openVideo("v1")');
  assert.equal(w.streamCalls[0].name,'player-drive');
});
test('coach : changement de groupe et réponse obsolète',async t=>{
  const {w,$}=await open(t,'coach-videos.html?group=g1',{coach:true,delayed:true});
  assert.match($('#playerGrid').textContent,/Joueur A/);
  const change=async group=>{$('#groupSelect').value=group;$('#groupSelect').dispatchEvent(new w.Event('change'));await settle()};
  const refs=$('#technicalReferences');
  await change('g2');w.releaseReferences();await settle();
  assert.equal(refs.hidden,true);assert.equal(refs.querySelectorAll('li').length,0);
  await change('g1');w.releaseReferences();await settle();
  assert.equal(refs.hidden,false);
  assert.ok(refs.querySelector('a[href*="reference=fake-video"]'));
  await change('g2');assert.equal(refs.querySelectorAll('li').length,0);
});
test('mode référence : aucun RPC joueur, outils du coach et repères persistés séparément',async t=>{
  const {w,$,evaluate}=await open(t,'videos.html?group=g1&reference=fake-video',{coach:true});
  assert.equal($('#playerTitle').textContent,'Exemple de frappe');
  assert.equal($('#video').src,'https://worker.test/fixture.webm');
  assert.equal(w.streamCalls[0].name,'reference-video-stream');
  assert.equal(w.playerRpcs.length,0);
  assert.equal($('#annotationModeBtn').classList.contains('hidden'),false);
  assert.equal($('#analysisSharing').classList.contains('hidden'),true);
  $('#noteText').value='Repère technique';
  await evaluate('saveNote()');
  assert.equal(w.referenceNotes.length,1);
  assert.equal(w.referenceNotes[0].drive_id,'fake-video');
  assert.match($('#noteList').textContent,/Repère technique/);
  assert.equal(w.playerRpcs.length,0);
});
test('mode référence : joueur en lecture seule, référence inaccessible refusée',async t=>{
  const {w,$,evaluate}=await open(t,'videos.html?group=g1&reference=fake-video');
  assert.equal($('#video').src,'https://worker.test/fixture.webm');
  assert.equal($('#annotationModeBtn').classList.contains('hidden'),true);
  $('#noteText').value='Non autorisé';await evaluate('saveNote()');
  assert.equal(w.referenceNotes.length,0);
  const denied=await open(t,'videos.html?group=g2&reference=fake-video');
  assert.equal(denied.w.streamCalls.length,0);
  assert.match(denied.$('#status').textContent,/accès refusé/);
});

test('Chromium : lecture native et capture annotée à 390 et 1024 px',async t=>{
  const {chromium}=require('playwright-core');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',headless:true});
  t.after(()=>browser.close());
  const film=fs.readFileSync(path.join(root,'tests/fixtures/video-annotation-portrait.webm'));
  for(const width of [390,1024]){
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
    try{
      await context.addInitScript(mock,{coach:true});
      await context.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.hostname==='worker.test'&&url.pathname==='/fixture.webm'){
          const start=Number(/^bytes=(\d+)-/.exec(route.request().headers().range||'')?.[1]||0);
          const headers={'Accept-Ranges':'bytes','Access-Control-Allow-Origin':'*'};
          if(route.request().headers().range)headers['Content-Range']='bytes '+start+'-'+(film.length-1)+'/'+film.length;
          return route.fulfill({status:headers['Content-Range']?206:200,contentType:'video/webm',headers,body:film.subarray(start)});
        }
        if(url.hostname!=='local.test'||url.pathname==='/js/pwa.js')return route.fulfill({contentType:'text/javascript',body:''});
        const target=path.join(root,url.pathname);
        return fs.existsSync(target)?route.fulfill({path:target}):route.fulfill({status:404,body:''});
      });
      const page=await context.newPage();
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto('https://local.test/coach-videos.html?group=g1');
      await page.locator('#technicalReferences summary').click();
      await page.getByRole('link',{name:/Lire \/ analyser/}).click();
      await page.waitForFunction(()=>document.querySelector('#video').readyState>=2);
      assert.equal(await page.evaluate(()=>window.innerWidth),width);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.locator('#annotationModeBtn').click();
      const overlay=page.locator('#overlay');
      await overlay.scrollIntoViewIfNeeded();
      const box=await overlay.boundingBox();
      assert.ok(box.width>0&&box.height>0);
      await page.mouse.move(box.x+box.width*.4,box.y+box.height*.4);
      await page.mouse.down();await page.mouse.move(box.x+box.width*.6,box.y+box.height*.6);await page.mouse.up();
      await page.locator('#noteText').fill('Appuis');
      await page.locator('#saveNote').click();
      await page.locator('[data-open-note="note1"]').waitFor();
      assert.match(await page.locator('#noteList .noteThumb').getAttribute('src'),/^data:image\/jpeg;base64,/);
      assert.equal(await page.evaluate(()=>window.referenceNotes[0].drawing_data.version),2);
      assert.equal(await page.evaluate(()=>window.playerRpcs.length),0);
      assert.deepEqual(errors,[]);
    }finally{await context.close()}
  }
});

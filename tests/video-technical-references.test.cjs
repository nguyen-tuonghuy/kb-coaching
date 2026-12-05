const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
function mock({coach, delayed}) {
  const rows=[{title:'Exemple de frappe',kind:'video',drive_id:'fake-video'},{title:'Dossier technique',kind:'folder',drive_id:'fake-folder'},{title:'Lien invalide',kind:'video',drive_id:'https://unsafe.test'}];
  window.referenceRequests=[];
  window.releaseReferences=null;
  const client={
    auth:{getSession:async()=>({data:{session:{user:{id:'test-user'}}}})},
    from(name){
      let group;
      const query={select(){return query},eq(key,value){group=value;return query},order(){return query},then(resolve,reject){
        if(name==='coaching_groups')return Promise.resolve({data:[{id:'g1',name:'Groupe A'},{id:'g2',name:'Groupe B'}],error:null}).then(resolve,reject);
        if(name!=='coaching_group_video_references')throw new Error(`unexpected table ${name}`);
        window.referenceRequests.push(group);
        const value={data:group==='g1'?rows:[],error:null};
        if(delayed&&group==='g1')return new Promise(r=>window.releaseReferences=()=>r(value)).then(resolve,reject);
        return Promise.resolve(value).then(resolve,reject);
      }};return query;
    },
    rpc:async(name,args)=>{
      const data={get_my_player_access:[{group_id:'g1',player_id:'p1',player_name:'Joueur A'}],get_player_video_config:[{player_id:'p1',player_name:'Joueur A'}],get_player_videos:[{id:'v1',title:'Vidéo personnelle',status:'new',drive_file_id:'personal',seen_by_me:true}],get_player_video_notes:[],get_coach_video_dashboard:[{player_id:'p1',player_name:'Joueur A',total_videos:1}]};
      if(!Object.hasOwn(data,name))throw new Error(`unexpected RPC ${name}`);
      return {data:data[name],error:null};
    },
    functions:{invoke:async()=>({data:{stream_url:'https://local.test/fake.mp4'},error:null})}
  };
  window.supabase={createClient:()=>client};
  window.KinballWebPush={reconcile:async()=>{}};
}

const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function open(t,file,{coach=false,delayed=false}={}){
  const html=fs.readFileSync(path.join(root,file.split('?')[0]),'utf8');
  const dom=new JSDOM(html,{url:`https://local.test/${file}`,runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const w=dom.window,ctx=dom.getInternalVMContext();
  w.structuredClone=structuredClone;
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.HTMLMediaElement.prototype.pause=()=>{};
  w.HTMLMediaElement.prototype.play=async()=>{};
  w.HTMLMediaElement.prototype.load=()=>{};
  w.HTMLCanvasElement.prototype.getContext=()=>({clearRect(){},setTransform(){},save(){},restore(){}});
  new vm.Script(`(${mock.toString()})(${JSON.stringify({coach,delayed})})`).runInContext(ctx);
  for(const script of w.document.querySelectorAll('script')){
    const src=script.getAttribute('src');
    if(src&&['js/video-references.js','js/video-annotations.js'].includes(src))new vm.Script(fs.readFileSync(path.join(root,src),'utf8')).runInContext(ctx);
    if(!src&&script.textContent.includes('const SUPABASE_URL='))new vm.Script(script.textContent).runInContext(ctx);
  }
  await settle();await settle();
  return {w,$:q=>w.document.querySelector(q),evaluate:s=>new vm.Script(s).runInContext(ctx)};
}

test('joueur : chargement indépendant, aperçu à la demande et vidéo personnelle préservée',async t=>{
  const {w,$,evaluate}=await open(t,'videos.html?group=g1',{delayed:true});
  assert.equal($('#startupScreen'),null);
  assert.equal($('#technicalReferences').hidden,true);
  assert.match($('#videoList').textContent,/Vidéo personnelle/);
  w.releaseReferences();await settle();
  const refs=$('#technicalReferences');
  assert.equal(refs.hidden,false);
  assert.match(refs.querySelector('summary').textContent,/1 vidéo/);
  refs.open=true;await settle();
  assert.equal(refs.querySelectorAll('li').length,2);
  assert.equal(refs.querySelector('iframe'),null);
  const link=refs.querySelector('a[href*="fake-video"]');
  assert.equal(link.href,'https://drive.google.com/file/d/fake-video/view');
  assert.equal(link.target,'_blank');
  await evaluate('openVideo("v1")');
  const preview=refs.querySelector('li button');
  preview.focus();
  const e=new w.KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true});
  preview.dispatchEvent(e);assert.equal(e.defaultPrevented,false);
  preview.click();
  assert.equal(refs.querySelector('iframe').src,'https://drive.google.com/file/d/fake-video/preview');
  assert.equal($('#playerBox').classList.contains('hidden'),false);
  assert.equal(evaluate('state.currentVideoId'),'v1');
  refs.querySelector('[data-reference-close]').click();
  assert.equal(refs.querySelector('iframe'),null);
  assert.equal(preview.getAttribute('aria-expanded'),'false');
});

test('coach : le changement de groupe efface les liens et ignore une réponse obsolète',async t=>{
  const {w,$}=await open(t,'coach-videos.html?group=g1',{coach:true,delayed:true});
  assert.equal($('#startupScreen'),null);
  assert.match($('#playerGrid').textContent,/Joueur A/);
  const change=async group=>{$('#groupSelect').value=group;$('#groupSelect').dispatchEvent(new w.Event('change'));await settle()};
  const refs=$('#technicalReferences');
  await change('g2');
  w.releaseReferences();await settle();
  assert.equal(refs.hidden,true);
  assert.equal(refs.querySelectorAll('li').length,0);
  await change('g1');w.releaseReferences();await settle();
  assert.equal(refs.hidden,false);
  refs.open=true;await settle();
  refs.querySelector('li button').click();
  assert.ok(refs.querySelector('iframe'));
  await change('g2');
  assert.equal(refs.querySelector('iframe'),null);
  assert.equal(refs.querySelectorAll('li').length,0);
  assert.equal(refs.hidden,true);
});

test('Chromium : références utilisables à 390 px et 1024 px sans débordement',async t=>{
  const {chromium}=require('playwright-core');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',headless:true});
  t.after(()=>browser.close());
  for(const [file,width,coach] of [['videos.html?group=g1',390,false],['coach-videos.html?group=g1',1024,true]]){
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
    try{
      const driveRequests=[];
      await context.addInitScript(mock,{coach,delayed:false});
      await context.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.hostname==='drive.google.com'){
          driveRequests.push(url.pathname);
          return route.fulfill({contentType:'text/html',body:'<p>Aperçu simulé</p>'});
        }
        if(url.hostname!=='local.test'||url.pathname==='/js/pwa.js')return route.fulfill({contentType:'text/javascript',body:''});
        const target=path.join(root,url.pathname);
        if(!fs.existsSync(target))return route.fulfill({status:404,body:''});
        return route.fulfill({path:target});
      });
      const page=await context.newPage();
      const errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(`https://local.test/${file}`);
      const refs=page.locator('#technicalReferences');
      await refs.waitFor();
      await refs.locator('summary').click();
      assert.equal(await refs.locator('li').count(),2);
      assert.deepEqual(driveRequests,[]);
      await refs.getByRole('button',{name:/Voir ici/}).click();
      await refs.locator('iframe').waitFor();
      await page.waitForFunction(()=>document.querySelector('#technicalReferences iframe')?.getAttribute('src')?.includes('fake-video'));
      assert.equal(await page.evaluate(()=>window.innerWidth),width);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      const frame=await refs.locator('iframe').boundingBox();
      assert.ok(frame.width>0&&frame.x>=0&&frame.x+frame.width<=width);
      assert.equal(await refs.getByRole('link',{name:/Ouvrir dans Drive/}).getAttribute('target'),'_blank');
      await refs.getByRole('button',{name:'Fermer la référence'}).click();
      assert.equal(await refs.locator('iframe').count(),0);
      assert.deepEqual(errors,[]);
    }finally{await context.close()}
  }
});

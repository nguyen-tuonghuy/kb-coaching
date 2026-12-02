const assert = require('node:assert/strict');
const {test,before,after} = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright-core');

const root = path.resolve(__dirname,'..');
const app = 'https://kinball.test';
const drive = 'https://www.googleapis.com/upload/drive/v3/files?mock=1';
let browser;
before(async()=>{browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true})});
after(async()=>{await browser?.close()});

function installMock({coach,owner,drive,blocked}) {
  const calls = window.videoCalls = [];
  let rootId = 'syntheticRootId001', linked = false, finalizeAttempts = 0;
  let init, blockedReservation=blocked;
  window.releaseVideoInit = () => init?.();
  const response = (code,message,status=409) => ({
    data:null,error:{message:'Edge Function returned a non-2xx status code',
      context:new Response(JSON.stringify({code,error:message}),{status})}
  });
  const client = {
    from:()=>({select:()=>({order:async()=>({data:[{id:'g1',name:'Groupe de test'}]})})}),
    auth:{getSession:async()=>({data:{session:{user:{id:'u1'}}}})},
    rpc:async(name)=>{
      calls.push(name);
      const routes={
        get_my_player_access:[{group_id:'g1',player_id:'p1',player_name:'Alex',group_name:'Groupe de test'}],
        get_player_video_config:[{player_id:'p1',player_name:'Alex',drive_folder_id:null}],
        get_player_videos:[],
        get_coach_video_dashboard:[{player_id:'p1',player_name:'Alex',total_videos:0}],
        get_group_video_drive_setup:{can_manage:owner,root_configured:true,root_id:owner?rootId:null,
          players:[{player_id:'p1',state:linked?'associated':blockedReservation?'root_unavailable':'legacy_folder',can_reset:owner&&blockedReservation}]},
      };
      if(!Object.hasOwn(routes,name))throw new Error('RPC inattendue '+name);
      return {data:routes[name]};
    },
    functions:{invoke:async(name,{body})=>{
      calls.push(body);
      if(name!=='player-drive')throw new Error('Fonction inattendue');
      if(body.action==='init_upload'){
        await new Promise(resolve=>{init=resolve});
        return {data:{upload_url:drive,upload_ticket:'test',drive_folder_id:'syntheticNewId001'}};
      }
      if(body.action==='finalize_upload'){
        if(++finalizeAttempts===1)return response('finalize_failed','Finalisation momentanément impossible.',502);
        return {data:{ok:true}};
      }
      if(body.action==='sync')return response('legacy_folder','Ce dossier historique doit être vérifié.');
      if(coach && body.action==='set_group_root'){rootId=body.folder_id;return {data:{ok:true}};}
      if(coach && body.action==='reset_reservation'){blockedReservation=false;return {data:{ok:true}};}
      if(coach && body.action==='associate_folder'){linked=true;return {data:{ok:true}};}
      throw new Error('Action inattendue '+body.action);
    }},
  };
  window.supabase={createClient:()=>client};
}

async function open(t,{width,coach=false,owner=false,blocked=false}) {
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  t.after(()=>context.close());
  await context.addInitScript(installMock,{coach,owner,drive,blocked});
  const page=await context.newPage();
  const errors=[], transfers=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()), pathname=url.pathname;
    if(url.href===drive){
      const method=route.request().method();
      const headers={'access-control-allow-origin':'*','access-control-allow-methods':'OPTIONS,PUT','access-control-allow-headers':'content-type'};
      if(method==='PUT')transfers.push(route.request().postDataBuffer());
      await route.fulfill({status:method==='OPTIONS'?204:200,headers});
      return;
    }
    if(url.hostname==='cdn.jsdelivr.net'){
      await route.fulfill({contentType:'application/javascript',body:''});
      return;
    }
    if(url.origin!==app || !/^\/[\w./-]+$/.test(pathname)){
      errors.push('Requête inattendue vers '+url.origin);
      await route.abort();
      return;
    }
    const file=path.join(root,pathname);
    const assets={'.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
    await route.fulfill({contentType:assets[path.extname(file)]||'application/octet-stream',body:await fs.readFile(file)});
  });
  await page.goto(app+'/'+(coach?'coach-videos.html':'videos.html'));
  await page.locator('#startupScreen').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>innerWidth),width);
  return {page,errors,transfers};
}

test('mobile upload prepares the folder once, sends a direct PUT, and retries finalization without losing input',async t=>{
  const {page,errors,transfers}=await open(t,{width:390});
  const upload=page.getByRole('button',{name:'Envoyer la vidéo'});
  await page.locator('#fileInput').setInputFiles({name:'training.mp4',mimeType:'video/mp4',buffer:Buffer.from('synthetic-video')});
  await page.getByLabel('Titre (facultatif)').fill('Vidéo de test');
  await page.getByLabel('Message au staff (facultatif)').fill('À vérifier');
  await upload.click();
  await page.getByText('Préparation de votre espace vidéo…',{exact:true}).waitFor();
  assert.equal(await upload.isDisabled(),true);
  assert.equal(await page.evaluate(()=>videoCalls.filter(c=>c.action==='init_upload').length),1);
  await page.evaluate(()=>releaseVideoInit());
  await page.getByText('Finalisation momentanément impossible.',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('Titre (facultatif)').inputValue(),'Vidéo de test');
  assert.equal(await page.locator('#fileInput').evaluate(el=>el.files.length),1);
  await upload.click();
  await page.getByText('Vidéo envoyée au staff.',{exact:true}).waitFor();
  assert.equal(transfers.length,1);
  assert.equal(await page.evaluate(()=>videoCalls.filter(c=>c.action==='init_upload').length),1);
  assert.equal(await page.locator('#fileInput').evaluate(el=>el.files.length),0);
  await page.getByRole('button',{name:/Synchroniser Drive/}).click();
  await page.getByText('Ce dossier historique doit être vérifié.',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
});

for(const width of [390,1280]){
  test(`an owner sees and updates drive setup at ${width}px`,async t=>{
    const {page,errors}=await open(t,{width,coach:true,owner:true});
    const rootInput=page.getByLabel('Identifiant ou lien du dossier racine');
    await rootInput.waitFor();
    assert.equal(await rootInput.inputValue(),'syntheticRootId001');
    await rootInput.fill('https://drive.google.com/drive/folders/syntheticOtherRoot001?usp=sharing');
    await page.getByRole('button',{name:'Enregistrer le dossier racine'}).click();
    await page.getByText('Dossier racine enregistré.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Associer un dossier',exact:true}).click();
    const association=page.getByLabel('Dossier historique de Alex · Groupe de test');
    await association.fill('syntheticOldFolder001');
    page.once('dialog',dialog=>dialog.dismiss());
    await page.getByRole('button',{name:'Associer le dossier',exact:true}).click();
    assert.equal(await page.evaluate(()=>videoCalls.some(c=>c.action==='associate_folder')),false);
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:'Associer le dossier',exact:true}).click();
    await page.getByText('Dossier associé',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
  });
}

test('a coach without ownership can inspect statuses but cannot submit setup changes',async t=>{
  const {page,errors}=await open(t,{width:390,coach:true});
  await page.getByText('Intervention requise · dossier historique à vérifier',{exact:true}).waitFor();
  assert.equal(await page.locator('#driveRootForm').isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'Associer un dossier',exact:true}).count(),0);
  assert.deepEqual(errors,[]);
});

test('the owner can confirm a reservation reset from the mobile dashboard',async t=>{
  const {page,errors}=await open(t,{width:390,coach:true,owner:true,blocked:true});
  const reset=page.getByRole('button',{name:'Réinitialiser la réservation'});
  await reset.waitFor();
  page.once('dialog',dialog=>dialog.dismiss());
  await reset.click();
  assert.equal(await page.evaluate(()=>videoCalls.some(c=>c.action==='reset_reservation')),false);
  page.once('dialog',dialog=>dialog.accept());
  await reset.click();
  await page.getByText('Réservation réinitialisée. Le joueur peut relancer son envoi.').waitFor();
  assert.equal(await reset.count(),0);
  assert.deepEqual(errors,[]);
});

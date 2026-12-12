const {test}=require('node:test');
const assert=require('node:assert/strict');
const {deferred,loadVideoPage,settle,videoClient}=require('./helpers/video-page-harness.cjs');

const upload_id='00000000-0000-4000-8000-000000000001';
const upload_url='https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=test';
const init={player_id:'p1',upload_id,upload_url};
const ok=data=>({data,error:null});

async function setup(t,options={}){
  const cfg={player_id:'p1',player_name:'Alex Martin',drive_folder_id:'folder',...options.cfg};
  const session={user:{id:'user-1'},access_token:'test'};
  const client=videoClient({session,rpcs:{
    get_my_player_access:[{...cfg,group_id:'g1',group_name:'Bleus'}],
    get_player_video_config:options.noConfig?[]:[cfg],
    get_player_videos:[],
  },functions:{'player-drive':({body})=>body.action==='init_upload'
    ? options.init?.() || ok(init) : options.finalize?.() || ok({ok:true,video_id:'v1'})}});
  let notify;
  client.auth.onAuthStateChange=callback=>{notify=callback;};
  client.from=name=>{
    const filters={};
    const query={
      select(){return query;},eq(key,value){filters[key]=value;return query;},
      async maybeSingle(){
        if(name==='coaching_groups')return ok({id:filters.id,name:options.group??'Bleus'});
        if(name==='coaching_group_coaches')return ok(!options.denied&&filters.user_id==='user-1'?{group_id:filters.group_id}:null);
        if(name==='coaching_group_video_references')return ok(null);
        throw new Error('Unexpected query');
      }
    };
    return query;
  };
  const page=await loadVideoPage({client,url:options.url});
  t.after(page.close);
  const {$,w}=page;
  const puts=[];
  w.XMLHttpRequest=class {
    upload={};
    open(method,url){this.method=method;this.url=url;}
    setRequestHeader(name,value){this.mime=value;}
    send(file){
      puts.push(this);
      this.file=file;
      this.upload.onprogress({lengthComputable:true,loaded:1,total:2});
      if(!options.pause){this.status=options.http||200;this.onload();}
    }
    abort(){this.aborted=true;this.onabort();}
  };
  const toggle=$('#toggleCoachUpload');
  const choose=(fileName='film.MOV',type='')=>{
    if(toggle.getAttribute('aria-expanded')==='false'&&!toggle.classList.contains('hidden')) toggle.click();
    Object.defineProperty($('#fileInput'),'files',{value:[new w.File(['abcd'],fileName,{type})],configurable:true});
    $('#fileInput').dispatchEvent(new w.Event('change'));
  };
  return {...page,session,puts,toggle,choose,
    send:()=>$('#uploadBtn').onclick(),
    switchAccount:()=>notify('SIGNED_IN',{user:{id:'other'}}),
    bodies:()=>client.calls.filter(x=>x.kind==='function').map(x=>x.args.body),
  };
}

test('coach targets the named player and group, sends one mobile file and keeps the upload ID',async t=>{
  const gate=deferred();
  const ui=await setup(t,{init:()=>gate.promise});
  const {$,toggle,choose,send,bodies,puts}=ui;
  assert.equal(toggle.classList.contains('hidden'),false);
  assert.equal($('#uploadCard').classList.contains('hidden'),true);
  choose();
  assert.equal(toggle.getAttribute('aria-expanded'),'true');
  assert.match($('#uploadTitle').textContent,/Alex Martin/);
  assert.match($('#uploadDestination').textContent,/Bleus/);
  assert.ok($('#commentInput').closest('.field').classList.contains('hidden'));
  $('#commentInput').value='Do not send';
  $('#titleInput').value='  Frappe  ';
  const pending=send();
  await send();await settle();
  assert.equal(bodies().length,1);
  assert.equal($('#syncBtn').disabled,true);
  assert.equal($('#fileInput').disabled,true);
  gate.resolve(ok(init));await pending;
  assert.equal(puts.length,1);
  assert.equal(puts[0].method,'PUT');
  assert.equal(puts[0].url,upload_url);
  assert.equal(puts[0].mime,'video/quicktime');
  assert.equal(bodies().length,2);
  for(const body of bodies()){
    assert.equal(body.player_id,'p1');
    assert.ok(!Object.hasOwn(body,'signed_upload'));
    assert.equal(body.group_id,'g1');
    assert.equal(body.file_name,'film.MOV');
    assert.equal(body.mime_type,'video/quicktime');
    assert.equal(body.size_bytes,4);
    assert.ok(!Object.hasOwn(body,'comment'));
  }
  assert.equal(bodies()[1].title,'Frappe');
  assert.equal(bodies()[1].upload_id,upload_id);
  assert.match($('#uploadStatus').textContent,/ajoutée.*Alex Martin/);
  assert.equal($('#syncBtn').disabled,false);
  assert.equal(ui.client.calls.filter(x=>x.name==='get_player_videos').length,2);
});

test('missing permissions, identity or folder cannot expose coach upload or silently switch to player mode',async t=>{
  for(const options of [{noConfig:true},{cfg:{player_id:'p2'}},{cfg:{player_name:''}},{cfg:{drive_folder_id:null}},
    {denied:true},{group:' '},{url:'https://local.test/videos.html?group=g1&reference=r1'}]){
    const ui=await setup(t,options);
    assert.ok(ui.toggle.classList.contains('hidden'));
    assert.ok(ui.$('#uploadCard').classList.contains('hidden'));
    assert.equal(ui.$('#uploadBtn').onclick,null);
    assert.ok(!ui.client.calls.find(x=>x.name==='get_my_player_access'));
  }
});

test('coach cannot start a PUT if init omits or changes the expected destination',async t=>{
  for(const patch of [{player_id:'p2'},{upload_id:null},{upload_id:'bad'},{upload_url:'https://unsafe.test/upload'}]){
    const ui=await setup(t,{init:()=>ok({...init,...patch})});
    ui.choose();await ui.send();
    assert.equal(ui.puts.length,0);
    assert.equal(ui.bodies().length,1);
    assert.match(ui.$('#uploadStatus').textContent,/Destination non confirmée/);
  }
});

test('context changes before PUT or during transfer stop the operation',async t=>{
  for(const change of [ui=>{ui.session.user.id='other';},ui=>ui.evaluate("state.playerId='p2'")]){
    const gate=deferred(),ui=await setup(t,{init:()=>gate.promise});
    ui.choose();const sending=ui.send();await settle();
    change(ui);gate.resolve(ok(init));await sending;
    assert.equal(ui.puts.length,0);
    assert.equal(ui.bodies().length,1);
  }
  const ui=await setup(t,{pause:true});
  ui.choose();const sending=ui.send();await settle();
  assert.match(ui.$('#uploadStatus').textContent,/50 %/);
  ui.switchAccount();await sending;
  assert.ok(ui.puts[0].aborted);
  assert.equal(ui.bodies().length,1);
  assert.ok(ui.$('#uploadCard').classList.contains('hidden'));
});

test('coach retries verification without another PUT and never announces success on Drive rejection',async t=>{
  let attempt=0;
  const ui=await setup(t,{finalize:()=>++attempt===1?{error:{context:{status:500}}}:ok({ok:true,video_id:'v1'})});
  ui.choose();await ui.send();
  assert.match(ui.$('#uploadStatus').textContent,/non confirmé/);
  await ui.send();
  assert.equal(ui.puts.length,1);
  assert.equal(ui.bodies()[1].title,null);
  assert.equal(ui.bodies()[2].upload_id,upload_id);
  assert.match(ui.$('#uploadStatus').textContent,/ajoutée/);
  const rejected=await setup(t,{http:403});
  rejected.choose();await rejected.send();
  assert.equal(rejected.bodies().length,1);
  assert.match(rejected.$('#uploadStatus').textContent,/refusé/);
});

test('player upload remains open with player comment and no coach identifiers',async t=>{
  const ui=await setup(t,{url:'https://local.test/videos.html?group=g1'});
  assert.equal(ui.$('#uploadCard').classList.contains('hidden'),false);
  assert.ok(ui.toggle.classList.contains('hidden'));
  ui.choose('image.png','image/png');await ui.send();
  assert.equal(ui.bodies().length,0);
  ui.choose('file.mp4','video/mp4');
  ui.$('#commentInput').value=' Mon commentaire ';
  ui.$('#titleInput').value=' Service ';
  await ui.send();
  assert.equal(ui.bodies().length,2);
  for(const body of ui.bodies()){
    assert.ok(!Object.hasOwn(body,'player_id'));
  }
  assert.equal(ui.bodies()[0].signed_upload,true);
  assert.ok(!Object.hasOwn(ui.bodies()[1],'signed_upload'));
  assert.ok(!Object.hasOwn(ui.bodies()[0],'upload_id'));
  assert.equal(ui.bodies()[1].upload_id,upload_id);
  assert.equal(ui.bodies()[1].title,'Service');
  assert.equal(ui.bodies()[1].comment,'Mon commentaire');
  assert.match(ui.$('#uploadStatus').textContent,/envoyée au staff/);
});

test('player refuses legacy initialization or an unexpected player before any PUT',async t=>{
  for(const response of [{upload_url,player_id:'p1'},{...init,player_id:'p2'},{...init,upload_id:'bad'}]){
    const ui=await setup(t,{url:'https://local.test/videos.html?group=g1',init:()=>ok(response)});
    ui.choose();await ui.send();
    assert.equal(ui.puts.length,0);
    assert.equal(ui.bodies().length,1);
    assert.match(ui.$('#uploadStatus').textContent,/Destination non confirmée/);
  }
});

test('player retries only verification with the original upload ID and staff message',async t=>{
  let attempt=0;
  const ui=await setup(t,{url:'https://local.test/videos.html?group=g1',
    finalize:()=>++attempt===1?ok({ok:true}):ok({ok:true,video_id:'v1'})});
  ui.choose();
  ui.$('#titleInput').value='Frappe';
  ui.$('#commentInput').value='À revoir';
  await ui.send();
  assert.match(ui.$('#uploadStatus').textContent,/non confirmé/);
  assert.equal(ui.$('#uploadBtn').textContent,'Vérifier à nouveau');
  await ui.send();
  assert.equal(ui.puts.length,1);
  assert.equal(ui.bodies().length,3);
  for(const body of ui.bodies().slice(1)){
    assert.equal(body.action,'finalize_upload');
    assert.equal(body.upload_id,upload_id);
    assert.equal(body.title,'Frappe');
    assert.equal(body.comment,'À revoir');
    assert.ok(!Object.hasOwn(body,'player_id'));
  }
  assert.match(ui.$('#uploadStatus').textContent,/envoyée au staff/);
});

test('player sees a reload prompt on outdated initialization before any PUT',async t=>{
  const context=new Response(JSON.stringify({code:'reload_required'}),{status:409});
  const ui=await setup(t,{url:'https://local.test/videos.html?group=g1',init:()=>({error:{context}})});
  ui.choose();await ui.send();
  assert.equal(ui.bodies()[0].signed_upload,true);
  assert.equal(ui.puts.length,0);
  assert.equal(context.bodyUsed,false);
  assert.match(ui.$('#uploadStatus').textContent,/Recharge la page/);
});

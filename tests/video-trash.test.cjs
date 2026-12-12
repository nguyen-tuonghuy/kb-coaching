const {test}=require('node:test');
const assert=require('node:assert/strict');
const {deferred,loadVideoPage,settle,videoClient}=require('./helpers/video-page-harness.cjs');

const ok=data=>({data,error:null});
const video=id=>({id,file_name:id+'.mov',title:'Passe '+id,drive_file_id:'drive-'+id,status:'reviewed',seen_by_me:true});
async function setup(t,options={}){
  const session={user:{id:'u1'},access_token:'token'};
  const cfg={player_id:'p1',player_name:'Alex Martin',drive_folder_id:'folder'};
  const rows=[video('v1'),video('v2')];
  let notify,reads=0;
  const client=videoClient({session,rpcs:{
    get_my_player_access:[{...cfg,group_id:'g1',group_name:'Bleus'}],
    get_player_video_config:[cfg],
    get_player_videos:()=>++reads>1&&options.failRefresh?{error:new Error('offline')}:ok(structuredClone(rows)),
    get_player_video_notes:[{id:'note1',note_text:'Essai'}],
  },functions:{'player-drive':({body})=>{
    if(body.action==='get_stream_url')return ok({stream_url:'https://test.example/'+body.video_id});
    if(body.action==='list_trashable_videos')return options.list?.() || ok({video_ids:['v1']});
    if(body.action==='trash_video')return options.trash?.(body) || ok({ok:true,video_id:body.video_id});
    throw new Error('Unplanned action');
  }}});
  client.auth.onAuthStateChange=callback=>{notify=callback;};
  client.from=name=>{
    const query={
      select(){return query;},eq(){return query;},
      async maybeSingle(){
        if(name==='coaching_groups')return ok({id:'g1',name:options.group??'Bleus'});
        if(name==='coaching_group_coaches')return ok(options.denied?null:{group_id:'g1'});
        if(name==='coaching_group_video_references')return ok(null);
        throw new Error('Unexpected query');
      }
    };
    return query;
  };
  const page=await loadVideoPage({client,url:options.url||(options.player?'https://local.test/videos.html?group=g1':undefined)});
  t.after(page.close);
  const {$}=page;
  return {...page,session,
    button:(id='v1')=>$('[data-trash-video="'+id+'"]'),
    confirm:()=>$('#analysisDialogPrimary').click(),
    switchAccount:()=>notify('SIGNED_IN',{user:{id:'u2'}}),
    bodies:()=>client.calls.filter(x=>x.kind==='function'&&x.args.body.action==='trash_video').map(x=>x.args.body)
  };
}

test('coach confirmation identifies the target, warns about Drive and annotations, and defaults to cancellation',async t=>{
  const ui=await setup(t),{$,w}=ui;
  const trigger=ui.button();
  trigger.focus();
  const action=trigger.onclick();
  const text=$('#analysisDialogText').textContent;
  for(const label of ['Alex Martin','Bleus','Passe v1','v1.mov','corbeille Google Drive','annotations','analyse','définitivement']){
    assert.ok(text.includes(label),label);
  }
  assert.equal(w.document.activeElement,$('#analysisDialogCancel'));
  w.document.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}));
  await action;
  assert.equal(w.document.activeElement,trigger);
  assert.equal(ui.bodies().length,0);
  assert.equal(ui.client.calls.filter(call=>call.name==='review_player_video').length,0);
});

test('one coach deletion closes only the deleted player, clears drafts and prevents stale rows from resurfacing',async t=>{
  const gate=deferred();
  const ui=await setup(t,{trash:()=>gate.promise}),{$}=ui;
  await ui.evaluate('openVideo("v1")');
  const first=ui.button(),action=first.onclick();
  first.click();ui.confirm();ui.confirm();first.click();await settle();
  assert.equal(ui.bodies().length,1);
  assert.deepEqual({...ui.bodies()[0]},{action:'trash_video',group_id:'g1',player_id:'p1',video_id:'v1'});
  assert.equal($('#syncBtn').disabled,true);
  assert.equal($('#uploadBtn').disabled,true);
  assert.ok($('#video').getAttribute('src'));
  gate.resolve(ok({ok:true,video_id:'v1'}));
  await action;
  assert.equal($('#video').getAttribute('src'),null);
  assert.equal(ui.evaluate('state.currentVideoId'),null);
  assert.equal(ui.evaluate('Object.hasOwn(state.reviewDrafts,"v1")'),false);
  assert.equal($('#noteList').textContent,'');
  assert.equal(ui.button(),null);
  assert.ok(ui.button('v2'));
  assert.equal($('#syncBtn').disabled,false);
  assert.equal(ui.client.calls.filter(call=>call.name==='get_player_videos').length,2);
  assert.match($('#videoActionStatus').textContent,/corbeille/);
});

test('player sees only server-authorized uploads and may delete one while viewing another',async t=>{
  const gate=deferred();
  const ui=await setup(t,{player:true,list:()=>gate.promise});
  assert.ok(ui.$('[data-play="v1"]'));
  assert.equal(ui.button(),null);
  gate.resolve(ok({video_ids:['v1','other-group-id']}));
  await settle();
  assert.ok(ui.button());
  assert.equal(ui.button('v2'),null);
  await ui.evaluate('openVideo("v2")');
  const action=ui.button().onclick();ui.confirm();await action;
  assert.equal(ui.bodies().length,1);
  assert.equal(ui.button(),null);
  assert.equal(ui.evaluate('state.currentVideoId'),'v2');
  await settle();
  assert.equal(ui.client.calls.filter(x=>x.args?.body?.action==='list_trashable_videos').length,2);
  assert.equal(ui.$('#video').src,'https://test.example/v2');
});

test('invalid rights and references never expose a destructive action',async t=>{
  for(const options of [{player:true,list:()=>({error:{}})},{player:true,list:()=>ok({video_ids:[]})},
    {denied:true},{group:''},{url:'https://local.test/videos.html?group=g1&reference=ref'}]){
    const ui=await setup(t,options);
    assert.equal(ui.button(),null);
    assert.equal(ui.bodies().length,0);
  }
});

test('account, route and target changes invalidate a pending confirmation',async t=>{
  for(const change of [ui=>ui.switchAccount(),ui=>{ui.session.user.id='other';},
    ui=>ui.evaluate("state.videos[0].drive_file_id='other'"),ui=>ui.evaluate("state.playerId='p2'"),
    ui=>ui.w.history.pushState(null,'','?group=g2&player=p1')]){
    const ui=await setup(t);
    const action=ui.button().onclick();
    change(ui);ui.confirm();await action;
    assert.equal(ui.bodies().length,0);
  }
});

test('server errors or wrong confirmations preserve both the video and the open player',async t=>{
  for(const response of [{error:{context:{status:403}}},ok({ok:true,video_id:'v2'}),ok({ok:false,video_id:'v1'})]){
    const ui=await setup(t,{trash:()=>response});
    await ui.evaluate('openVideo("v1")');
    const action=ui.button().onclick();ui.confirm();await action;
    assert.ok(ui.button());
    assert.equal(ui.evaluate('state.currentVideoId'),'v1');
    assert.ok(ui.$('#videoActionStatus').classList.contains('error'));
    assert.equal(ui.$('#syncBtn').disabled,false);
  }
});

test('confirmed deletion survives a failed refresh',async t=>{
  const ui=await setup(t,{failRefresh:true});
  const action=ui.button().onclick();ui.confirm();await action;
  assert.equal(ui.button(),null);
  assert.ok(ui.button('v2'));
  assert.equal(ui.$('#status').textContent,'');
  assert.match(ui.$('#videoActionStatus').textContent,/Vidéo supprimée.*Recharge/);
});

test('partial Drive deletion is distinguished from other conflicts without claiming local success',async t=>{
  for (const code of ['drive_trashed','other']) {
    const context=new Response(JSON.stringify({code}),{status:409});
    const ui=await setup(t,{trash:()=>({error:{context}})});
    const action=ui.button().onclick();ui.confirm();await action;
    assert.equal(context.bodyUsed,false);
    assert.ok(ui.button());
    const status=ui.$('#videoActionStatus').textContent;
    if(code==='drive_trashed')assert.match(status,/déjà dans la corbeille Drive.*Recharge la fiche/);
    else assert.match(status,/non confirmée/);
  }
});

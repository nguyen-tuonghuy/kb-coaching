const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const {PGlite}=require('@electric-sql/pglite');

const source=readFileSync(join(__dirname,'../supabase/functions/player-drive/index.ts'),'utf8');
const code=stripTypeScriptTypes(source.replace(/^import .+;$/gm,''));
const migration=readFileSync(join(__dirname,'../supabase/migrations/20261212120000_player_video_trash.sql'),'utf8');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [coach,player,other,group,target,second,video,otherVideo]=[1,2,3,4,5,6,7,8].map(uuid);
const request={group_id:group,player_id:target,video_id:video};
const rpc='select public.player_video_trash($1,$2,$3,$4,$5,$6,$7) as result';
const row=`insert into coaching_player_videos values ('${video}','${group}','${target}','${player}','clip')`;

async function fixture(db){
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private;
    create table coaching_group_coaches(group_id uuid,user_id uuid);
    create table coaching_player_accounts(group_id uuid,player_id uuid,user_id uuid);
    create table coaching_group_players(group_id uuid,player_id uuid,active boolean);
    create table coaching_player_drive_links(group_id uuid,player_id uuid,drive_folder_id text);
    create table coaching_group_video_references(group_id uuid,drive_id text);
    create table coaching_player_videos(id uuid primary key,group_id uuid,player_id uuid,uploaded_by uuid,drive_file_id text unique);
    create table coaching_player_video_notes(video_id uuid references coaching_player_videos on delete cascade);
    insert into coaching_group_coaches values ('${group}','${coach}');
    insert into coaching_player_accounts values ('${group}','${target}','${player}');
    insert into coaching_group_players values ('${group}','${target}',true),('${group}','${second}',true);
    insert into coaching_player_drive_links values ('${group}','${target}','folder'),('${group}','${second}','other');
    ${row};
    insert into coaching_player_videos values ('${otherVideo}','${group}','${target}','${coach}','mine');
    insert into coaching_player_video_notes values ('${video}');
  `);
  await db.exec(migration);
}

function app(db){
  const dir='application/vnd.google-apps.folder';
  const state={actor:coach,patches:[],calls:0,files:{
    clip:{id:'clip',parents:['sub'],mimeType:'video/mp4',trashed:false},
    mine:{id:'mine',parents:['folder'],mimeType:'video/mp4',trashed:false},
    sub:{id:'sub',parents:['folder'],mimeType:dir,trashed:false},
    folder:{id:'folder',mimeType:dir,trashed:false},
    other:{id:'other',parents:['folder'],mimeType:dir,trashed:false},
  }};
  let handler;
  const admin={rpc:async(name,p)=>{
    assert.equal(name,'player_video_trash');
    if(p.p_confirmed&&state.failDB)return {error:{code:'unavailable'}};
    await db.exec('set role service_role');
    try{
      const result=await db.query(rpc,[p.p_actor,p.p_group_id,p.p_player_id,p.p_video_id,
        p.p_path||null,p.p_folder||null,!!p.p_confirmed]);
      return {data:result.rows[0].result};
    }finally{await db.exec('reset role');}
  }};
  const user={auth:{getUser:async()=>({data:{user:{id:state.actor}}})}};
  vm.runInNewContext(code,{
    URL,Response,URLSearchParams,TextEncoder,AbortSignal,crypto:webcrypto,
    Deno:{env:{get:k=>'mock-'+k},serve:cb=>{handler=cb;}},
    createClient:(_,key)=>key==='mock-SUPABASE_ANON_KEY'?user:admin,
    fetch:async(url,params)=>{
      state.calls++;
      if(String(url)==='https://oauth2.googleapis.com/token')return Response.json({access_token:'test'});
      assert.equal(url.origin,'https://www.googleapis.com');
      const file=state.files[url.pathname.split('/').pop()];
      if(!file)return new Response(null,{status:404});
      if(params.method==='GET'){
        if(state.onRead)await state.onRead(file);
        return Response.json(file);
      }
      assert.equal(params.method,'PATCH');
      const patch=JSON.parse(params.body);
      assert.equal(patch.trashed,true);
      state.patches.push(file.id);
      if(state.failDrive)return new Response(null,{status:state.failDrive});
      if(state.unconfirmed)return Response.json(file);
      Object.assign(file,patch,{explicitlyTrashed:true});
      delete file.parents;
      return Response.json(file);
    }
  });
  state.call=async(status,overrides={})=>{
    const response=await handler(new Request('https://edge.test',{method:'POST',
      headers:{authorization:'Bearer test'},body:JSON.stringify({action:'trash_video',...request,...overrides})}));
    const body=await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    return body;
  };
  return state;
}

test('trash_video uses the server-resolved Drive path and the live SQL authorization at every step',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await fixture(db);
  const s=app(db);
  const count=async table=>(await db.query('select count(*)::int as n from '+table)).rows[0].n;

  await t.test('no privileged RPC for clients, no user spoofing or cross-player removal',async()=>{
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(db.query(rpc,[coach,group,target,video,['clip','folder'],'folder',true]),/permission denied/);
      await db.exec('reset role');
    }
    await s.call(400,{drive_file_id:'clip'});
    await s.call(400,{video_id:null});
    await s.call(403,{player_id:second});
    await s.call(403,{group_id:uuid(20)});
    s.actor=other;
    await s.call(403,{p_actor:coach});
    s.actor=player;
    await s.call(403,{video_id:otherVideo,uploaded_by:player,is_coach:true});
    assert.deepEqual(await s.call(200,{action:'list_trashable_videos'}),{video_ids:[video]});
    s.actor=coach;
    await db.exec('update coaching_group_players set active=false');
    await s.call(403);
    await db.exec('update coaching_group_players set active=true');
    assert.equal(s.calls,0);
  });

  await t.test('refuse references, foreign folders and membership changes during lookup',async()=>{
    await db.exec(`insert into coaching_group_video_references values ('${uuid(20)}','clip')`);
    await s.call(403);
    await db.exec("update coaching_group_video_references set drive_id='sub'");
    await s.call(403);
    await db.exec('delete from coaching_group_video_references');
    s.files.clip.parents=['other'];
    await s.call(403);
    s.files.clip.parents=['sub'];
    s.files.sub.parents=[];
    await s.call(409);
    s.files.sub.parents=['folder'];
    s.onRead=async()=>db.exec('delete from coaching_group_coaches');
    await s.call(403);
    s.onRead=null;
    await db.exec(`insert into coaching_group_coaches values ('${group}','${coach}')`);
    assert.deepEqual(s.patches,[]);
  });

  await t.test('ambiguous 404, inherited trash and unsuccessful PATCH all preserve the video and notes',async()=>{
    const clip=s.files.clip;
    delete s.files.clip;
    await s.call(409);
    s.files.clip={...clip,trashed:true,explicitlyTrashed:false};
    await s.call(409);
    s.files.clip={...clip,trashed:true,explicitlyTrashed:true,parents:[]};
    await s.call(409);
    assert.deepEqual(s.patches,[]);
    s.files.clip=clip;
    s.failDrive=403;
    await s.call(409);
    s.failDrive=null;s.unconfirmed=true;
    await s.call(409);
    s.unconfirmed=false;
    assert.equal(await count('coaching_player_videos'),2);
    assert.equal(await count('coaching_player_video_notes'),1);
    assert.equal(await count('private.player_video_trash_guard'),0);
  });

  await t.test('retry after partial success requires valid evidence even when Drive omits parents',async()=>{
    s.actor=player;s.failDB=true;s.patches=[];
    assert.equal((await s.call(409)).code,'drive_trashed');
    assert.equal(await count('coaching_player_videos'),2);
    assert.equal(await count('coaching_player_video_notes'),1);
    assert.deepEqual(s.patches,['clip']);
    s.failDB=false;
    const props=s.files.clip.appProperties;
    s.files.clip.appProperties={...props,kcTrashProof:'tampered'};
    await s.call(409);
    s.files.clip.appProperties=props;
    assert.deepEqual(await s.call(200),{ok:true,video_id:video});
    assert.deepEqual(s.patches,['clip']);
    assert.equal(await count('coaching_player_videos'),1);
    assert.equal(await count('coaching_player_video_notes'),0);
    await s.call(403);
  });

  await t.test('stale sync or finalize cannot resurrect a removed file, guard expires and unrelated rows still work',async()=>{
    await assert.rejects(db.exec(row+' on conflict(drive_file_id) do nothing'),e=>e.code==='PT409');
    await assert.rejects(db.exec(row),e=>e.code==='PT409');
    await db.exec("update private.player_video_trash_guard set expires_at=now()-interval '1 minute'");
    await db.exec(row);
    s.actor=coach;
    assert.deepEqual(await s.call(200,{video_id:otherVideo}),{ok:true,video_id:otherVideo});
    assert.equal(await count('private.player_video_trash_guard'),1);
    assert.equal(await count('coaching_player_videos'),1);
  });
});

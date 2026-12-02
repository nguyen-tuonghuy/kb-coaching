const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const {stripTypeScriptTypes} = require('node:module');
const {webcrypto} = require('node:crypto');
const vm = require('node:vm');
const {PGlite} = require('@electric-sql/pglite');

const source = fs.readFileSync('supabase/functions/player-drive/index.ts','utf8');
const script = new vm.Script(stripTypeScriptTypes(source.replace(/^import .*;$/gm,'')));
const migration = fs.readFileSync('supabase/migrations/20261202061622_player_video_drive_setup.sql','utf8');
const group = '10000000-0000-4000-8000-000000000001';
const otherGroup = '10000000-0000-4000-8000-000000000002';
const p1 = '20000000-0000-4000-8000-000000000001';
const p2 = '20000000-0000-4000-8000-000000000002';
const owner = '30000000-0000-4000-8000-000000000001';
const coach = '30000000-0000-4000-8000-000000000002';
const root = 'syntheticRootId001';
const old = 'syntheticOldFolder001';
const rootType = 'application/vnd.google-apps.folder';
const video = {file_name:'practice.mp4',mime_type:'video/mp4',size_bytes:64,upload_protocol:2};
const uploadBase = 'https://www.googleapis.com/upload/drive/v3/files';

function edgeFixture() {
  const members = new Map([['player1',{id:p1}],['player2',{id:p2}],['owner',{id:owner}]]);
  const folders = new Map();
  const links = new Map();
  const extraBoundaries = [], retired = new Map();
  let version = 0;
  const setup = new Map();
  const files = new Map();
  const rows = new Map();
  const uploads = [];
  const creates = [];
  let rootId = root, apiStatus = 0, failComplete = false, loseCreateResponse = false, seq = 0;
  let generateBarrier = null, calls = 0, heldRead = null, heldCreation = null;
  function barrier() {
    let entered, finish;
    const reached = new Promise(resolve=>{entered=resolve;});
    const released = new Promise(resolve=>{finish=resolve;});
    return {reached,finish,async wait(){entered();await released;}};
  }
  const folder = (id,name,parents = [],appProperties = {}) => ({id,name,parents,appProperties,mimeType:rootType,capabilities:{canAddChildren:true}});
  folders.set(root,folder(root,'Groupe'));
  function query(table) {
    const filter = {};
    let selected = [], values = null;
    const records = () => ({
      coaching_group_drive_roots:rootId ? [{group_id:group,folder_id:rootId}] : [],
      coaching_player_drive_setup:[...setup.values()],
      coaching_player_drive_links:[...links].map(([player_id,drive_folder_id])=>({group_id:group,player_id,drive_folder_id})),
      coaching_player_videos:[...rows.values()],
      coaching_retired_drive_folders:[...retired.values()],
    })[table].filter(r=>Object.entries(filter).every(([k,v])=>r[k]===v));
    const api = {
      select(){return api}, eq(k,v){filter[k]=v;return api}, is(k,v){return api.eq(k,v)},
      in(k,v){selected=records().filter(r=>v.includes(r[k]));return Promise.resolve({data:selected,error:null})},
      maybeSingle(){return Promise.resolve({data:records()[0]||null,error:null})},
      upsert(row){
        if(!rows.has(row.drive_file_id)) rows.set(row.drive_file_id,{...row,id:'record-'+row.drive_file_id});
        return Promise.resolve({error:null});
      },
      update(patch){values=patch;return api},
      then(resolve){for(const row of records())Object.assign(row,values);resolve({error:null})},
    };
    return api;
  }
  async function rpc(actor,name,args) {
    const denied = {error:{code:'42501'}};
    if (name==='get_video_drive_topology') return {data:{version:String(version),folders:[
      ...(rootId?[{folder_id:rootId,group_id:group,kind:'root'}]:[]),
      ...[...links.values()].map(folder_id=>({folder_id,group_id:group,kind:'individual'})),
      ...[...setup.values()].filter(r=>r.folder_id).flatMap(r=>[
        {...r,kind:'individual'},
        {folder_id:r.parent_id,group_id:group,kind:'root'},
      ]),
      ...[...retired.values()].map(r=>({...r,kind:'retired'})),
      ...extraBoundaries
    ].filter(folder=>!args?.p_folder_ids||args.p_folder_ids.includes(folder.folder_id))}};
    if (args.p_group_id !== group) return denied;
    const player = args.p_player_id || actor;
    if (name==='get_player_video_config') {
      if (![p1,p2].includes(player) || (actor!==owner && actor!==player)) return denied;
      return {data:[{player_id:player,player_name:'Alex',drive_folder_id:links.get(player)||null}]};
    }
    if (name==='get_group_video_drive_setup') return {data:{can_manage:actor===owner,root_id:rootId}};
    assert.equal(name,'write_player_video_drive_setup');
    const {p_action:action,p_folder_id:id,p_parent_id:parent,p_issue:issue} = args;
    const conflict={error:{code:'40001'}};
    if (['root','manual','reset'].includes(action) && args.p_topology_version!==String(version)) return conflict;
    if (action==='root') {rootId=id;version++;return {data:{}};}
    if (action==='reset') {
      const current=setup.get(player);
      if (links.has(player)||current?.folder_id!==id||current.parent_id!==parent||current.creating) return conflict;
      retired.set(id,current);
      setup.delete(player);
      version++;
      return {data:{}};
    }
    if (action==='begin_create') {
      if(links.get(player)===id)return {data:{linked:id}};
      if(setup.get(player)?.folder_id!==id)return conflict;
      setup.get(player).creating=true;
      return {data:{}};
    }
    if (action==='issue') {
      setup.set(player,{...setup.get(player),group_id:group,player_id:player,issue});
      return {data:{}};
    }
    if (action==='complete' && failComplete) {failComplete=false;return {error:{code:'XX000'}};}
    if (links.has(player)) return {data:{linked:links.get(player)}};
    if (action==='reserve') {
      if (!setup.get(player)?.folder_id) {
        if(args.p_topology_version!==String(version))return conflict;
        setup.set(player,{group_id:group,player_id:player,folder_id:id,parent_id:parent,folder_name:'Alex'});
        version++;
      }
      return {data:{...setup.get(player)}};
    }
    if (action==='complete' && setup.get(player)?.folder_id!==id) return denied;
    if (action==='manual' && (setup.get(player)?.folder_id || [...links.values()].includes(id))) return {error:{code:'23505'}};
    setup.delete(player);
    links.set(player,id);
    version++;
    return {data:{linked:id}};
  }
  async function driveFetch(input,options={}) {
    calls++;
    const url = new URL(input);
    if (url.hostname==='oauth2.googleapis.com') return Response.json({access_token:'synthetic'});
    if (apiStatus) return Response.json({error:{message:'do not expose',errors:[{reason:'backendError'}]}},{status:apiStatus});
    if (url.pathname.endsWith('/generateIds')) {
      const id = 'syntheticDriveId'+String(++seq).padStart(3,'0');
      if (generateBarrier) await generateBarrier();
      return Response.json({ids:[id]});
    }
    if (url.pathname.startsWith('/upload/')) {
      const body = JSON.parse(options.body);
      if (files.has(body.id)) return new Response(null,{status:409});
      if (!folders.has(body.parents[0])) return new Response(null,{status:404});
      uploads.push({...body,id:body.id||"legacyUploadId"+String(++seq).padStart(3,"0")});
      return new Response(null,{headers:{Location:uploadBase+'?mock='+uploads.length}});
    }
    if (options.method==='POST') {
      const body = JSON.parse(options.body);
      if (heldCreation) {
        const gate=heldCreation;heldCreation=null;
        await gate.wait();
      }
      if (folders.has(body.id)) return new Response(null,{status:409});
      creates.push(body);
      const entry = folder(body.id,body.name,body.parents,body.appProperties);
      folders.set(body.id,entry);
      if (loseCreateResponse) {loseCreateResponse=false;throw new Error('transport interrupted');}
      return Response.json(entry);
    }
    if (url.pathname.endsWith('/files')) {
      const q = url.searchParams.get('q');
      const parent = /^'([^']+)' in parents/.exec(q)[1];
      const name = / and name='([^']+)'/.exec(q)?.[1];
      return Response.json({files:[...folders.values(),...files.values()].filter(entry=>
        entry.parents.includes(parent) && (!name||entry.name===name)
        && (!q.includes(' and mimeType=')||entry.mimeType===rootType))});
    }
    const id = url.pathname.split('/').pop();
    if (heldRead?.id===id) {
      const gate=heldRead.gate;heldRead=null;
      await gate.wait();
    }
    const entry = folders.get(id)||files.get(id);
    return entry?Response.json(entry):new Response(null,{status:404});
  }
  let handler;
  script.runInNewContext({
    Request,Response,URL,URLSearchParams,AbortSignal,TextEncoder,crypto:webcrypto,
    console:{error(){}},fetch:driveFetch,
    Deno:{env:{get:name=>name},serve:callback=>{handler=callback}},
    createClient:(_url,key,opts)=>{
      if(key==='SUPABASE_SERVICE_ROLE_KEY')return {from:query,rpc:(_name,args)=>rpc(args?.p_actor,_name,args)};
      const user = members.get(opts.global.headers.Authorization);
      return {auth:{getUser:async()=>({data:{user}})},rpc:(name,args)=>rpc(user?.id,name,args)};
    }
  });
  const call = async (action,body={},actor='player1') => {
    const response = await handler(new Request('https://edge.test',{
      method:'POST',headers:{Authorization:actor},
      body:JSON.stringify({action,group_id:group,...body})
    }));
    return {status:response.status,...await response.json()};
  };
  return {
    folders,links,setup,files,rows,uploads,creates,folder,call,extraBoundaries,retired,
    root(id){rootId=id;version++}, driveFailure(status){apiStatus=status},
    failComplete(){failComplete=true}, failResponse(){loseCreateResponse=true},
    googleCalls:()=>calls,
    holdCreation(){heldCreation=barrier();return heldCreation;},
    holdRead(id){const gate=barrier();heldRead={id,gate};return gate;},
    synchronizeGeneration() {
      let release, waiting = 0;
      const gate = new Promise(resolve=>{release=resolve});
      generateBarrier = () => {
        if(++waiting===2){generateBarrier=null;release();}
        return gate;
      };
    },
    completeUpload() {
      const upload = uploads.at(-1);
      const file = {...upload,mimeType:'video/mp4',size:'64'};
      files.set(file.id,file);
      return file;
    },
  };
}

test('existing folder is used unchanged, and an unavailable folder is not replaced',async()=>{
  const f=edgeFixture();
  f.links.set(p1,old);
  f.folders.set(old,f.folder(old,'Dossier historique'));
  f.root(null);
  assert.equal((await f.call('init_upload',video)).drive_folder_id,old);
  assert.equal(f.creates.length,0);
  f.folders.delete(old);
  assert.equal((await f.call('init_upload',video)).code,'folder_unavailable');
  assert.equal(f.links.get(p1),old);
});

test('first upload provisions and finalizes an exact Drive ID; second upload reuses the folder',async()=>{
  const f=edgeFixture();
  const first=await f.call('init_upload',{...video,player_id:p2});
  assert.equal(first.status,200);
  assert.equal(f.links.get(p1),first.drive_folder_id);
  assert.deepEqual(f.creates[0].appProperties,{kinballGroup:group,kinballPlayer:p1});
  assert.equal(f.creates[0].name,'Alex');
  assert.equal((await f.call('finalize_upload',{upload_ticket:first.upload_ticket})).code,'upload_not_found');
  const originalId=f.uploads.at(-1).id;
  assert.equal((await f.call('resume_upload',{upload_ticket:first.upload_ticket})).status,200);
  assert.equal(f.uploads.at(-1).id,originalId);
  const completed=f.completeUpload();
  f.files.set('anotherSameName',{...completed,id:'anotherSameName'});
  const args={upload_ticket:first.upload_ticket,title:'Vidéo'};
  const finalized=await f.call('finalize_upload',args);
  assert.equal(finalized.drive_file_id,originalId);
  assert.equal(f.rows.get(completed.id).title,'Vidéo');
  f.rows.get(completed.id).status='seen';
  assert.equal((await f.call('finalize_upload',args)).video_id,finalized.video_id);
  assert.equal(f.rows.get(completed.id).status,'seen');
  assert.equal((await f.call('init_upload',video)).drive_folder_id,first.drive_folder_id);
  assert.equal(f.creates.length,1);
});

test('a cached client can finalize a marked upload but cannot claim an unmarked historical file',async()=>{
  const f=edgeFixture();
  const {upload_protocol:ignored,...legacy}=video;
  f.links.set(p1,old);
  f.folders.set(old,f.folder(old,'Dossier historique',[root]));
  const historical={id:'legacyHistoricalVideo',name:legacy.file_name,parents:[old],mimeType:'video/mp4',size:'64'};
  f.files.set(historical.id,historical);
  assert.equal((await f.call('finalize_upload',legacy)).code,'upload_not_found');
  assert.equal((await f.call('init_upload',legacy)).status,200);
  const completed=f.completeUpload();
  assert.equal((await f.call('finalize_upload',legacy)).drive_file_id,completed.id);
  assert.equal(f.rows.has(historical.id),false);
  assert.equal((await f.call('init_upload',legacy)).status,200);
  f.completeUpload();
  assert.equal((await f.call('finalize_upload',legacy)).code,'upload_ambiguous');
});

test('sync detects an unavailable root and never descends into another player’s linked folder',async()=>{
  const f=edgeFixture();
  f.folders.delete(root);
  assert.equal((await f.call('init_upload',video)).code,'root_unavailable');
  assert.equal(f.setup.get(p1).issue,'root_unavailable');
  f.links.set(p1,old);
  f.folders.set(old,f.folder(old,'Joueur 1'));
  const protectedId='folderForOtherPlayer';
  const accessibleId='unassignedSubfolder';
  f.links.set(p2,protectedId);
  f.folders.set(protectedId,f.folder(protectedId,'Joueur 2',[old]));
  f.folders.set(accessibleId,f.folder(accessibleId,'Archives',[old]));
  for(const [id,parent] of [['visibleVideoId',accessibleId],['protectedVideoId',protectedId]]){
    f.files.set(id,{id,name:id,parents:[parent],mimeType:'video/mp4',size:'64'});
  }
  assert.equal((await f.call('sync')).count,1);
  assert.ok(f.rows.has('visibleVideoId'));
  assert.ok(!f.rows.has('protectedVideoId'));
});

test('simultaneous initializations create one folder and homonyms have distinct folders',async()=>{
  const f=edgeFixture();
  f.synchronizeGeneration();
  const [a,b]=await Promise.all([f.call('init_upload',video),f.call('init_upload',video)]);
  assert.equal(a.status,200);
  assert.equal(b.status,200);
  assert.equal(a.drive_folder_id,b.drive_folder_id);
  assert.equal(f.creates.length,1);
  const other=await f.call('init_upload',video,'player2');
  assert.equal(other.status,200);
  assert.notEqual(other.drive_folder_id,a.drive_folder_id);
  assert.equal(f.creates.length,2);
});

test('a same-name legacy folder is left unlinked until an owner explicitly associates it',async()=>{
  const f=edgeFixture();
  f.folders.set(old,f.folder(old,'Alex',[root]));
  const blocked=await f.call('init_upload',video);
  assert.equal(blocked.code,'legacy_folder');
  assert.equal(f.links.size,0);
  assert.equal(f.creates.length,0);
  assert.equal((await f.call('associate_folder',{player_id:p1,folder_id:old})).status,403);
  const outside='otherGroupFolder0001';
  f.folders.set(outside,f.folder(outside,'Alex',['outside']));
  assert.equal((await f.call('associate_folder',{player_id:p1,folder_id:outside},'owner')).code,'invalid_folder');
  assert.equal((await f.call('associate_folder',{player_id:p1,folder_id:old},'owner')).status,200);
  assert.equal((await f.call('init_upload',video)).drive_folder_id,old);
  assert.equal(f.creates.length,0);
});

test('a configured root cannot be placed inside a player’s associated folder',async()=>{
  const f=edgeFixture();
  const nested='unsafeNestedFolder';
  f.links.set(p2,old);
  f.folders.set(old,f.folder(old,'Joueur 2',[root]));
  f.folders.set(nested,f.folder(nested,'Proposition',[old]));
  assert.equal((await f.call('set_group_root',{folder_id:nested},'owner')).code,'invalid_folder');
  assert.equal(f.links.get(p2),old);
});

test('a root cannot enclose a foreign root or reservation, including one pinned to a former root',async()=>{
  const f=edgeFixture();
  const container='containerFolder0001', foreign='foreignRootFolder01', nested='nestedRootFolder01';
  f.folders.set(container,f.folder(container,'Conteneur'));
  f.folders.set(foreign,f.folder(foreign,'Autre groupe',[container]));
  f.folders.set(nested,f.folder(nested,'Sous-dossier',[foreign]));
  f.extraBoundaries.push({folder_id:foreign,group_id:otherGroup,kind:'root'});
  f.extraBoundaries.push({folder_id:'reservedFolderId01',parent_id:foreign,group_id:otherGroup,kind:'individual'});
  for(const id of [container,nested]) {
    assert.equal((await f.call('set_group_root',{folder_id:id},'owner')).code,'invalid_folder');
  }
});

test('manual linking rejects containment of another individual folder or group root',async()=>{
  const f=edgeFixture();
  const candidate='legacyCandidate001', descendant='descendantFolder01';
  f.folders.set(candidate,f.folder(candidate,'Dossier historique',[root]));
  f.folders.set(descendant,f.folder(descendant,'Espace protégé',[candidate]));
  f.links.set(p2,descendant);
  assert.equal((await f.call('associate_folder',{folder_id:candidate,player_id:p1},'owner')).code,'invalid_folder');
  f.links.delete(p2);
  f.extraBoundaries.push({folder_id:descendant,group_id:otherGroup,kind:'root'});
  assert.equal((await f.call('associate_folder',{folder_id:candidate,player_id:p1},'owner')).code,'invalid_folder');
  assert.equal(f.links.has(p1),false);
});

test('an overlapping topology write cannot commit using a snapshot checked before a concurrent write',async()=>{
  const f=edgeFixture();
  const newRoot='replacementRoot01';
  f.folders.set(newRoot,f.folder(newRoot,'Nouvelle racine'));
  const historical='historyCandidate01';
  f.folders.set(historical,f.folder(historical,'Historique',[root]));
  const gate=f.holdRead(historical);
  const oldRequest=f.call('associate_folder',{player_id:p1,folder_id:historical},'owner');
  await gate.reached;
  assert.equal((await f.call('set_group_root',{folder_id:newRoot},'owner')).status,200);
  gate.finish();
  assert.equal((await oldRequest).code,'folder_conflict');
  assert.equal(f.links.has(p1),false);
});

test('owner can reset an inaccessible abandoned reservation and a late creation cannot publish it',async()=>{
  const f=edgeFixture();
  const newRoot='replacementRoot01';
  f.folders.set(newRoot,f.folder(newRoot,'Nouvelle racine'));
  const gate=f.holdCreation();
  const initial=f.call('init_upload',video);
  await gate.reached;
  const previous=f.setup.get(p1).folder_id;
  assert.equal((await f.call('set_group_root',{folder_id:newRoot},'owner')).status,200);
  assert.equal((await f.call('reset_reservation',{player_id:p1})).status,403);
  assert.equal((await f.call('reset_reservation',{player_id:p1},'owner')).code,'folder_conflict');
  f.folders.delete(root);
  assert.equal((await f.call('reset_reservation',{player_id:p1},'owner')).code,'folder_conflict');
  // Simulate the protected window expiring before Drive returns its delayed response.
  f.setup.get(p1).creating=false;
  assert.equal((await f.call('reset_reservation',{player_id:p1},'owner')).status,200);
  assert.equal(f.retired.has(previous),true);
  gate.finish();
  assert.notEqual((await initial).status,200);
  assert.equal(f.links.has(p1),false);
  assert.equal(f.folders.has(previous),true);
  const fresh=await f.call('init_upload',video);
  assert.equal(fresh.status,200);
  assert.notEqual(fresh.drive_folder_id,previous);
  assert.equal(f.links.get(p1),fresh.drive_folder_id);
  f.folders.get(previous).parents=[fresh.drive_folder_id];
  f.files.set('retiredFolderVideoId',{id:'retiredFolderVideoId',mimeType:'video/mp4',parents:[previous]});
  assert.equal((await f.call('sync')).count,0);
  assert.equal(f.rows.has('retiredFolderVideoId'),false);
});

test('legacy replays preserve review status and metadata, and a sync import can be completed only once',async()=>{
  const f=edgeFixture();
  const {upload_protocol:ignored,...legacy}=video;
  f.links.set(p1,old);
  f.folders.set(old,f.folder(old,'Dossier historique'));
  assert.equal((await f.call('init_upload',legacy)).status,200);
  const file=f.completeUpload();
  assert.equal((await f.call('sync')).count,1);
  const imported=f.rows.get(file.id);
  imported.uploaded_by=null;
  imported.status='reviewed';
  const first=await f.call('finalize_upload',{...legacy,title:'Titre initial',comment:'Commentaire initial'});
  assert.equal(first.status,200);
  assert.equal(imported.uploaded_by,p1);
  assert.equal(imported.status,'reviewed');
  const replay=await f.call('finalize_upload',{...legacy,title:'Rejeu',comment:'À ignorer'});
  assert.equal(replay.video_id,first.video_id);
  assert.deepEqual([imported.title,imported.player_comment,imported.status],['Titre initial','Commentaire initial','reviewed']);
});

test('multistep recovery reuses the persisted ID after an ambiguous Drive response and database failure',async()=>{
  const f=edgeFixture();
  f.failResponse();
  f.failComplete();
  assert.equal((await f.call('init_upload',video)).code,'drive_unavailable');
  const reserved=f.setup.get(p1).folder_id;
  assert.equal((await f.call('init_upload',video)).code,'setup_failed');
  assert.equal(f.links.size,0);
  assert.equal((await f.call('init_upload',video)).drive_folder_id,reserved);
  assert.equal(f.creates.length,1);
});

test('no folder is created on sync or finalize; group, player and ticket boundaries are enforced',async()=>{
  const f=edgeFixture();
  assert.equal((await f.call('sync')).count,0);
  assert.equal((await f.call('finalize_upload',video)).code,'folder_unavailable');
  assert.equal((await f.call('sync',{player_id:p2})).status,403);
  assert.equal((await f.call('init_upload',{...video,group_id:otherGroup})).status,403);
  assert.equal((await f.call('init_upload',video,'expired')).status,401);
  assert.equal(f.googleCalls(),0);
  f.root(null);
  assert.equal((await f.call('init_upload',video)).code,'root_missing');
  assert.equal(f.googleCalls(),0);
  f.root(root);
  f.driveFailure(503);
  assert.equal((await f.call('init_upload',video)).status,503);
  f.driveFailure(0);
  const first=await f.call('init_upload',video);
  await f.call('init_upload',video,'player2');
  assert.equal((await f.call('finalize_upload',{upload_ticket:first.upload_ticket},'player2')).status,403);
  assert.equal((await f.call('resume_upload',{upload_ticket:first.upload_ticket},'player2')).status,403);
});

test('SQL validates active membership, service-only writes, ownership and immutable folder links',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.players(id uuid primary key,display_name text not null);
    create table public.coaching_groups(id uuid primary key);
    create table public.coaching_group_players(group_id uuid,player_id uuid,active boolean,primary key(group_id,player_id));
    create table public.coaching_group_coaches(group_id uuid,user_id uuid,role text,primary key(group_id,user_id));
    create table public.coaching_player_accounts(group_id uuid,player_id uuid,user_id uuid);
    create table public.coaching_player_drive_links(group_id uuid,player_id uuid,drive_folder_id text,feedback_doc_id text,primary key(group_id,player_id));
    create table public.coaching_player_videos(drive_file_id text);
    create function private.is_group_coach(id uuid) returns boolean language sql stable as $$
      select exists(select 1 from public.coaching_group_coaches where group_id=id and user_id=auth.uid()) $$;
    create function public.register_my_player_video(uuid,text,text,text,bigint,text,text) returns uuid language sql as $$ select null::uuid $$;
    insert into public.coaching_groups values ('${group}'),('${otherGroup}');
    insert into public.players values ('${p1}','Alex'),('${p2}','Alex');
    insert into public.coaching_group_players values ('${group}','${p1}',true),('${group}','${p2}',true);
    insert into public.coaching_group_coaches values ('${group}','${owner}','owner'),('${group}','${coach}','coach');
    insert into public.coaching_player_accounts values ('${group}','${p1}','${p1}'),('${group}','${p2}','${p2}');
    insert into public.coaching_player_drive_links values ('${group}','${p2}','${old}','feedback');
  `);
  await db.exec(migration);
  const version=async()=>(await db.query('select public.get_video_drive_topology() as topology')).rows[0].topology.version;
  const write=async (action,actor,player,id,parent=null,target=group,expected=undefined)=>
    (await db.query('select public.write_player_video_drive_setup($1,$2,$3,$4,$5,$6,null,$7) as result',
      [action,actor,target,player,id,parent,expected ?? await version()])).rows[0].result;
  const read=async name=>(await db.query(name)).rows;
  await db.exec(`set role authenticated; set request.jwt.claim.sub='${p1}'`);
  assert.equal((await read(`select * from public.get_player_video_config('${group}')`))[0].player_id,p1);
  await assert.rejects(read(`select * from public.get_player_video_config('${group}','${p2}')`),{code:'42501'});
  await assert.rejects(read(`select * from public.get_player_video_config('${otherGroup}')`),{code:'42501'});
  await assert.rejects(read(`select public.get_group_video_drive_setup('${group}')`),{code:'42501'});
  await assert.rejects(read('select * from public.coaching_group_drive_roots'),{code:'42501'});
  await assert.rejects(write('reserve',p1,p1,'newFolderIdentifier',root),{code:'42501'});
  await assert.rejects(read('select public.register_my_player_video(null,null,null,null,null,null,null)'),{code:'42501'});
  await db.exec('reset role; set role service_role');
  await assert.rejects(write('root',coach,null,root),{code:'42501'});
  await assert.rejects(write('root',owner,null,root,null,otherGroup),{code:'42501'});
  const stale=await version();
  await write('root',owner,null,root);
  await assert.rejects(write('root',owner,null,'staleRootIdentifier',null,group,stale),{code:'40001'});
  await assert.rejects(write('manual',owner,p1,old,root),{code:'23505'});
  await assert.rejects(write('reserve',p1,p2,'newFolderIdentifier',root),{code:'42501'});
  const reserved=await write('reserve',p1,p1,'newFolderIdentifier',root);
  assert.equal((await write('reserve',p1,p1,'otherCandidateId',root)).folder_id,reserved.folder_id);
  await assert.rejects(write('manual',owner,p1,'otherCandidateId',root),{code:'40001'});
  await write('root',owner,null,'newRootIdentifier');
  await assert.rejects(write('complete',p1,p1,reserved.folder_id,'newRootIdentifier'),{code:'42501'});
  await write('complete',p1,p1,reserved.folder_id,root);
  await assert.rejects(write('manual',owner,p1,'otherCandidateId','newRootIdentifier'),{code:'23505'});
  const third='20000000-0000-4000-8000-000000000003';
  await db.exec(`reset role; insert into public.players values ('${third}','Sam');
    insert into public.coaching_group_players values ('${group}','${third}',true);
    insert into public.coaching_player_accounts values ('${group}','${third}','${third}');
    set role service_role`);
  const blocked=await write('reserve',third,third,'abandonedFolderId','newRootIdentifier');
  await write('begin_create',third,third,blocked.folder_id,blocked.parent_id);
  await write('root',owner,null,'replacementRootId');
  await assert.rejects(write('reset',coach,third,blocked.folder_id,blocked.parent_id),{code:'42501'});
  await assert.rejects(write('reset',owner,third,blocked.folder_id,blocked.parent_id),{code:'40001'});
  await db.exec("reset role; update public.coaching_player_drive_setup set creating_until=now()-interval '1 second'; set role service_role");
  await write('reset',owner,third,blocked.folder_id,blocked.parent_id);
  await assert.rejects(write('complete',third,third,blocked.folder_id,blocked.parent_id),{code:'42501'});
  await assert.rejects(write('manual',owner,third,blocked.folder_id,'replacementRootId'),{code:'23505'});
  await write('manual',owner,third,'freshFolderIdentity','replacementRootId');
  await db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${coach}'`);
  const dashboard=(await read(`select public.get_group_video_drive_setup('${group}') as result`))[0].result;
  assert.equal(dashboard.can_manage,false);
  assert.equal(dashboard.root_id,null);
  assert.ok(dashboard.players.every(player=>player.state==='associated'));
  await db.exec(`reset role; update public.coaching_group_players set active=false where player_id='${p1}'`);
  await db.exec(`set role authenticated; set request.jwt.claim.sub='${p1}'`);
  await assert.rejects(read(`select * from public.get_player_video_config('${group}')`),{code:'42501'});
  await db.exec(`set request.jwt.claim.sub='${coach}'`);
  assert.equal((await read(`select player_id from public.get_player_video_config('${group}','${p1}')`))[0].player_id,p1);
  await db.exec('reset role');
  assert.equal((await read(`select feedback_doc_id from public.coaching_player_drive_links where player_id='${p2}'`))[0].feedback_doc_id,'feedback');
});

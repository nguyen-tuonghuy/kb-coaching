const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');

const source=readFileSync(join(__dirname,'../supabase/functions/player-drive/index.ts'),'utf8');
const code=stripTypeScriptTypes(source.replace(/^import .+;$/gm,''));
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [coach,player,other,group,target,second]=[1,2,3,4,5,6].map(id);
const base={group_id:group,player_id:target,file_name:'mobile.mp4',mime_type:'video/mp4',size_bytes:123};

function sandbox(){
  const state={uid:coach,active:true,staff:true,folder:'folder',files:[],videos:[],reads:[],calls:0};
  const userDb={
    auth:{getUser:async()=>({data:{user:{id:state.uid}}})},
    rpc:async(name,args)=>{
      assert.equal(name,'get_player_video_config');
      if(!args.p_player_id&&state.uid!==(state.account||player))return {error:{}};
      return {data:[{player_id:args.p_player_id||state.target||target,drive_folder_id:state.folder}]};
    }
  };
  const admin={from(table){
    const filters={};
    const q={
      select(){return q;},
      eq(k,v){filters[k]=v;return q;},
      async maybeSingle(){
        const rows={
          coaching_group_coaches:state.staff?[{group_id:group,user_id:coach},{group_id:group,user_id:other}]:[],
          coaching_group_players:[target,second].map(player_id=>({group_id:group,player_id,active:state.active})),
          coaching_player_videos:state.videos,
        }[table];
        return {data:rows.find(row=>Object.entries(filters).every(([k,v])=>row[k]===v))};
      },
      insert(row){
        if(table==='coaching_player_video_reads'){
          if(state.failRead)throw Error('read unavailable');
          state.reads.push({...row});
          return {};
        }
        assert.equal(table,'coaching_player_videos');
        return {select:()=>({single:async()=>{
          if(state.videos.some(v=>v.drive_file_id===row.drive_file_id))return {error:{code:'23505'}};
          const video={...row,id:id(50+state.videos.length)};
          state.videos.push(video);
          return {data:video};
        }})};
      },
      async upsert(row,options){
        assert.equal(options.ignoreDuplicates,true);
        if(!state.videos.some(v=>v.drive_file_id===row.drive_file_id))state.videos.push({...row});
      }
    };
    return q;
  }};
  let handler;
  vm.runInNewContext(code,{
    URL,Response,URLSearchParams,TextEncoder,crypto:webcrypto,console:{warn(){}},
    Deno:{env:{get:k=>'mock-'+k},serve:cb=>{handler=cb;}},
    createClient:(_,key)=>key==='mock-SUPABASE_ANON_KEY'?userDb:admin,
    fetch:async(url,request)=>{
      state.calls++;
      if(String(url)==='https://oauth2.googleapis.com/token')return Response.json({access_token:'test'});
      if(String(url).startsWith('https://www.googleapis.com/upload/')){
        const attrs=JSON.parse(request.body);
        state.files.push({...attrs,id:'file-'+state.files.length,createdTime:new Date().toISOString(),
          mimeType:request.headers['X-Upload-Content-Type'],size:request.headers['X-Upload-Content-Length']});
        return new Response(null,{headers:{Location:'https://www.googleapis.com/upload/mock'}});
      }
      assert.equal(url.pathname,'/drive/v3/files');
      assert.match(url.searchParams.get('fields'),/appProperties/);
      assert.match(url.searchParams.get('q'),new RegExp("'"+state.folder+"' in parents"));
      state.onList?.();
      return Response.json({files:state.files});
    },
  });
  state.call=async(action,overrides={},expected=200)=>{
    const res=await handler(new Request('https://edge.test',{method:'POST',
      headers:{authorization:'Bearer test'},body:JSON.stringify({...base,action,...overrides})}));
    const body=await res.json();
    assert.equal(res.status,expected,JSON.stringify(body));
    return body;
  };
  return state;
}

test('coach upload requires staff and an active target in this group at both stages',async()=>{
  const s=sandbox();
  for(const payload of [{group_id:id(90)},{player_id:id(91)}]){
    await s.call('init_upload',payload,403);
  }
  for(const payload of [{mime_type:'text/html'},{size_bytes:-1},{player_id:''},{size_bytes:1.2}]){
    await s.call('init_upload',payload,400);
  }
  s.uid=player;
  await s.call('init_upload',{},403);
  s.uid=coach;s.active=false;
  await s.call('init_upload',{},403);
  assert.equal(s.calls,0);
  s.active=true;
  const {upload_id}=await s.call('init_upload');
  s.staff=false;
  await s.call('finalize_upload',{upload_id},403);
  s.staff=true;s.active=false;
  await s.call('finalize_upload',{upload_id},403);
  s.active=true;
  s.onList=()=>{s.staff=false;};
  await s.call('finalize_upload',{upload_id},403);
  assert.equal(s.videos.length,0);
});

test('same-name uploads are bound to actor, target, folder, upload and file attributes',async()=>{
  const s=sandbox();
  const {upload_id}=await s.call('init_upload');
  const next=await s.call('init_upload');
  assert.notEqual(upload_id,next.upload_id);
  assert.deepEqual(Object.keys(s.files[0].appProperties),['kcCoachUpload']);
  assert.match(s.files[0].appProperties.kcCoachUpload,/^[a-f0-9]{64}$/);
  assert.deepEqual(s.files[0].parents,['folder']);
  await s.call('finalize_upload',{},400);
  for(const diff of [{upload_id:id(99)},{player_id:second},{mime_type:'video/webm'},{size_bytes:42},{file_name:'other.mp4'}]){
    await s.call('finalize_upload',{upload_id,...diff},409);
  }
  s.uid=other;
  await s.call('finalize_upload',{upload_id},409);
  s.uid=coach;s.folder='new-folder';
  await s.call('finalize_upload',{upload_id},409);
  s.folder='folder';
  await s.call('sync');
  assert.equal(s.videos.length,0);
  const completed=await s.call('finalize_upload',{upload_id,title:'test',comment:'not from the player'});
  assert.equal(completed.drive_file_id,'file-0');
  assert.equal(s.videos[0].uploaded_by,coach);
  assert.equal(s.videos[0].status,'new');
  assert.equal(s.videos[0].player_comment,null);
  assert.deepEqual(s.reads,[{video_id:completed.video_id,user_id:coach}]);
  s.videos[0].status='reviewed';
  const retry=await s.call('finalize_upload',{upload_id,title:'changed'});
  assert.deepEqual(retry,completed);
  assert.equal(s.videos[0].status,'reviewed');
  assert.equal(s.videos[0].title,'test');
  assert.equal(s.reads.length,1);
  s.failRead=true;
  await s.call('finalize_upload',{upload_id:next.upload_id});
  assert.equal(s.videos.length,2);
});

test('a Drive ID indexed by someone else is never overwritten or returned',async()=>{
  const s=sandbox();
  const {upload_id}=await s.call('init_upload');
  const existing={drive_file_id:s.files[0].id,player_id:target,group_id:group,status:'seen',uploaded_by:null};
  s.videos.push({...existing});
  await s.call('finalize_upload',{upload_id},409);
  assert.deepEqual(s.videos,[existing]);
  assert.deepEqual(s.reads,[]);
});

test('signed player flow preserves comments, avoids coach collisions and permits delayed manual sync',async()=>{
  const s=sandbox();
  await s.call('init_upload');
  s.uid=player;
  const legacy={player_id:undefined};
  assert.match((await s.call('finalize_upload',legacy,400)).error,/Recharge/);
  const calls=s.calls;
  const rejected=await s.call('init_upload',legacy,409);
  assert.equal(rejected.code,'reload_required');
  assert.match(rejected.error,/Recharge/);
  assert.equal(s.calls,calls);
  const init=await s.call('init_upload',{...legacy,signed_upload:true});
  assert.match(init.upload_id,/^[0-9a-f-]{36}$/);
  assert.match(s.files[1].appProperties.kcPlayerUpload,/^[a-f0-9]{64}$/);
  await s.call('sync',legacy);
  assert.equal(s.videos.length,0);
  const v=await s.call('finalize_upload',{...legacy,upload_id:init.upload_id,comment:'player comment'});
  assert.equal(v.drive_file_id,'file-1');
  assert.equal(s.videos[0].player_comment,'player comment');
  assert.equal(s.videos[0].uploaded_by,player);
  assert.deepEqual(s.reads,[]);
  await s.call('init_upload',{...legacy,signed_upload:true});
  s.files[2].createdTime=new Date(Date.now()-6*60000).toISOString();
  await s.call('sync',legacy);
  assert.equal(s.videos.length,2);
  assert.equal(s.videos[1].drive_file_id,'file-2');
  assert.equal(s.videos[1].status,'seen');
});

test('players cannot claim legacy, unrelated, ambiguous or stale Drive deposits',async()=>{
  const s=sandbox();
  s.uid=player;
  const self={player_id:undefined};
  const {upload_id}=await s.call('init_upload',{...self,signed_upload:true});
  const finalize={...self,upload_id};
  const [file]=s.files;
  s.files=[{...file,id:'legacy',appProperties:{kcPlayerUpload:'1'}},
    {...file,id:'manual',appProperties:undefined}];
  await s.call('finalize_upload',finalize,409);
  s.files.push(file,{...file,id:'duplicate'});
  await s.call('finalize_upload',finalize,409);
  s.files.pop();
  for(const diff of [{group_id:id(90)},{upload_id:id(99)},{mime_type:'video/webm'},{size_bytes:42},{file_name:'other.mp4'}]){
    await s.call('finalize_upload',{...finalize,...diff},409);
  }
  s.account=s.uid=other;
  await s.call('finalize_upload',finalize,409);
  s.account=s.uid=player;
  s.folder='new-folder';
  await s.call('finalize_upload',finalize,409);
  s.folder='folder';
  s.target=second;
  await s.call('finalize_upload',finalize,409);
  s.target=target;
  s.onList=()=>{s.target=second;};
  await s.call('finalize_upload',finalize,403);
  assert.deepEqual(s.videos,[]);
  s.onList=null;
  s.target=target;
  await s.call('sync',self);
  assert.deepEqual(s.videos.map(v=>v.drive_file_id),['manual']);
  s.files[0].createdTime=new Date(Date.now()-6*60000).toISOString();
  await s.call('sync',self);
  assert.deepEqual(s.videos.map(v=>v.drive_file_id),['manual','legacy']);
  assert.ok(s.videos.every(v=>v.uploaded_by==null));
  assert.equal((await s.call('finalize_upload',finalize)).drive_file_id,file.id);
});

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {stripTypeScriptTypes}=require('node:module');
const {createHmac}=require('node:crypto');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../supabase/functions/reference-video-stream/index.ts'),'utf8').replace(/^import .*;$/gm,'');
const group='00000000-0000-4000-8000-000000000001';
function handler({authenticated=true,visible=true}={}){
  let run,filters={};
  const query={select(){return query},eq(key,value){filters[key]=value;return query},maybeSingle:async()=>{
    assert.deepEqual(filters,{group_id:group,drive_id:'test-video',kind:'video'});
    return {data:visible?{drive_id:'test-video'}:null,error:null};
  }};
  const ctx={Deno:{serve:fn=>run=fn,env:{get:key=>key==='KINBALL_WORKER_SECRET'?'mock-secret':'mock'}},
    createClient:()=>({auth:{getUser:async()=>({data:{user:authenticated?{id:'test-user'}:null},error:null})},from:()=>query}),
    Response,Request,URL,TextEncoder,crypto,Date};
  new vm.Script(stripTypeScriptTypes(source)).runInNewContext(ctx);
  return (auth='Bearer token',data={group_id:group,drive_id:'test-video'})=>run(new Request('https://test.invalid',{method:'POST',headers:auth?{Authorization:auth}:{},body:JSON.stringify(data)}));
}
test('signature compatible avec le worker, après contrôle RLS exact',async()=>{
  const r=await handler()();
  assert.equal(r.status,200);
  const {stream_url}=await r.json(),url=new URL(stream_url);
  const exp=url.searchParams.get('exp');
  assert.equal(url.searchParams.get('file'),'test-video');
  assert.equal(url.searchParams.get('sig'),createHmac('sha256','mock-secret').update('test-video.'+exp).digest('hex'));
});
test('aucune signature pour session invalide, accès refusé ou paramètres malformés',async()=>{
  assert.equal((await handler({authenticated:false})()).status,401);
  assert.equal((await handler()('')).status,401);
  assert.equal((await handler({visible:false})()).status,404);
  assert.equal((await handler()('Bearer token',{group_id:group,drive_id:'other/path'})).status,400);
});

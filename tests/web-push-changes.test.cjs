const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const worker = readFileSync(join(__dirname,'../service-worker.js'),'utf8');
const scope = 'https://test.example/kb-coaching/';
const device = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const subscription = {endpoint:'private',keys:{auth:'secret'}};

function fixture() {
  const handlers = {};
  const f = {device,windows:[],now:Date.now(),writes:0};
  vm.runInNewContext(worker,{
    URL, Response, Date:{now:()=>f.now},
    self:{
      registration:{scope}, addEventListener:(name,fn)=>{handlers[name]=fn;},
      navigator:{locks:{request:(_name,fn)=>{f.beforeLock?.();return fn();}}},
    },
    clients:{matchAll:async()=>f.windows},
    caches:{open:async name=>{
      assert.equal(name,'kc-device-binding-v1');
      if(f.failed)throw new Error('cache unavailable');
      return {
        match:async key=>{
          if(key.href===scope+'__push-device')return f.device ? new Response(f.device) : undefined;
          assert.equal(key.href,scope+'__push-changes');
          if(f.history)return new Response(JSON.stringify(f.history));
        },
        put:async (key,response)=>{
          assert.equal(key.href,scope+'__push-changes');
          f.history=await response.json();
          f.writes++;
        },
      };
    }},
  });
  f.change=async data=>{
    let done;
    handlers.pushsubscriptionchange({...data,waitUntil:promise=>{done=promise;}});
    assert.ok(done);
    await done;
  };
  return f;
}

test('closed pages retain only recent device-scoped signal times and types',async()=>{
  const f=fixture();
  const at=f.now;
  f.history={device,events:[
    {at:at-30*86400000,type:'lost'},{at:at+1,type:'renewed'},{at,type:'private'},
    {at:at-1,type:'renewed',...subscription},null,
  ]};
  await f.change({oldSubscription:subscription});
  f.now++;
  await f.change({oldSubscription:subscription,newSubscription:subscription});
  f.now++;
  await f.change({});
  assert.deepEqual(f.history,{device,events:[
    {at:at+2,type:'unknown'},{at:at+1,type:'renewed'},{at,type:'lost'},{at:at-1,type:'renewed'},
  ]});
  for(let i=0;i<10;i++){f.now++;await f.change({newSubscription:subscription});}
  assert.equal(f.history.events.length,8);
  assert.equal(f.history.events.at(-1).at,f.now-7);
  assert.doesNotMatch(JSON.stringify(f.history),/private|secret/);
});

test('missing and changing bindings cannot share a diagnostic history',async()=>{
  const f=fixture();
  f.device='';
  await f.change({});
  f.device=device;
  f.beforeLock=()=>{f.device=other;};
  await f.change({});
  assert.equal(f.writes,0);
  f.history={device,events:[{at:f.now,type:'lost'}]};
  await f.change({newSubscription:subscription});
  assert.deepEqual(f.history,{device:other,events:[{at:f.now,type:'renewed'}]});
});

test('cache failure preserves the in-scope change signal without exposing subscriptions',async()=>{
  const f=fixture(), signals=[];
  f.failed=true;
  f.windows=[scope+'index.html','https://test.example/another/'].map(url=>({url,postMessage:data=>signals.push(data)}));
  await f.change({oldSubscription:subscription,newSubscription:subscription});
  assert.equal(JSON.stringify(signals),'[{"type":"kc-push-change"}]');
});

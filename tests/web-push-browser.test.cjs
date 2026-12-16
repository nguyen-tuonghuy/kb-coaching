const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const source = name => readFileSync(join(__dirname, '..', name), 'utf8');
const user = '00000000-0000-4000-8000-000000000001';
const otherUser = '00000000-0000-4000-8000-000000000002';
const device = '00000000-0000-4000-8000-000000000003';
const eventId = '00000000-0000-4000-8000-000000000004';
const group = '00000000-0000-4000-8000-000000000005';
const scope = 'https://test.example/kb-coaching/';

test('service worker preserves activation, filters device and safely routes clicks', async () => {
  const handlers = {}, shown = [], focused = [], opened = [], deleted = [];
  let binding = device, windows = [], receipt;
  const workerNavigator = {locks:{request:(_key,fn)=>fn()}};
  const registration = {
    scope, showNotification(title, options) { shown.push({ title, ...options }); },
  };
  vm.runInNewContext(source('service-worker.js'), {
    URL, URLSearchParams, Response,
    self: { addEventListener: (name, fn) => { handlers[name] = fn; }, navigator:workerNavigator, registration, clients: { claim: async () => {} } },
    caches: {
      keys: async () => ['kinball-coach-old', 'kc-device-binding-v1'],
      delete: async key => deleted.push(key),
      open: async () => ({ match: async () => ({ text: async () => binding }),
        put: async (key,value) => {receipt=await value.json();} }),
    },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async url => opened.push(url) },
  });
  const invoke = (name, event) => handlers[name]({ ...event, waitUntil: promise => { event.promise = promise; } }) || event.promise;
  await invoke('activate', {});
  assert.deepEqual(deleted, ['kinball-coach-old']);
  const signals=[];
  windows=[scope+'index.html','https://test.example/another/'].map(url=>({url,postMessage:data=>signals.push(data)}));
  await invoke('pushsubscriptionchange',{oldSubscription:{endpoint:'private'}});
  assert.equal(JSON.stringify(signals),'[{"type":"kc-push-change"}]');
  windows=[];
  const payload = { id: eventId, device, kind: 'message', group, body: 'private', url: 'https://outside.test' };
  await invoke('push', { data: { json: () => ({ ...payload, device: otherUser }) } });
  assert.equal(shown.length, 0);
  await invoke('push', { data: { json: () => payload } });
  assert.equal(shown[0].title, 'Nouveau message');
  assert.equal(shown[0].tag, eventId);
  assert.deepEqual(Object.keys(receipt).sort(),['at','device']);
  assert.equal(receipt.device,device);
  assert.doesNotMatch(JSON.stringify(shown[0]), /private|outside/);

  await invoke('notificationclick', { notification: { ...shown[0], close() {} } });
  const target = scope + 'index.html?player_group=' + group + '#player-messages';
  assert.deepEqual(opened, [target]);

  windows = [{ url: scope + 'index.html', navigate: async url => ({ focus: async () => focused.push(url) }) }];
  await invoke('notificationclick', { notification: { ...shown[0], close() {} } });
  assert.deepEqual(focused, [target]);
  await invoke('push', { data: { json: () => ({ ...payload, kind: 'collection' }) } });
  await invoke('notificationclick', { notification: { ...shown[1], close() {} } });
  const collectionTarget = scope + 'index.html?player_group=' + group + '#player-results';
  assert.deepEqual(focused, [target, collectionTarget]);
  await invoke('push', { data: { json: () => ({ ...payload, kind: 'video', staff: true, player: otherUser }) } });
  assert.equal(shown[2].title, 'Nouvelle vidéo d’un joueur');
  await invoke('notificationclick', { notification: { ...shown[2], close() {} } });
  const coachVideoTarget = scope + 'videos.html?group=' + group + '&player=' + otherUser;
  assert.deepEqual(focused, [target, collectionTarget, coachVideoTarget]);
  binding = otherUser;
  await invoke('notificationclick', { notification: { ...shown[0], close() {} } });
  assert.deepEqual(focused, [target, collectionTarget, coachVideoTarget]);
  binding = device;
  delete workerNavigator.locks;
  const before = shown.length;
  await invoke('push', { data: { json: () => payload } });
  assert.equal(shown.length,before);

});

function pushFixture(t) {
  const values = new Map(), rows = new Map(), rpcCalls = [], saved = [];
  let subscription = null, bound = '', permissionRequests = 0, unsubscribed = 0, created = 0;
  let sessionOwner = user, sessionId = 'session-1', unavailable = false, locks = Promise.resolve();
  let heldRegister, failRegister = false, failRead = false, pendingRecovery, failRecovery = false;
  const withLock = fn => {const work=locks.then(fn);locks=work.catch(()=>{});return work;};
  let subscriptionBlocked = false, cacheFailure = false, deleteFailure = false, unsubscribeFailure = false, closeFailure = false;
  const notices = [];
  const permission = { permission:'default', async requestPermission() {
    permissionRequests++; return (this.permission = 'granted');
  }};
  const registration = {
    scope, active:true, getNotifications:async () => {if(closeFailure)throw new Error("notices");return [...notices];},
    pushManager: {
      getSubscription:async () => subscription,
      subscribe:async () => {
        if (subscriptionBlocked) throw Object.assign(new Error('gesture'),{name:'NotAllowedError'});
        return newSubscription();
      },
    },
  };
  function newSubscription() {
    subscription = {
      endpoint:'https://fcm.googleapis.com/fcm/send/demo-' + ++created,
      toJSON:() => ({keys:{p256dh:'public',auth:'auth'}}),
      unsubscribe:async () => {if(unsubscribeFailure)throw new Error("unsubscribe");subscription=null;unsubscribed++;return true;},
    };
    return subscription;
  }
  const query = {
    select() {return query;}, eq() {return query;},
    maybeSingle:async () => ({data:{training:false}}),
    upsert:async data => {saved.push(data);return {};},
  };
  const db = {
    auth:{getSession:async () => ({
      data:{session:sessionOwner?{user:{id:sessionOwner},access_token:'x.'+Buffer.from(JSON.stringify({session_id:sessionId})).toString('base64url')+'.x'}:null},
    })},
    from:() => query,
    rpc(name,args) {
      rpcCalls.push({name,args});
      const result = Promise.resolve().then(async () => {
        if (unavailable) return {error:new Error('offline')};
        const key = 'B' + 'a'.repeat(86);
        const row = rows.get(args?.p_proof);
        if (name==='web_push_public_key') return {data:key};
        if (name==='web_push_device_state') return {data:{key,state:row?.state||'missing',id:row?.id,matches:row?.endpoint===args.p_endpoint,recovery_pending:!!pendingRecovery}};
        if (name==='claim_web_push_recovery') {
          if (failRecovery) return {error:new Error('offline')};
          const data=pendingRecovery;
          if (!data?.deferred) pendingRecovery=null;
          return {data};
        }
        if (name==='register_web_push') {
          if (failRegister) return {error:{code:'23505'}};
          if (heldRegister) {
            const hold = heldRegister;
            heldRegister = null;
            hold.enter();
            await hold.wait;
          }
          const id = row?.id || (rows.size ? otherUser : device);
          rows.set(args.p_proof,{owner:args.p_owner,endpoint:args.p_endpoint,id,state:'active',key:args.p_p256dh});
          return {data:id};
        }
        if (name==='disable_web_push' && row) row.state='revoked';
        return {data:null};
      });
      result.abortSignal = () => result;
      return result;
    },
  };
  const storage = {
    getItem:key=>{if(failRead)throw new Error('storage');return values.get(key)??null;},
    setItem:(key,value)=>values.set(key,value),
    removeItem:key=>values.delete(key),
  };
  function browserTab(withLocks=true) {
    const shell = source('js/shared/page-shell.js').match(/"webPushSettings": `([\s\S]*?)`,/)[1];
    const dom = new JSDOM(shell,{url:scope,runScripts:'outside-only'});
    t.after(() => dom.window.close());
    const w=dom.window;
    Object.defineProperty(w.crypto,'subtle',{value:crypto.subtle});
    const dialog=w.document.querySelector('dialog');
    dialog.showModal=()=>{dialog.open=true;};
    dialog.close=()=>{dialog.open=false;};
    w.eval(source('js/web-push-settings.js').replace(/^export /gm,'')+'\nwindow.pushSettings={openSettings,reconcileDevice};');
    Object.assign(w,{
      isSecureContext:true,PushManager:{},Notification:permission,Response,AbortSignal,TextEncoder,
      caches:{open:async()=>({
        put:async (_key,value)=>{if(cacheFailure)throw new Error("cache");bound=await value.text();},
        match:async()=>bound?new Response(bound):undefined,
        delete:async()=>{if(cacheFailure || deleteFailure)throw new Error('cache');bound='';},
      })},
    });
    Object.defineProperty(w,'localStorage',{value:storage});
    const worker = Object.assign(new w.EventTarget(),{controller:{}, getRegistration:async()=>registration, register:async()=>({update:async()=>{}})});
    Object.defineProperty(w.navigator,'serviceWorker',{value:worker});
    if(withLocks)Object.defineProperty(w.navigator,'locks',{value:{request(_name,fn){return withLock(fn);}}});
    w.eval(source('js/pwa.js').replace("  const pushModule = () => import('./web-push-settings.js');",
      '  window.testLifecycle = lifecycle; const pushModule = async () => window.pushSettings;'));
    return {
      w,dialog,
      open(owner=user){dialog.close();w.pushSettings.openSettings(db,owner,w.testLifecycle);},
      reconcile:(owner=sessionOwner)=>w.KinballWebPush.reconcile(owner,db),
      disconnect:(owner=sessionOwner)=>w.KinballWebPush.disconnect(db,owner),
      click:async action=>{
        const button=dialog.querySelector(`[data-push-action="${action}"]`);
        assert.equal(button.disabled,false);
        await button.onclick();
      },
      button:action=>dialog.querySelector(`[data-push-action="${action}"]`),
      status:()=>dialog.querySelector('[role=status]').textContent,
      local:()=>w.testLifecycle.storedDevice(),
    };
  }
  return {
    browserTab,db,permission,rows,rpcCalls,saved,newSubscription,withLock,
    storageFailure(value){failRead=value;},
    recovery(value,fail=false){pendingRecovery=value;failRecovery=fail;},
    conflictingEndpoint(value){failRegister=value;},
    holdRegistration(){
      let enter, release;
      const entered = new Promise(resolve=>{enter=resolve;});
      const wait = new Promise(resolve=>{release=resolve;});
      heldRegister = {enter,wait};
      return {entered,release};
    },
    get subscription(){return subscription;},
    get bound(){return bound;},
    get unsubscribed(){return unsubscribed;},
    get permissionRequests(){return permissionRequests;},
    get created(){return created;},
    wipeBinding(){bound='';},
    loseSubscription(){subscription=null;},
    setSession(owner,id=sessionId){sessionOwner=owner;sessionId=id;},
    offline(value){unavailable=value;},
    cacheFailure(value){cacheFailure=value;},
    deleteFailure(value){deleteFailure=value;},
    unsubscribeFailure(value){unsubscribeFailure=value;},
    closeFailure(value){closeFailure=value;},
    addNotice(){const notice={data:{device},close(){notices.splice(notices.indexOf(notice),1);}};notices.push(notice);},
    get notices(){return notices.length;},
    needGesture(value){subscriptionBlocked=value;},
    registrations:()=>rpcCalls.filter(call=>call.name==='register_web_push').length,
  };
}

const settle = () => new Promise(resolve=>setImmediate(resolve));

test('activation is explicit; disabling survives reload and no group preference is rewritten',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  await browser.reconcile();
  assert.equal(f.rpcCalls.length,0);
  browser.open();
  await settle();
  assert.equal(f.permissionRequests,0);
  assert.equal(browser.dialog.querySelector('[name=training]').checked,false);
  await browser.click('save');
  assert.equal(f.saved[0].user_id,user);
  await browser.click('enable');
  assert.equal(f.permissionRequests,1);
  assert.equal(f.bound,device);
  await browser.click('test');
  assert.ok(f.rpcCalls.find(call=>call.name==='test_web_push')?.args.p_proof);
  await browser.click('disable');
  assert.equal(f.bound,'');
  assert.equal(f.unsubscribed,1);
  assert.equal(await f.browserTab().reconcile(),'disabled');
  assert.equal(f.registrations(),1);
  assert.equal(f.saved.length,1);
});

test('two tabs repair a missing Supabase row once with the same subscription and proof',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  const sub=f.newSubscription();
  first.w.testLifecycle.rememberDevice({owner:user,proof:device,endpoint:sub.endpoint});
  f.permission.permission='granted';
  assert.deepEqual(await Promise.all([first.reconcile(),f.browserTab().reconcile()]),['active','active']);
  assert.equal(f.registrations(),1);
  assert.equal(first.local().proof,device);
  assert.equal(f.created,1);
  assert.equal(f.unsubscribed,0);
  assert.equal(await f.browserTab().reconcile(),'active');
  assert.equal(f.rpcCalls.filter(call=>call.name==='web_push_device_state').length,1);
  assert.equal(f.rpcCalls.filter(call=>call.name==='report_web_push_repair').length,1);
  assert.equal(f.permissionRequests,0);
});

test('an expired or vanished subscription is renewed, but a transient failure keeps intent and binding',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  f.permission.permission='granted';
  first.open();
  await settle();
  await first.click('enable');
  const proof=first.local().proof;
  first.w.testLifecycle.rememberDevice({...first.local(),checkedAt:0});
  f.offline(true);
  assert.equal(await f.browserTab().reconcile(),'unknown');
  assert.equal(f.bound,device);
  assert.equal(f.unsubscribed,0);
  f.offline(false);
  f.rows.get(proof).state='expired';
  assert.equal(await f.browserTab().reconcile(),'active');
  assert.equal(f.created,2);
  assert.equal(f.unsubscribed,1);
  assert.equal(first.local().proof,proof);
  f.loseSubscription();
  f.needGesture(true);
  assert.equal(await f.browserTab().reconcile(),'repair');
  f.needGesture(false);
  assert.equal(await f.browserTab().reconcile(),'active');
  assert.equal(f.created,3);
  assert.equal(f.permissionRequests,0);
});

test('a session refresh preserves the subscription, and worker binding is repaired without registration',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  f.permission.permission='granted';
  first.open();await settle();await first.click('enable');
  f.setSession(null);
  first.reconcile(null);
  f.setSession(user);
  assert.equal(await f.browserTab().reconcile(),'active');
  f.wipeBinding();
  assert.equal(await f.browserTab().reconcile(),'active');
  assert.equal(f.bound,device);
  assert.equal(f.registrations(),1);
  assert.equal(f.unsubscribed,0);
});

test('explicit logout cannot race a repair and a different account never inherits consent',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  f.permission.permission='granted';
  first.open();await settle();await first.click('enable');
  const proof=first.local().proof;
  first.w.testLifecycle.rememberDevice({...first.local(),checkedAt:0});
  await Promise.all([f.browserTab().reconcile(),first.disconnect()]);
  assert.equal(f.bound,'');
  assert.equal(f.rows.get(proof).state,'revoked');
  assert.equal(await f.browserTab().reconcile(),'disabled'); // old session may still be cached in another tab
  f.setSession(otherUser,'session-other');
  assert.equal(await f.browserTab().reconcile(),'disabled');
  assert.equal(f.bound,'');
  f.setSession(user,'session-2');
  const newTab=f.browserTab();
  assert.equal(await newTab.reconcile(),'active');
  assert.notEqual(newTab.local().proof,proof);
  assert.equal(newTab.local().owner,user);
});

test('direct account change and loss of local storage clear previous worker binding',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  f.permission.permission='granted';
  first.open();await settle();await first.click('enable');
  f.setSession(otherUser,'other');
  assert.equal(await f.browserTab().reconcile(),'disabled');
  assert.equal(f.bound,'');
  assert.equal(f.unsubscribed,1);
  f.setSession(user,'new');
  const newTab=f.browserTab();
  assert.equal(await newTab.reconcile(),'active');
  newTab.w.testLifecycle.rememberDevice(null);
  f.setSession(otherUser,'other');
  assert.equal(await f.browserTab().reconcile(),'disabled');
  assert.equal(f.bound,'');
  assert.equal(f.permissionRequests,0);
});

test('blocked permission and browsers without shared locks keep consent without automatic writes',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  f.permission.permission='granted';
  first.open();await settle();await first.click('enable');
  first.w.testLifecycle.rememberDevice({...first.local(),checkedAt:0});
  f.permission.permission='denied';
  const disabled=f.browserTab();
  assert.equal(await disabled.reconcile(),'blocked');
  assert.equal(f.unsubscribed,0);
  assert.equal(f.registrations(),1);
  f.permission.permission='granted';
  f.rows.clear();
  const fallback=f.browserTab(false);
  assert.equal(await fallback.reconcile(),'noLock');
  assert.equal(f.registrations(),1);
  fallback.open();await settle();
  assert.equal(fallback.dialog.querySelector('[data-push-action=enable]').disabled,true);
  // Even a handler invoked after the button was disabled cannot write a new binding.
  await fallback.dialog.querySelector('[data-push-action=enable]').onclick();
  await fallback.click('disable');
  assert.equal(f.bound,'');
  assert.equal(f.registrations(),1);
  assert.equal(f.created,1);
  assert.equal(f.permissionRequests,0);
});

test('stale account observations cannot detach the current authenticated device',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  f.permission.permission='granted';
  first.open();await settle();await first.click('enable');
  assert.equal(await f.browserTab().reconcile(otherUser),'unknown');
  assert.equal(f.bound,device);
  assert.equal(f.unsubscribed,0);
});

test('returning to a kept-alive page renews a browser-expired subscription on visibility change',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  assert.equal(await browser.reconcile(),'active');
  Object.defineProperty(browser.w.document,'visibilityState',{value:'visible'});
  const before=f.rpcCalls.length;
  browser.w.document.dispatchEvent(new browser.w.Event('visibilitychange'));
  await browser.reconcile();
  assert.equal(f.created,1);
  assert.equal(f.rpcCalls.length,before);
  f.subscription.expirationTime=Date.now()-1;
  browser.w.document.dispatchEvent(new browser.w.Event('visibilitychange'));
  await browser.reconcile();
  assert.equal(f.created,2);
  assert.equal(f.unsubscribed,1);
  assert.equal(f.permissionRequests,0);
});

test('visible checks use the announced deadline even inside the 45s cache and stop on logout',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), w=browser.w;
  dashboard(browser);
  const timers=new Map();
  w.setTimeout=(fn,delay)=>{timers.set(fn,delay);return fn;};
  w.clearTimeout=fn=>timers.delete(fn);
  let now=Date.now();
  w.Date.now=()=>now;
  browser.open();await settle();await browser.click('enable');
  f.subscription.expirationTime=now+12000;
  await browser.reconcile();
  assert.deepEqual([...timers.values()],[12100]);
  assert.equal(f.unsubscribed,0);
  now+=12100;
  const [wake]=timers.keys();
  timers.delete(wake);wake();await browser.reconcile();
  assert.equal(f.unsubscribed,1);
  assert.equal(f.created,2);
  assert.deepEqual([...timers.values()],[900000]);
  const [later]=timers.keys();
  now+=900000;
  timers.delete(later);later();await browser.reconcile();
  assert.equal(f.unsubscribed,1);
  assert.deepEqual([...timers.values()],[900000]);
  await browser.disconnect();
  assert.equal(timers.size,0);
});

test('visible focus and restored pages detect a rotated endpoint without duplicate registration',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), w=browser.w;
  const app=dashboard(browser);
  browser.open();await settle();await browser.click('enable');
  await browser.reconcile();
  f.newSubscription();
  app.hide();
  w.dispatchEvent(new w.Event('focus'));
  await browser.reconcile();
  assert.equal(f.registrations(),1);
  app.show();await browser.reconcile();
  assert.equal(f.registrations(),2);
  f.newSubscription();
  w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}));
  w.dispatchEvent(new w.Event('focus'));
  await browser.reconcile();
  assert.equal(f.registrations(),3);
  f.newSubscription();
  w.dispatchEvent(new w.Event('focus'));
  await browser.reconcile();
  assert.equal(f.registrations(),4);
  assert.equal(f.unsubscribed,0);
  await browser.click('disable');
  w.dispatchEvent(new w.Event('focus'));
  await browser.reconcile();
  assert.equal(f.registrations(),4);
});

function dashboard(browser, visible=true){
  const w=browser.w;
  w.KinballCoach={app:{currentUser:{id:user}}};
  w.document.body.insertAdjacentHTML('afterbegin','<div class="app"><div class="top"></div></div>');
  Object.defineProperty(w.document,'visibilityState',{get:()=>visible?'visible':'hidden'});
  return {
    hide(){visible=false;w.document.dispatchEvent(new w.Event('visibilitychange'));},
    show(){visible=true;w.document.dispatchEvent(new w.Event('visibilitychange'));},
    notice:()=>w.document.querySelector('#webPushNotice'),
  };
}

test('a temporary storage error hides notifications but never unsubscribes a valid endpoint',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  browser.open();await settle();await browser.click('enable');
  f.storageFailure(true);
  const next=f.browserTab();
  assert.equal(await next.reconcile(),'unknown');
  assert.equal(f.unsubscribed,0);
  assert.equal(f.bound,'');
  next.open();await settle();
  assert.match(next.status(),/Stockage du navigateur indisponible/);
  assert.equal(next.button('enable').disabled,true);
  f.storageFailure(false);
  assert.equal(await next.reconcile(),'active');
  assert.equal(f.bound,device);
  assert.equal(f.registrations(),1);
});

test('subscription change reconciles the browser endpoint without prompting or re-enabling opt-outs',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  browser.open();await settle();await browser.click('enable');await browser.reconcile();
  const worker=browser.w.navigator.serviceWorker;
  const signal=()=>worker.dispatchEvent(new browser.w.MessageEvent('message',{
    data:{type:'kc-push-change'},source:worker.controller}));
  const sub=f.newSubscription();
  signal();await browser.reconcile();
  assert.equal(f.rows.get(browser.local().proof).endpoint,sub.endpoint);
  assert.equal(f.unsubscribed,0);
  assert.equal(f.registrations(),2);
  await browser.click('disable');
  signal();await browser.reconcile();
  assert.equal(f.registrations(),2);
  assert.equal(f.permissionRequests,1);
});

test('key rotation at a stable URL and a legacy proof refresh the server without a new subscription',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), app=dashboard(browser);
  browser.open();await settle();await browser.click('enable');await browser.reconcile();
  const original=browser.local();
  browser.w.testLifecycle.rememberDevice({...original,keyDigest:null});
  app.show();await browser.reconcile();
  assert.equal(f.registrations(),2);
  const rotate=(key,auth)=>{f.subscription.toJSON=()=>({keys:{p256dh:key,auth}});};
  rotate('new-public','new-auth');
  app.show();await browser.reconcile();
  assert.equal(f.rows.get(original.proof).key,'new-public');
  assert.notEqual(browser.local().keyDigest,original.keyDigest);
  rotate('new-public','updated-auth');
  app.show();await browser.reconcile();
  assert.equal(f.registrations(),4);
  assert.equal(f.unsubscribed,0);
  assert.equal(f.created,1);
  assert.doesNotMatch(JSON.stringify(browser.local()),/new-public|updated-auth/);
});

test('rotation while registration is in flight cannot bind obsolete keys',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  browser.open();await settle();
  const hold=f.holdRegistration();
  const activation=browser.click('enable');
  await hold.entered;
  f.subscription.toJSON=()=>({keys:{p256dh:'rotated',auth:'rotated-auth'}});
  hold.release();await activation;
  assert.equal(f.bound,'');
  assert.equal(browser.local().checkedAt,0);
  assert.equal(await browser.reconcile(),'active');
  assert.equal(f.rows.get(browser.local().proof).key,'rotated');
  assert.equal(f.bound,device);
});

test('blocked permission prompts for action on the dashboard, recovery and logout clear notices',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), app=dashboard(browser);
  browser.open();await settle();await browser.click('enable');
  f.permission.permission='denied';
  assert.equal(await browser.reconcile(),'blocked');
  assert.ok(app.notice().querySelector('[data-open-web-push]'));
  f.permission.permission='granted';
  app.show();await browser.reconcile();
  assert.equal(app.notice(),null);
  f.permission.permission='denied';
  app.show();await browser.reconcile();
  assert.ok(app.notice());
  browser.reconcile(null);
  assert.equal(app.notice(),null);
});

test('an expired device claims a single aggregate after rebind on a visible dashboard only',async t=>{
  const f=pushFixture(t), first=f.browserTab();
  first.open();await settle();await first.click('enable');
  const proof=first.local().proof;
  f.rows.get(proof).state='expired';
  f.recovery({videos:8,messages:1,annotations:2,training:1,extra:'private'});
  const next=f.browserTab(), app=dashboard(next,false);
  next.w.Date.now=()=>Date.now()+60000;
  assert.equal(await next.reconcile(),'active');
  const claims=()=>f.rpcCalls.filter(x=>x.name==='claim_web_push_recovery');
  assert.equal(claims().length,0);
  app.show();await next.reconcile();
  assert.equal(claims().length,1);
  assert.equal(claims()[0].args.p_proof,proof);
  assert.match(app.notice().textContent,/8 nouvelles vidéos, 2 analyses ou annotations, 1 nouveau message, 1 collecte ouverte/);
  assert.doesNotMatch(app.notice().textContent,/private/);
  app.notice().querySelector('button').click();
  app.show();await next.reconcile();
  assert.equal(app.notice(),null);
  assert.equal(claims().length,1);
  assert.equal(f.created,2);
});

test('a recovery failure preserves the active binding and retries on reconnect',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), app=dashboard(browser);
  browser.open();await settle();await browser.click('enable');
  browser.w.Date.now=()=>Date.now()+60000;
  f.recovery({videos:8},true);
  assert.equal(await browser.reconcile(),'active');
  assert.equal(f.bound,device);
  assert.equal(app.notice(),null);
  f.recovery({videos:8});
  browser.w.dispatchEvent(new browser.w.Event('online'));await browser.reconcile();
  assert.match(app.notice().textContent,/8 nouvelles vidéos/);
  assert.equal(f.registrations(),1);
  assert.equal(JSON.stringify(browser.w.testLifecycle.diagnostics(user)).includes('https:'),false);
  await browser.click('disable');
  assert.equal(app.notice(),null);
});

test('concurrent delivery defers recovery with two bounded retries and no fresh marker',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), app=dashboard(browser);
  browser.open();await settle();await browser.click('enable');
  browser.w.Date.now=()=>Date.now()+60000;
  const timers=[];
  browser.w.setTimeout=(fn,delay)=>{if(delay!==900000)timers.push({fn,delay});};
  f.recovery({deferred:true});
  await browser.reconcile();
  assert.equal(browser.local().checkedAt,0);
  assert.equal(app.notice(),null);
  assert.equal(timers[0].delay,75000);
  await timers[0].fn();
  assert.equal(timers[1].delay,240000);
  await timers[1].fn();
  assert.equal(timers.length,2);
  assert.equal(browser.local().checkedAt,0);
  assert.equal(f.rpcCalls.filter(call=>call.name==='claim_web_push_recovery').length,3);
  f.recovery({videos:8});
  app.show();await browser.reconcile();
  assert.match(app.notice().textContent,/8 nouvelles vidéos/);
  assert.ok(browser.local().checkedAt);
});

test('a delayed claim cannot run after opt-out or direct account change',async t=>{
  for (const change of ['disable','switch']) {
    const f=pushFixture(t), browser=f.browserTab(), app=dashboard(browser);
    browser.open();await settle();await browser.click('enable');
    browser.w.Date.now=()=>Date.now()+60000;
    let retry;
    browser.w.setTimeout=(fn,delay)=>{if(delay!==900000)retry=fn;};
    f.recovery({deferred:true});
    await browser.reconcile();
    f.recovery({videos:8});
    if(change==='disable') await browser.click('disable');
    else {
      f.setSession(otherUser,'session-other');
      await browser.reconcile(otherUser);
      assert.equal(browser.dialog.open,false);
      assert.equal(browser.dialog.querySelector('[data-push-log]'),null);
    }
    await retry();
    assert.equal(f.rpcCalls.filter(call=>call.name==='claim_web_push_recovery').length,1);
    assert.equal(app.notice(),null);
  }
});

test('failed cache invalidation blocks logout even when unsubscribe succeeds',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  f.addNotice();
  f.cacheFailure(true);
  assert.equal(await browser.disconnect(),false);
  assert.equal(f.unsubscribed,1);
  assert.ok(browser.local()?.proof);
  f.cacheFailure(false);
  assert.equal(await browser.disconnect(),true);
  assert.equal(f.bound,'');
  assert.equal(f.notices,0);
});

test('a stale logout cannot touch the new account even after it has a new binding',async t=>{
  const f=pushFixture(t), old=f.browserTab();
  f.permission.permission='granted';
  old.open();await settle();await old.click('enable');
  f.setSession(otherUser,'session-other');
  const current=f.browserTab();
  await current.reconcile();
  current.open(otherUser);await settle();await current.click('enable');
  const expected=f.bound;
  assert.equal(await old.disconnect(user),false);
  await old.click('test');
  assert.ok(!f.rpcCalls.some(call=>call.name==='test_web_push'));
  assert.equal(f.bound,expected);
  assert.equal(current.local().owner,otherUser);
});

test('logout is safe after local invalidation even if unsubscribe fails, then retries it',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  f.addNotice();
  f.unsubscribeFailure(true);
  assert.equal(await browser.disconnect(),true);
  assert.equal(f.bound,'');
  assert.equal(f.notices,0);
  assert.equal(browser.local()?.cleanup,true);
  f.unsubscribeFailure(false);
  assert.equal(await f.browserTab().reconcile(),'disabled');
  assert.equal(f.subscription,null);
  assert.equal(browser.local(),null);
});

test('failed opt-out persists, is immediately retryable and resumes on startup',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  const proof=browser.local().proof;
  f.cacheFailure(true);f.unsubscribeFailure(true);f.offline(true);
  await browser.click('disable');
  assert.match(browser.status(),/incomplète/);
  assert.equal(browser.button('disable').disabled,false);
  assert.equal(browser.button('enable').disabled,true);
  assert.equal(browser.local().proof,proof);
  assert.equal(f.rows.get(proof).state,'active');
  assert.equal(await browser.disconnect(),false);
  const reopened=f.browserTab();
  reopened.open();await settle();
  assert.match(reopened.status(),/incomplète/);
  assert.equal(reopened.button('disable').disabled,false);
  f.cacheFailure(false);f.unsubscribeFailure(false);
  await reopened.click('disable');
  assert.match(reopened.status(),/incomplète/);
  assert.equal(reopened.local(),null);
  assert.equal(f.bound,'');
  f.offline(false);
  assert.equal(await f.browserTab().reconcile(),'disabled');
  assert.equal(f.rows.get(proof).state,'revoked');
  assert.equal(f.registrations(),1);
});

test('an unknown historical disable preserves consent and needs confirmation',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  const proof=browser.local().proof;
  f.rows.get(proof).state='unknown_disabled';
  const next=f.browserTab();
  next.w.Date.now=()=>Date.now()+60000;
  next.open();await settle();await f.withLock(()=>{});await settle();
  assert.match(next.status(),/motif inconnu/);
  assert.equal(f.bound,'');
  assert.equal(f.registrations(),1);
  assert.equal(next.local().proof,proof);
  await next.click('enable');
  assert.notEqual(next.local().proof,proof);
  assert.equal(f.created,2);
  assert.equal(f.registrations(),2);
});

test('an endpoint uniqueness conflict waits for explicit renewal',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  f.conflictingEndpoint(true);
  browser.open();await settle();await browser.click('enable');
  assert.match(browser.status(),/déjà enregistré/);
  assert.equal(f.bound,'');
  assert.equal(await f.browserTab().reconcile(),'conflict');
  assert.equal(f.registrations(),1);
  f.conflictingEndpoint(false);
  await browser.click('enable');
  assert.equal(f.created,2);
  assert.ok(f.bound);
});

test('activation cannot race disable when no shared lock exists',async t=>{
  const f=pushFixture(t), previous=f.browserTab();
  f.permission.permission='granted';
  previous.open();await settle();await previous.click('enable');
  const activation=f.browserTab(false), removal=f.browserTab(false);
  activation.open();removal.open();await settle();
  assert.equal(activation.button('enable').disabled,true);
  await Promise.all([activation.button('enable').onclick(),removal.click('disable')]);
  assert.equal(f.registrations(),1);
  assert.equal(f.bound,'');
  assert.equal(await f.browserTab().reconcile(),'disabled');
});

test('a late registration response cannot bind the former authenticated account',async t=>{
  const f=pushFixture(t), previous=f.browserTab();
  f.permission.permission='granted';
  previous.open();await settle();
  const hold=f.holdRegistration();
  const activation=previous.click('enable');
  await hold.entered;
  f.setSession(otherUser,'session-other');
  const current=f.browserTab();
  const changed=current.reconcile();
  hold.release();
  await Promise.all([activation,changed]);
  assert.equal(f.bound,'');
  assert.equal(current.local(),null);
  current.open(otherUser);await settle();await current.click('enable');
  assert.equal(current.local().owner,otherUser);
  assert.equal(await previous.disconnect(user),false);
  assert.equal(f.bound,current.local().id);
});

test('logout closes displayed and in-flight pushes and rejects old pushes thereafter',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  const handlers={};
  let release, enter, displayed=0;
  const blocked=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{enter=resolve;});
  vm.runInNewContext(source('service-worker.js'), {
    URL,URLSearchParams,
    self:{
      addEventListener:(name,fn)=>{handlers[name]=fn;},
      navigator:{locks:{request:(_key,fn)=>f.withLock(fn)}},
      registration:{scope,async showNotification(){enter();await blocked;displayed++;f.addNotice();}},
    },
    caches:{open:async()=>({match:async()=>({text:async()=>f.bound})})},
  });
  const push=()=>{
    let work;
    handlers.push({data:{json:()=>({id:eventId,device,kind:'message',group})},waitUntil:value=>{work=value;}});
    return work;
  };
  f.addNotice();
  const receiving=push();
  await entered;
  const logout=browser.disconnect();
  release();
  await receiving;
  assert.equal(await logout,true);
  assert.equal(f.notices,0);
  await push();
  assert.equal(displayed,1);
});

test('logout retries closing notifications even after the binding is gone',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  f.addNotice();
  f.closeFailure(true);
  assert.equal(await browser.disconnect(),false);
  assert.equal(f.bound,'');
  assert.equal(f.notices,1);
  assert.equal(browser.local()?.cleanup,true);
  f.closeFailure(false);
  assert.equal(await browser.disconnect(),true);
  assert.equal(f.notices,0);
});

test('logout replaces an undeletable cache entry with a verified empty binding',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  f.addNotice();
  f.deleteFailure(true);
  assert.equal(await browser.disconnect(),true);
  assert.equal(f.bound,'');
  assert.equal(f.notices,0);
});

test('explicit logout can retire the binding after session expiration',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  const proof=browser.local().proof;
  f.setSession(null);
  assert.equal(await browser.disconnect(user),true);
  assert.equal(f.bound,'');
  assert.equal(f.rows.get(proof).state,'active');
  f.setSession(user,'session-later');
  assert.equal(await f.browserTab().reconcile(),'active');
  assert.equal(f.rows.get(proof).state,'revoked');
});

test('presence survives cached checks and a loss keeps the prior expiry in diagnostics',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), w=browser.w, life=w.testLifecycle;
  let now=Date.now();
  w.Date.now=()=>now;
  browser.open();await settle();await browser.click('enable');
  const expires=now+86400000;
  f.subscription.expirationTime=expires;
  const calls=f.rpcCalls.length;
  now+=20000;
  await browser.reconcile();
  assert.equal(f.rpcCalls.length,calls);
  assert.equal(life.presence(user).at,now);
  assert.equal(life.presence(user).expires,expires);
  assert.equal(life.presence(otherUser),undefined);
  const before=now;
  now+=50000;
  f.loseSubscription();
  w.dispatchEvent(new w.Event('online'));await browser.reconcile();
  assert.ok(life.diagnostics(user).some(e=>e.at===before && e.reason.includes(new Date(expires).toLocaleString('fr-FR'))));
  assert.equal(life.presence(user).expires,null);
  assert.equal(life.presence(user).at,now);
  assert.equal(f.unsubscribed,0);
  const entries=JSON.stringify(life.diagnostics(user));
  assert.doesNotMatch(entries,/https:|demo-|public|auth/);
  assert.ok(!entries.includes(browser.local().proof));
  now+=31*86400000;
  assert.equal(life.diagnostics(user).length,0);
  assert.equal(life.presence(user),undefined);
});

test('each unsubscribe records a reason before calling the browser, including failures and retries',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), life=browser.w.testLifecycle;
  browser.open();await settle();await browser.click('enable');
  const order=[];
  const unsubscribe=f.subscription.unsubscribe;
  f.subscription.unsubscribe=async()=>{
    order.push(life.diagnostics(user)[0].reason);
    return unsubscribe();
  };
  f.unsubscribeFailure(true);
  await browser.click('disable');
  assert.match(life.diagnostics(user)[0].reason,/Échec du désabonnement · désactivation volontaire/);
  await browser.click('disable');
  assert.equal(order.length,2);
  assert.ok(order.every(reason=>reason==='Désabonnement demandé par Kinball Coach · désactivation volontaire'));
  assert.equal(life.diagnostics(user).filter(e=>e.reason===order[0]).length,2);
  f.unsubscribeFailure(false);
  await f.browserTab().reconcile();
  assert.equal(order[2],'Désabonnement demandé par Kinball Coach · nettoyage en attente');
  assert.ok(life.diagnostics(user).some(e=>e.reason==='Désabonnement confirmé · nettoyage en attente'));
  assert.equal(life.diagnostics(otherUser).length,0);
});

test('worker signals use the linked device only, validate types and remain separate from local history',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), w=browser.w;
  browser.open();await settle();await browser.click('enable');
  const at=Date.now();
  const changes={device,events:[{at,type:'renewed'},{at,type:'lost'},{at,type:'unknown'},
    {at:at-31*86400000,type:'lost'},{at:at+86400000,type:'lost'},{at,type:'toString'},{at,type:'secret'}]};
  w.caches.open=async()=>({match:async url=>url.pathname.endsWith('__push-changes') ? Response.json(changes) : new Response('bad json')});
  const details=browser.dialog.querySelector('[data-push-log]');
  details.open=true;
  await details.ontoggle();
  assert.match(details.textContent,/Dernière présence/);
  assert.match(details.textContent,/Aucune échéance annoncée/);
  assert.equal(details.querySelectorAll('li').length,6);
  assert.equal(details.textContent.match(/navigateur signale/g).length,3);
  assert.doesNotMatch(details.textContent,/secret|toString|https:/);
  changes.device=otherUser;
  await details.ontoggle();
  assert.doesNotMatch(details.textContent,/navigateur signale/);
});

test('local diagnostic quota errors cannot prevent expiration repair or opt-out',async t=>{
  const f=pushFixture(t), browser=f.browserTab(), w=browser.w;
  const write=w.localStorage.setItem;
  w.localStorage.setItem=(key,value)=>{
    if(key.includes(':diagnostics'))throw new Error('quota');
    write(key,value);
  };
  browser.open();await settle();await browser.click('enable');
  f.subscription.expirationTime=Date.now()-1;
  assert.equal(await browser.reconcile(),'active');
  assert.equal(f.unsubscribed,1);
  await browser.click('disable');
  assert.equal(f.unsubscribed,2);
  assert.equal(w.testLifecycle.diagnostics(user).length,0);
});

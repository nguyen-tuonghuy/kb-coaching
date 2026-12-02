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
  let binding = device, windows = [];
  const registration = {
    scope, showNotification(title, options) { shown.push({ title, ...options }); },
  };
  vm.runInNewContext(source('service-worker.js'), {
    URL, URLSearchParams,
    self: { addEventListener: (name, fn) => { handlers[name] = fn; }, registration, clients: { claim: async () => {} } },
    caches: {
      keys: async () => ['kinball-coach-old', 'kc-device-binding-v1'],
      delete: async key => deleted.push(key),
      open: async () => ({ match: async () => ({ text: async () => binding }) }),
    },
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async url => opened.push(url) },
  });
  const invoke = (name, event) => handlers[name]({ ...event, waitUntil: promise => { event.promise = promise; } }) || event.promise;
  await invoke('activate', {});
  assert.deepEqual(deleted, ['kinball-coach-old']);
  const payload = { id: eventId, device, kind: 'message', group, body: 'private', url: 'https://outside.test' };
  await invoke('push', { data: { json: () => ({ ...payload, device: otherUser }) } });
  assert.equal(shown.length, 0);
  await invoke('push', { data: { json: () => payload } });
  assert.equal(shown[0].title, 'Nouveau message');
  assert.equal(shown[0].tag, eventId);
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
});

function pushFixture(t) {
  const values = new Map(), rows = new Map(), rpcCalls = [], saved = [];
  let subscription = null, bound = '', permissionRequests = 0, unsubscribed = 0, created = 0;
  let sessionOwner = user, sessionId = 'session-1', unavailable = false, locks = Promise.resolve();
  let subscriptionBlocked = false;
  const permission = { permission:'default', async requestPermission() {
    permissionRequests++; return (this.permission = 'granted');
  }};
  const registration = {
    scope, active:true, getNotifications:async () => [],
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
      unsubscribe:async () => {subscription=null;unsubscribed++;return true;},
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
      const result = Promise.resolve().then(() => {
        if (unavailable) return {error:new Error('offline')};
        const key = 'B' + 'a'.repeat(86);
        const row = rows.get(args?.p_proof);
        if (name==='web_push_public_key') return {data:key};
        if (name==='web_push_device_state') return {data:{key,state:row?.state||'missing',id:row?.id,matches:row?.endpoint===args.p_endpoint}};
        if (name==='register_web_push') {
          const id = row?.id || (rows.size ? otherUser : device);
          rows.set(args.p_proof,{owner:args.p_owner,endpoint:args.p_endpoint,id,state:'active'});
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
    getItem:key=>values.get(key)??null,
    setItem:(key,value)=>values.set(key,value),
    removeItem:key=>values.delete(key),
  };
  function browserTab(withLocks=true) {
    const shell = source('js/shared/page-shell.js').match(/"webPushSettings": `([\s\S]*?)`,/)[1];
    const dom = new JSDOM(shell,{url:scope,runScripts:'outside-only'});
    t.after(() => dom.window.close());
    const w=dom.window;
    const dialog=w.document.querySelector('dialog');
    dialog.showModal=()=>{dialog.open=true;};
    dialog.close=()=>{dialog.open=false;};
    w.eval(source('js/web-push-settings.js').replace(/^export /gm,'')+'\nwindow.pushSettings={openSettings,reconcileDevice};');
    Object.assign(w,{
      isSecureContext:true,PushManager:{},Notification:permission,Response,AbortSignal,
      caches:{open:async()=>({
        put:async (_key,value)=>{bound=await value.text();},
        match:async()=>bound?new Response(bound):undefined,
        delete:async()=>{bound='';},
      })},
    });
    Object.defineProperty(w,'localStorage',{value:storage});
    Object.defineProperty(w.navigator,'serviceWorker',{value:{getRegistration:async()=>registration,register:async()=>({update:async()=>{}})}});
    if(withLocks)Object.defineProperty(w.navigator,'locks',{value:{request(_name,fn){const work=locks.then(fn);locks=work.catch(()=>{});return work;}}});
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
      status:()=>dialog.querySelector('[role=status]').textContent,
      local:()=>w.testLifecycle.storedDevice(),
    };
  }
  return {
    browserTab,db,permission,rows,rpcCalls,saved,newSubscription,
    get subscription(){return subscription;},
    get bound(){return bound;},
    get unsubscribed(){return unsubscribed;},
    get permissionRequests(){return permissionRequests;},
    get created(){return created;},
    wipeBinding(){bound='';},
    loseSubscription(){subscription=null;},
    setSession(owner,id=sessionId){sessionOwner=owner;sessionId=id;},
    offline(value){unavailable=value;},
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
  assert.equal(await fallback.reconcile(),'repair');
  assert.equal(f.registrations(),1);
  fallback.open();await settle();await fallback.click('enable');
  assert.equal(f.registrations(),2);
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

test('returning to a kept-alive page renews a browser-expired subscription without polling',async t=>{
  const f=pushFixture(t), browser=f.browserTab();
  f.permission.permission='granted';
  browser.open();await settle();await browser.click('enable');
  assert.equal(await browser.reconcile(),'active');
  f.subscription.expirationTime=Date.now()-1;
  Object.defineProperty(browser.w.document,'visibilityState',{value:'visible'});
  browser.w.document.dispatchEvent(new browser.w.Event('visibilitychange'));
  await settle();
  assert.equal(f.created,1);
  browser.w.Date.now=()=>Date.now()+16*60*1000;
  browser.w.document.dispatchEvent(new browser.w.Event('visibilitychange'));
  await browser.reconcile();
  assert.equal(f.created,2);
  assert.equal(f.unsubscribed,1);
  assert.equal(f.permissionRequests,0);
});

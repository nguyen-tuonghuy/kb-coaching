(() => {
  const scope = new URL('.', location.href);
  const storageKey = 'kc-web-push-device:' + scope.pathname;
  const bindingCache = 'kc-device-binding-v1';
  const read = key => {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch { return null; }
  };
  const write = (key, value) => {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  };
  const storedDevice = () => read(storageKey);
  const rememberDevice = device => write(storageKey, device);
  const intentKey = owner => storageKey + ':intent:' + owner;
  // A record from the previous frontend was only created after explicit consent.
  const intent = owner => read(intentKey(owner)) ?? { enabled: storedDevice()?.owner === owner };
  const rememberIntent = (owner, state) => write(intentKey(owner), state);
  const marker = session => {
    try {
      const value = session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(value)).session_id || session.user.id;
    } catch { return session.user.id; }
  };
  const bindingKey = new URL('__push-device', scope);
  const getBinding = async () => {
    const cache = await caches.open(bindingCache);
    return (await cache.match(bindingKey))?.text();
  };
  const binding = async id => {
    const cache = await caches.open(bindingCache);
    if (id) await cache.put(bindingKey, new Response(id));
    else await cache.delete(bindingKey);
  };
  let pendingDeviceWork = Promise.resolve();
  const deviceLock = action => {
    if (navigator.locks) return navigator.locks.request(storageKey, action);
    const work = pendingDeviceWork.then(action);
    pendingDeviceWork = work.catch(() => {});
    return work;
  };

  let generation = 0;
  let observedAccount, observation, checked = false, lastCheck = 0;

  const revocationKey = owner => intentKey(owner) + ':revoke';
  const pendingRevocation = owner => read(revocationKey(owner));
  const pendingCleanup = owner => {
    const device = storedDevice();
    return Boolean(pendingRevocation(owner) || (device?.owner === owner && device.cleanup));
  };

  async function flushRevocation(db, owner) {
    const proof = owner && pendingRevocation(owner);
    if (!proof) return true;
    if (!db) return false;
    try {
      await sessionFor(db, owner);
      const { error } = await db.rpc('disable_web_push', {p_proof:proof})
        .abortSignal(AbortSignal.timeout(2000));
      if (error) return false;
      if (pendingRevocation(owner) === proof) write(revocationKey(owner),null);
      return true;
    } catch { return false; }
  }

  async function invalidateBinding() {
    // A verified empty entry also works when deletion fails but writes still work.
    try {
      await binding(null);
      if (!await getBinding()) return;
    } catch { /* Retry with an empty entry. */ }
    const cache = await caches.open(bindingCache);
    await cache.put(bindingKey,new Response(''));
    if (await getBinding()) throw new Error('Push binding still present');
  }

  async function retireDisplay(registration) {
    if (typeof caches !== 'undefined') await invalidateBinding();
    else if (registration || storedDevice()) throw new Error('Push cache unavailable');
    const notices = await registration?.getNotifications();
    for (const notice of notices || []) if (notice.data?.device) notice.close();
    if (notices?.some(notice=>notice.data?.device) &&
        (await registration.getNotifications()).some(notice=>notice.data?.device)) {
      throw new Error('Push notifications still present');
    }
  }

  async function removeDevice(db, owner) {
    const device = storedDevice();
    if (owner && device && device.owner !== owner) throw new Error('Push account changed');
    const deviceOwner = device?.owner ?? owner;
    if (device) {
      if (!device.cleanup) {
        write(revocationKey(device.owner),device.proof);
        rememberDevice({...device,cleanup:true,checkedAt:0});
      }
    }
    const registration = await navigator.serviceWorker?.getRegistration();
    const unsubscribe = async () => {
      const subscription = await registration?.pushManager?.getSubscription();
      return !subscription || await subscription.unsubscribe() === true;
    };
    const [local, unsubscribed, remote] = await Promise.allSettled([
      retireDisplay(registration),unsubscribe(),flushRevocation(db,deviceOwner),
    ]);
    const safe = local.status === 'fulfilled';
    const released = unsubscribed.status === 'fulfilled' && unsubscribed.value;
    if (device && safe && released) rememberDevice(null);
    return {safe,done:safe && released && remote.status === 'fulfilled' && remote.value};
  }

  async function sessionFor(db, owner) {
    const { data, error } = await db.auth.getSession();
    if (error || data?.session?.user?.id !== owner) throw new Error('Push session unavailable');
    return data.session;
  }

  const lifecycle = { storedDevice, rememberDevice, intent, rememberIntent, marker, sessionFor,
    getBinding, binding, retireDisplay, deviceLock, removeDevice, pendingCleanup, flushRevocation, generation: () => generation };
  const pushModule = () => import('./web-push-settings.js');

  function observe(owner, db) {
    // An empty session can be temporary. Explicit sign-out goes through disconnect.
    if (!owner) {
      generation++;
      observedAccount = null;
      observation = null;
      checked = false;
      return;
    }
    if (!db) return;
    if (observedAccount?.owner !== owner) {
      generation++;
      observedAccount = {owner, db};
      checked = false;
      observation = null;
    }
    if (checked || observation) return observation;
    const captured = generation;
    lastCheck = Date.now();
    const work = deviceLock(async () => {
      if (generation !== captured) return;
      const current = storedDevice();
      if (current && current.owner !== owner) {
        await sessionFor(db, owner);
        if (generation !== captured) return;
        rememberIntent(current.owner, intent(current.owner));
        const removed = await removeDevice(null,current.owner);
        if (!removed.safe || storedDevice()) return 'cleanup';
      }
      if (generation !== captured) return;
      // Clearing site storage can leave a worker binding behind. Never adopt it.
      if (!storedDevice() && typeof caches !== 'undefined' && await getBinding().catch(() => true)) {
        await sessionFor(db, owner);
        if (generation !== captured) return;
        if (!(await removeDevice(null)).done) return 'cleanup';
      }
      if (!intent(owner).enabled || pendingCleanup(owner)) {
        const device = storedDevice();
        if (device?.owner === owner) {
          await sessionFor(db,owner);
          if (generation !== captured) return;
          if (!(await removeDevice(db,owner)).done) return 'cleanup';
        } else if (!await flushRevocation(db,owner)) {
          return 'cleanup';
        }
        if (!intent(owner).enabled) return 'disabled';
      }
      const result = await (await pushModule()).reconcileDevice(db, owner, lifecycle);
      return result;
    }).then(state => {
      if (generation === captured) checked = state !== 'unknown' && state !== 'preparing' && state !== 'cleanup';
      return state;
    }).catch(() => 'unknown').finally(() => {
      if (observation === work) observation = null;
    });
    observation = work;
    return work;
  }

  window.KinballWebPush = {
    async disconnect(db, owner) {
      try {
        return await deviceLock(async () => {
          const {data,error} = await db.auth.getSession();
          const session = data?.session;
          const device = storedDevice();
          if (error || !owner || (session && session.user?.id !== owner) ||
              (device && device.owner !== owner)) return false;
          generation++;
          checked = false;
          if (session) rememberIntent(owner,{...intent(owner),paused:marker(session)});
          return (await removeDevice(session ? db : null,owner)).safe;
        });
      } catch {
        // Keep the authenticated session available to retry the privacy cleanup.
        console.warn('[pwa] push device cleanup incomplete');
        return false;
      }
    },
    reconcile(owner, db = window.KinballCoach?.app?.db) {
      return observe(owner, db);
    },
  };
  window.addEventListener('storage', event => {
    if (!event.key?.startsWith('sb-')) return;
    try {
      const supabaseUrl = window.KinballCoach?.app?.SUPABASE_URL ||
        (typeof SUPABASE_URL === 'string' ? SUPABASE_URL : null);
      if (!supabaseUrl || event.key !== 'sb-' + new URL(supabaseUrl).hostname.split('.')[0] + '-auth-token') return;
      const owner = JSON.parse(event.newValue)?.user?.id;
      if (!owner || owner !== observedAccount?.owner) {
        const db = window.KinballCoach?.app?.db ?? observedAccount?.db;
        observe(owner, db);
      }
    } catch { /* Ignore unrelated or malformed session changes. */ }
  });
  const retryObservation = () => {
    if (observedAccount && !checked) observe(observedAccount.owner, observedAccount.db);
  };
  window.addEventListener('online', retryObservation);
  document.addEventListener('visibilitychange', () => {
    if (!observedAccount || observation || document.visibilityState !== 'visible' ||
        Date.now() - lastCheck < 15 * 60 * 1000) return;
    checked = false;
    retryObservation();
  });
  document.addEventListener('click', async event => {
    const opener = event.target.closest?.('[data-open-web-push]');
    const app = window.KinballCoach?.app;
    if (!opener || !app?.currentUser) return;
    try { (await pushModule()).openSettings(app.db, app.currentUser?.id, lifecycle); }
    catch { console.warn('[pwa] push settings unavailable'); }
  });

  const app = window.KinballCoach?.app;
  if (app?.currentUser) void observe(app.currentUser.id,app.db);
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./service-worker.js', { scope: './', updateViaCache: 'none' })
      .then(registration => {
        registration.update().catch(() => {});
        // If startup ran before an active worker was available, retry once it is ready.
        return navigator.serviceWorker.ready?.then(async () => { await observation; retryObservation(); });
      })
      .catch(() => console.warn('[pwa] service worker registration failed'));
  });
})();

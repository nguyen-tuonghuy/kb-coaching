(() => {
  const scope = new URL('.', location.href);
  const storageKey = 'kc-web-push-device:' + scope.pathname;
  const bindingCache = 'kc-device-binding-v1';
  // Only an absent entry means "missing". A read error must never cause unsubscribe().
  const read = key => JSON.parse(localStorage.getItem(key));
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
  let observedAccount, observation, checked = false, refreshQueued = false;

  // Check only while the signed-in page is visible. A known expiry shortens
  // the delay without destroying a working subscription before its deadline.
  let checkTimer;
  function stopCheck() {
    clearTimeout(checkTimer);
    checkTimer = undefined;
  }
  function canCheck(owner) {
    if (!owner || observedAccount?.owner !== owner || document.visibilityState !== 'visible') return false;
    try {
      const consent = intent(owner);
      return consent.enabled && !consent.paused && !pendingCleanup(owner);
    } catch { return false; }
  }
  function scheduleCheck(owner, expires) {
    if (observedAccount?.owner !== owner) return;
    stopCheck();
    if (!canCheck(owner)) return;
    const remaining = expires - Date.now();
    const interval = 15 * 60 * 1000;
    const delay = remaining > 0 ? Math.min(interval, remaining + 100) : interval;
    checkTimer = setTimeout(() => {
      checkTimer = undefined;
      if (canCheck(owner)) refresh();
    }, delay);
  }

  const clearNotice = () => document.getElementById('webPushNotice')?.remove();
  function clearAccountUI() {
    clearNotice();
    const dialog = document.querySelector('#webPushDialog');
    dialog?.querySelector('[data-push-log]')?.remove();
    if (dialog?.open) dialog.close();
  }
  function notice(owner, text, warning) {
    const header = document.querySelector('.app > .top');
    if (!header || window.KinballCoach?.app?.currentUser?.id !== owner) return;
    clearNotice();
    const panel = document.createElement('div');
    panel.id = 'webPushNotice';
    panel.className = warning ? 'successNotice warning' : 'successNotice';
    const message = document.createElement('p');
    message.setAttribute('role','status');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost';
    button.textContent = warning ? 'Réglages des notifications' : 'Fermer';
    if (warning) button.dataset.openWebPush = '';
    else button.onclick = clearNotice;
    panel.append(message, button);
    header.after(panel);
    message.textContent = text;
  }
  function showState(owner, state) {
    if (observedAccount?.owner === owner && state === 'disabled') stopCheck();
    if (window.KinballCoach?.app?.currentUser?.id !== owner) return;
    if (['blocked','repair','conflict','confirmation','noLock','cleanup','unavailable'].includes(state)) {
      notice(owner, state === 'cleanup' ? 'Désactivation des notifications à terminer.' :
        'Les notifications de cet appareil nécessitent ton attention.', true);
    } else if (state === 'disabled' || (state === 'active' && document.querySelector('#webPushNotice.warning'))) {
      clearNotice();
    }
  }
  // Bounded local diagnostic trail. Never store subscription data or message contents.
  const historyKey = owner => intentKey(owner) + ':diagnostics';
  const recent = at => Number.isFinite(at) && at <= Date.now() && at > Date.now()-30*86400000;
  function diagnostics(owner) {
    try {
      return (read(historyKey(owner)) || []).filter(item =>
        recent(item?.at) && typeof item.reason === 'string' && item.reason.length <= 160
      ).slice(0,32);
    } catch { return []; }
  }
  function trace(owner, reason, always = false, at = Date.now()) {
    if (!owner) return;
    try {
      const history = diagnostics(owner);
      if (!always && history[0]?.reason === reason && history[0].at > Date.now()-600000) return;
      write(historyKey(owner), [{at,reason}, ...history.slice(0,31)]);
    } catch { /* Diagnostics cannot block repairs. */ }
  }

  // Keep the most recent observation separate so frequent checks never evict incidents.
  const presenceKey = owner => historyKey(owner) + ':presence';
  function presence(owner) {
    try {
      const last = read(presenceKey(owner));
      if (recent(last?.at)) return {at:last.at, expires:last.expires};
    } catch { /* Optional local information. */ }
  }
  function observeSubscription(owner, subscription) {
    try {
      const expires = subscription.expirationTime;
      write(presenceKey(owner), {at:Date.now(),expires:Number.isFinite(expires) && expires>0 && expires<=8.64e15 ? expires : null});
    } catch { /* Keep the last observation on failure. */ }
  }
  function archivePresence(owner) {
    const last = presence(owner);
    if (!last) return;
    try {
      const expiration = Number.isFinite(last.expires) && last.expires > 0 && last.expires <= 8.64e15
        ? 'échéance le ' + new Date(last.expires).toLocaleString('fr-FR') : 'échéance inconnue';
      trace(owner,'Présence avant changement · ' + expiration,true,last.at);
      write(presenceKey(owner),null);
    } catch { /* Optional local information. */ }
  }
  async function unsubscribeBrowser(owner, subscription, reason) {
    trace(owner,'Désabonnement demandé par Kinball Coach · ' + reason,true);
    try {
      const result = await subscription.unsubscribe();
      trace(owner,(result === true ? 'Désabonnement confirmé' : 'Désabonnement non confirmé') + ' · ' + reason,true);
      if (result === true) archivePresence(owner);
      return result;
    } catch (error) {
      trace(owner,'Échec du désabonnement · ' + reason,true);
      throw error;
    }
  }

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

  async function removeDevice(db, owner, reason = 'nettoyage en attente', requester = owner) {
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
      if (!subscription) return true;
      if (device?.owner) observeSubscription(device.owner,subscription);
      return await unsubscribeBrowser(deviceOwner ?? requester,subscription,reason) === true;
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

  const lifecycle = { scheduleCheck, observeSubscription, archivePresence, presence, unsubscribeBrowser, storedDevice, rememberDevice, intent, rememberIntent, marker, sessionFor, trace, diagnostics, notice, showState,
    getBinding, binding, retireDisplay, deviceLock, removeDevice, pendingCleanup, flushRevocation, generation: () => generation };
  const pushModule = () => import('./web-push-settings.js');

  function observe(owner, db) {
    // An empty session can be temporary. Explicit sign-out goes through disconnect.
    if (!owner) {
      if (observedAccount) {
        try {
          if (storedDevice()?.owner === observedAccount.owner) trace(observedAccount.owner,'Session momentanément absente');
        } catch { /* Storage may also be temporarily unavailable. */ }
      }
      clearAccountUI();
      generation++;
      stopCheck();
      observedAccount = null;
      observation = null;
      checked = false;
      return;
    }
    if (!db) return;
    if (observedAccount?.owner !== owner) {
      if (observedAccount) clearAccountUI();
      generation++;
      stopCheck();
      observedAccount = {owner, db};
      checked = false;
      observation = null;
    }
    if (checked || observation) return observation;
    const captured = generation;
    const work = deviceLock(async () => {
      if (generation !== captured) return;
      let current;
      try { current = storedDevice(); }
      catch {
        // Cannot establish the owner. Block display, keep the subscription and proof.
        await retireDisplay(await navigator.serviceWorker?.getRegistration());
        return 'unknown';
      }
      if (current && current.owner !== owner) {
        await sessionFor(db, owner);
        if (generation !== captured) return;
        rememberIntent(current.owner, intent(current.owner));
        trace(current.owner,'Changement de compte');
        const removed = await removeDevice(null,current.owner,'changement de compte');
        if (!removed.safe || storedDevice()) return 'cleanup';
      }
      if (generation !== captured) return;
      // Clearing site storage can leave a worker binding behind. Never adopt it.
      if (!storedDevice() && typeof caches !== 'undefined' && await getBinding()) {
        await sessionFor(db, owner);
        if (generation !== captured) return;
        if (!(await removeDevice(null,null,'liaison locale manquante',owner)).done) return 'cleanup';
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
      if (generation === captured) {
        checked = state !== 'unknown' && state !== 'preparing' && state !== 'cleanup';
        showState(owner,state);
      }
      return state;
    }).catch(() => 'unknown').finally(() => {
      if (observation === work) {
        observation = null;
        if (generation === captured && checkTimer === undefined) scheduleCheck(owner);
      }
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
          stopCheck();
          observedAccount = null;
          clearAccountUI();
          checked = false;
          if (device) trace(owner,'Déconnexion volontaire');
          if (session) rememberIntent(owner,{...intent(owner),paused:marker(session)});
          return (await removeDevice(session ? db : null,owner,'déconnexion volontaire')).safe;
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
  const refresh = () => {
    if (!observedAccount) return;
    if (observation) {
      if (!refreshQueued) {
        refreshQueued = true;
        observation.then(() => { refreshQueued = false; refresh(); });
      }
      return;
    }
    checked = false;
    retryObservation();
  };
  window.addEventListener('online', refresh);
  const foreground = () => {
    if (!observation && canCheck(observedAccount?.owner)) refresh();
  };
  window.addEventListener('focus', foreground);
  window.addEventListener('pagehide', stopCheck);
  window.addEventListener('pageshow', event => { if (event.persisted) foreground(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
    else stopCheck();
  });
  navigator.serviceWorker?.addEventListener?.('message', event => {
    if (event.data?.type === 'kc-push-change' && event.source && event.source === navigator.serviceWorker.controller) refresh();
  });
  navigator.permissions?.query?.({name:'notifications'}).then(status => {
    status.addEventListener('change', refresh);
  }).catch(() => {}); // Not supported everywhere. Foreground checks remain active.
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

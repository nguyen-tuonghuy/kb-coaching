const CATEGORIES = ['videos', 'messages', 'training'];

async function rpc(db, name, args) {
  const query = db.rpc(name, args);
  const { data, error } = await (query.abortSignal ? query.abortSignal(AbortSignal.timeout(5000)) : query);
  if (error) throw error;
  return data;
}

function platformIssue() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches) {
    return 'Sur iPhone ou iPad (iOS 16.4 ou ultérieur), ouvre le menu Partager, choisis « Sur l’écran d’accueil », puis ouvre Kinball Coach depuis son icône.';
  }
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) ||
      !('Notification' in window) || !('caches' in window)) {
    return 'Les notifications push sont indisponibles dans ce navigateur.';
  }
  if (Notification.permission === 'denied') {
    return 'Les notifications sont bloquées. Tu peux les autoriser dans les réglages de ce site ou de l’appareil.';
  }
  return '';
}

function decodeKey(key) {
  return Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='), char => char.charCodeAt(0));
}

const labels = {
  disabled: 'Notifications désactivées sur cet appareil.',
  active: 'Abonnement enregistré. Lance un test pour vérifier la réception.',
  cleanup: 'Désactivation incomplète. Utilise « Désactiver » pour reprendre le nettoyage.',
  confirmation: 'Ancien abonnement désactivé pour un motif inconnu. Confirme son remplacement avec « Activer ».',
  noLock: 'Ce navigateur ne permet pas de sécuriser la liaison entre onglets. Utilise un navigateur compatible.',
  conflict: 'Cet abonnement est déjà enregistré. Réessaie d’activer les notifications pour le remplacer.',
  repair: 'L’abonnement doit être réparé. Utilise « Activer sur cet appareil » pour le rétablir.',
  blocked: 'Les notifications sont bloquées par le navigateur. Vérifie les réglages de cet appareil.',
  unknown: 'État temporairement indéterminé. Réessaie lorsque la connexion sera disponible.',
  preparing: 'L’application se prépare. Ferme ces réglages et réessaie.',
  unavailable: 'Les notifications push ne sont pas encore disponibles pour ce compte.',
};

function recoveryText(counts) {
  const items = [];
  for (const [category, singular, plural] of [
    ['videos','nouvelle vidéo','nouvelles vidéos'],
    ['annotations','analyse ou annotation','analyses ou annotations'],
    ['messages','nouveau message','nouveaux messages'],
    ['training','collecte ouverte','collectes ouvertes'],
  ]) {
    const n = counts?.[category];
    if (Number.isSafeInteger(n) && n > 0) items.push(n + ' ' + (n === 1 ? singular : plural));
  }
  return items.length ? 'Pendant l’interruption des notifications, tu as reçu ' + items.join(', ') + '.' : '';
}

// Browser providers can rotate the encryption keys without changing the URL.
// Keep only a digest of keys confirmed by register_web_push.
async function fingerprint(subscription) {
  if (!subscription) return null;
  const {p256dh,auth} = subscription.toJSON().keys;
  const bytes = new TextEncoder().encode(JSON.stringify([p256dh,auth]));
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
}

async function matchesBrowser(registration, device) {
  const live = await registration.pushManager.getSubscription();
  return live && live.endpoint === device.endpoint && (!live.expirationTime || live.expirationTime > Date.now()) &&
    await fingerprint(live) === device.keyDigest;
}

let recoveryTimer;
const recoveryDelays = [75000,240000];

// Claim only from a visible, authenticated screen able to present the summary.
// Failures leave the repaired subscription intact and the next check retryable.
async function recover(db, owner, lifecycle, guard, device, registration, attempt = 0) {
  const visible = () => document.visibilityState === 'visible' && document.querySelector('.app > .top')
    && window.KinballCoach?.app?.currentUser?.id === owner && Notification.permission === 'granted';
  if (!lifecycle.notice || !visible()) return;
  const ready = async () => {
    const saved = lifecycle.storedDevice();
    if (!saved || saved.proof !== device.proof || saved.id !== device.id || saved.checkedAt !== 0 ||
        !await matchesBrowser(registration,device) || await lifecycle.getBinding() !== device.id) return false;
    await guard();
    return visible();
  };
  try {
    if (!await ready()) return;
    clearTimeout(recoveryTimer);
    const counts = await rpc(db,'claim_web_push_recovery',{p_proof:device.proof});
    if (!await ready()) return;
    if (counts?.deferred === true) {
      // Another device is still delivering. Keep checkedAt at zero for foreground
      // recovery, and never hold the device lock while waiting for the dispatcher.
      if (attempt < recoveryDelays.length) {
        recoveryTimer = setTimeout(() => lifecycle.deviceLock(() =>
          recover(db,owner,lifecycle,guard,device,registration,attempt+1)
        ).catch(() => {}), recoveryDelays[attempt]);
      }
      return;
    }
    const text = recoveryText(counts);
    if (text) lifecycle.notice(owner,text,false);
    lifecycle.rememberDevice({...device,checkedAt:Date.now()});
  } catch { lifecycle.trace?.(owner,'Récapitulatif différé'); }
}

export async function reconcileDevice(db, owner, lifecycle, explicit = false) {
  const { storedDevice, rememberDevice, intent, rememberIntent, sessionFor, marker,
    getBinding, binding, retireDisplay, removeDevice, pendingCleanup, flushRevocation, generation } = lifecycle;
  const epoch = generation();
  let attempted = false;
  const reportRepair = succeeded => {
    void sessionFor(db,owner).then(() => {
      if (generation() === epoch) return rpc(db,'report_web_push_repair',{p_succeeded:succeeded});
    }).catch(() => {});
  };
  try {
    const session = await sessionFor(db, owner);
    if (pendingCleanup(owner) || (!intent(owner).enabled && storedDevice()?.owner === owner)) {
      const current = storedDevice();
      const done = current?.owner === owner ? (await removeDevice(db,owner)).done : await flushRevocation(db,owner);
      if (!done) return 'cleanup';
    }
    const paused = intent(owner).paused;
    if (paused && (paused === marker(session) || paused === "unknown")) return 'disabled';
    if (!navigator.locks) return 'noLock';
    if (!explicit && !intent(owner).enabled) return 'disabled';
    if (Notification.permission !== 'granted') {
      lifecycle.trace?.(owner, Notification.permission === 'denied' ? 'Autorisation bloquée' : 'Autorisation à confirmer');
      return Notification.permission === 'denied' ? 'blocked' : 'repair';
    }
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) return 'preparing';

    let device = storedDevice();
    if (device && device.owner !== owner) {
      rememberIntent(device.owner, intent(device.owner));
      const removed = await removeDevice(null,device.owner,'changement de compte');
      if (!removed.safe || storedDevice()) return 'cleanup';
      device = null;
    }
    if (device?.conflict && !explicit) return 'conflict';
    let subscription = await registration.pushManager.getSubscription();
    const moved = subscription && device?.endpoint && device.endpoint !== subscription.endpoint;
    if (device && (!subscription || moved)) {
      lifecycle.archivePresence?.(owner);
      lifecycle.trace?.(owner,subscription ? 'Adresse d’abonnement modifiée dans le navigateur' : 'Abonnement navigateur absent');
    }
    lifecycle.scheduleCheck?.(owner,subscription?.expirationTime);
    let keyDigest = await fingerprint(subscription);
    const keysConfirmed = keyDigest && device?.keyDigest === keyDigest;
    if (subscription && device?.keyDigest && !keysConfirmed) {
      if (!moved) lifecycle.archivePresence?.(owner);
      lifecycle.trace?.(owner,'Clés de l’abonnement modifiées');
    }
    if (subscription && device) lifecycle.observeSubscription?.(owner,subscription);
    const bound = await getBinding();
    const freshCheck = device?.checkedAt > Date.now() - 45000;
    if (!explicit && freshCheck && keysConfirmed && device.sessionMarker === marker(session) && device.id && bound === device.id && subscription?.endpoint === device.endpoint &&
        (!subscription.expirationTime || subscription.expirationTime > Date.now())) return 'active';

    const server = await rpc(db, 'web_push_device_state', {
      p_proof: device?.proof ?? null, p_endpoint: subscription?.endpoint ?? null,
    });
    if (!server?.key) return 'unavailable';
    if (server.state === 'revoked' && !explicit) {
      await sessionFor(db,owner);
      if (generation() !== epoch || !intent(owner).enabled) return 'disabled';
      rememberIntent(owner, {enabled:false});
      return (await removeDevice(db,owner,'révocation côté serveur')).done ? 'disabled' : 'cleanup';
    }
    const legacy = server.state === 'unknown_disabled';
    if (legacy && !explicit) {
      // Preserve consent and proof while requiring confirmation. Retire the display binding.
      await sessionFor(db,owner);
      await retireDisplay(registration);
      return 'confirmation';
    }
    const guard = async () => {
      const current = await sessionFor(db, owner);
      if (generation() !== epoch || !intent(owner).enabled || intent(owner).paused || pendingCleanup(owner) ||
          marker(current) !== marker(session)) throw new Error('Push account changed');
    };
    if (generation() !== epoch) return 'disabled';
    if (explicit || paused) rememberIntent(owner, {enabled:true,optOut:intent(owner).optOut});
    const key = decodeKey(server.key);
    const oldKey = subscription?.options?.applicationServerKey;
    const differentKey = oldKey && (
      oldKey.byteLength !== key.length || new Uint8Array(oldKey).some((byte,index) => byte !== key[index])
    );
    const replace = subscription && (
      !device ? 'abonnement sans liaison locale' :
      legacy ? 'remplacement confirmé d’un ancien abonnement' :
      device.conflict ? 'conflit d’abonnement' :
      server.state === 'revoked' ? 'révocation côté serveur' :
      server.state === 'expired' && server.matches ? 'invalidation par le fournisseur' :
      differentKey ? 'changement de clé serveur' :
      subscription.expirationTime && subscription.expirationTime <= Date.now() ? 'échéance du navigateur atteinte' : null
    );
    const finish = async id => {
      if (!await matchesBrowser(registration,{endpoint:subscription.endpoint,keyDigest})) return 'unknown';
      await guard();
      const pending = server.state === 'expired' || server.recovery_pending;
      const saved = {...device,conflict:false,id,endpoint:subscription.endpoint,keyDigest,
        checkedAt:pending ? 0 : Date.now(),sessionMarker:marker(session)};
      rememberDevice(saved);
      if (attempted) reportRepair(true);
      attempted = false;
      if (pending) await recover(db,owner,lifecycle,guard,saved,registration);
      return 'active';
    };
    const registered = server.state === 'active' && server.matches && keysConfirmed && !replace;
    if (registered && bound === server.id) return await finish(server.id);
    attempted = !explicit;
    await guard();
    if (registered) {
      if (!await matchesBrowser(registration,{endpoint:subscription.endpoint,keyDigest})) return 'unknown';
      await binding(server.id);
      try { await guard(); }
      catch (error) { await retireDisplay(registration); throw error; }
      return await finish(server.id);
    }
    if (server.state === 'expired') lifecycle.trace?.(owner,'Abonnement invalidé par le fournisseur');
    if (replace || !subscription) await retireDisplay(registration);
    if (replace) {
      // The browser can rotate its subscription while Supabase is responding.
      const live = await registration.pushManager.getSubscription();
      if (live?.endpoint !== subscription.endpoint || await fingerprint(live) !== keyDigest) return 'unknown';
      await guard();
      // A tab opened before deployment may still provide the previous lifecycle.
      let released;
      if (lifecycle.unsubscribeBrowser) released = await lifecycle.unsubscribeBrowser(owner,subscription,replace);
      else {
        lifecycle.trace?.(owner,'Désabonnement demandé par Kinball Coach · ' + replace);
        try {
          released = await subscription.unsubscribe();
          lifecycle.trace?.(owner,(released === true ? 'Désabonnement confirmé' : 'Désabonnement non confirmé') + ' · ' + replace);
        } catch (error) {
          lifecycle.trace?.(owner,'Échec du désabonnement · ' + replace);
          throw error;
        }
      }
      if (released !== true) return 'repair';
      subscription = null;
    }
    if (server.state === 'revoked' || legacy) device = null;
    if (!device) {
      device = {owner,proof:crypto.randomUUID()};
      rememberDevice(device);
    }
    if (!subscription) {
      try {
        subscription = await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
        lifecycle.observeSubscription?.(owner,subscription);
        lifecycle.scheduleCheck?.(owner,subscription.expirationTime);
        keyDigest = await fingerprint(subscription);
      } catch (error) {
        if (error?.name === 'NotAllowedError' || error?.name === 'InvalidStateError') return 'repair';
        throw error;
      }
    }
    await guard();
    if (!await matchesBrowser(registration,{endpoint:subscription.endpoint,keyDigest})) return 'unknown';
    // Persist the proof and endpoint before writing. A lost HTTP response can then be replayed.
    rememberDevice({...device,endpoint:subscription.endpoint,keyDigest:null,checkedAt:0});
    const {keys} = subscription.toJSON();
    const id = await rpc(db, 'register_web_push', {
      p_owner:owner,p_proof:device.proof,p_endpoint:subscription.endpoint,p_p256dh:keys.p256dh,p_auth:keys.auth,
    });
    await guard();
    if (!await matchesBrowser(registration,{endpoint:subscription.endpoint,keyDigest})) return 'unknown';
    await binding(id);
    try { await guard(); }
    catch (error) { await retireDisplay(registration); throw error; }
    lifecycle.trace?.(owner,'Abonnement enregistré');
    return await finish(id);
  } catch (error) {
    if (error?.code === '23505' && generation() === epoch) {
      const device = storedDevice();
      if (device?.owner === owner && intent(owner).enabled && !pendingCleanup(owner)) {
        rememberDevice({...device,conflict:true,checkedAt:0});
      }
      return 'conflict';
    }
    // Network/storage failures leave consent and the known subscription available for a later retry.
    lifecycle.trace?.(owner,'Vérification interrompue');
    return 'unknown';
  } finally {
    if (attempted && generation() === epoch) {
      lifecycle.trace?.(owner,'Réparation différée');
      reportRepair(false);
    }
  }
}

export function openSettings(db, owner, lifecycle) {
  const { storedDevice, deviceLock, removeDevice, intent, rememberIntent, sessionFor, pendingCleanup } = lifecycle;
  const dialog = document.querySelector('#webPushDialog');
  if (!owner || !dialog || dialog.open) return;
  const status = dialog.querySelector('[role=status]');
  const epoch = lifecycle.generation();
  dialog.querySelector('details[data-push-log]')?.remove();
  const details = document.createElement('details');
  details.dataset.pushLog = '';
  const summary = document.createElement('summary');
  summary.textContent = 'Diagnostic de cet appareil';
  const log = document.createElement('ul');
  details.append(summary,log);
  status.after(details);
  details.ontoggle = async () => {
    if (!details.open) return;
    log.replaceChildren();
    try { await sessionFor(db,owner); }
    catch { log.textContent = 'Reconnecte-toi pour consulter ce diagnostic.'; return; }
    const entries = lifecycle.diagnostics?.(owner) || [];
    const recent = at => Number.isFinite(at) && at <= Date.now() && at > Date.now()-30*86400000;
    const format = at => new Date(at).toLocaleString('fr-FR');
    try {
      const device = storedDevice();
      const cache = await caches.open('kc-device-binding-v1');
      if (device?.owner === owner && device.id) {
        const cached = async path => {
          try { return await (await cache.match(new URL(path,location.href)))?.json(); }
          catch { return null; }
        };
        const [receipt,changes] = await Promise.all([cached('__push-last-show'),cached('__push-changes')]);
        if (receipt?.device === device.id && recent(receipt.at)) {
          entries.push({at:receipt.at,reason:'Dernier affichage accepté par le navigateur (lecture inconnue)'});
        }
        if (changes?.device === device.id && Array.isArray(changes.events)) {
          const signals = new Map([
            ['renewed','Le navigateur signale un nouvel abonnement'],
            ['lost','Le navigateur signale la perte de l’abonnement'],
            ['unknown','Le navigateur signale un changement d’abonnement']
          ]);
          for (const event of changes.events.slice(0,12)) {
            if (recent(event?.at) && signals.has(event.type)) entries.push({at:event.at,reason:signals.get(event.type)});
          }
        }
      }
    } catch { /* The local history is available offline. */ }
    if (epoch !== lifecycle.generation() || !dialog.open || !details.isConnected) return;
    log.replaceChildren();
    const last = lifecycle.presence?.(owner);
    const line = text => {
      const item = document.createElement('li');
      item.textContent = text;
      log.append(item);
    };
    if (last) {
      line('Dernière présence dans le navigateur · ' + format(last.at));
      line(Number.isFinite(last.expires) && last.expires > 0 && last.expires <= 8.64e15
        ? 'Échéance annoncée · ' + format(last.expires) : 'Aucune échéance annoncée par le navigateur');
    }
    if (!entries.length && !last) log.textContent = 'Aucun événement récent.';
    for (const {at,reason} of entries.sort((a,b)=>b.at-a.at)) line(format(at) + ' · ' + reason);
  };
  const buttons = Object.fromEntries(['enable', 'disable', 'test', 'save'].map(action =>
    [action, dialog.querySelector(`[data-push-action="${action}"]`)]));
  const fields = Object.fromEntries(CATEGORIES.map(category => [category, dialog.querySelector(`[name="${category}"]`)]));
  let pending = false, active = false, available = true, applicable = false, preferencesLoaded = false;
  const sync = () => {
    try {
      const cleanup = pendingCleanup(owner);
      buttons.enable.disabled = pending || active || !available || !applicable || !navigator.locks || cleanup;
      buttons.disable.disabled = pending || (!intent(owner).enabled && !cleanup);
      buttons.test.disabled = pending || !active || !applicable;
    } catch {
      buttons.enable.disabled = buttons.disable.disabled = buttons.test.disabled = true;
      status.textContent = 'Stockage du navigateur indisponible. Réessaie après avoir rétabli l’accès aux données du site.';
    }
    buttons.save.disabled = pending || !preferencesLoaded;
    Object.values(fields).forEach(field => { field.disabled = buttons.save.disabled; });
  };
  const report = async (action, fallback) => {
    if (pending) return;
    pending = true;
    sync();
    try { await action(); }
    catch { status.textContent = fallback; }
    finally { pending = false; sync(); }
  };
  buttons.enable.onclick = () => report(async () => {
    if (!navigator.locks || pendingCleanup(owner)) return;
    const optOut = intent(owner).optOut;
    if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') {
      status.textContent = platformIssue() || 'Autorisation non accordée.';
      applicable = !platformIssue();
      return;
    }
    const state = await deviceLock(async () => {
      await sessionFor(db, owner);
      if (intent(owner).optOut !== optOut || pendingCleanup(owner)) return 'disabled';
      rememberIntent(owner,{...intent(owner),enabled:true});
      return reconcileDevice(db, owner, lifecycle, true);
    });
    active = state === 'active';
    lifecycle.showState?.(owner,state);
    status.textContent = labels[state];
  }, 'Impossible d’activer les notifications sur cet appareil.');
  buttons.disable.onclick = () => report(async () => {
    try {
      const done = await deviceLock(async () => {
        await sessionFor(db,owner);
        rememberIntent(owner,{enabled:false,optOut:crypto.randomUUID()});
        lifecycle.trace?.(owner,'Désactivation volontaire');
        if (storedDevice()?.owner === owner) return (await removeDevice(db,owner,'désactivation volontaire')).done;
        return lifecycle.flushRevocation(db,owner);
      });
      status.textContent = labels[done ? 'disabled' : 'cleanup'];
      lifecycle.showState?.(owner,done ? 'disabled' : 'cleanup');
    } finally { active = false; }
  }, 'Désactivation incomplète. Réessaie depuis cet appareil.');
  buttons.test.onclick = () => report(async () => {
    await deviceLock(async () => {
      await sessionFor(db,owner);
      const device = storedDevice();
      if (device?.owner !== owner || pendingCleanup(owner)) throw new Error('Push device unavailable');
      await rpc(db,'test_web_push',{p_proof:device.proof});
    });
    status.textContent = 'Test mis en file d’attente. Il devrait arriver dans les prochaines minutes.';
  }, 'Test indisponible. Attends deux minutes avant de réessayer.');
  buttons.save.onclick = () => report(async () => {
    const values = Object.fromEntries(CATEGORIES.map(category => [category, fields[category].checked]));
    const { error } = await db.from('web_push_preferences').upsert({ user_id: owner, ...values });
    if (error) throw error;
    status.textContent = 'Préférences enregistrées pour ton compte.';
  }, 'Impossible d’enregistrer les préférences.');

  dialog.showModal();
  status.textContent = 'Vérification de cet appareil…';
  report(async () => {
    const issue = platformIssue();
    applicable = !issue;
    const preferences = await db.from('web_push_preferences').select(CATEGORIES.join(',')).eq('user_id', owner).maybeSingle();
    if (!preferences.error) {
      for (const category of CATEGORIES) fields[category].checked = preferences.data?.[category] ?? true;
      preferencesLoaded = true;
    }
    if (issue && !pendingCleanup(owner)) { status.textContent = issue; return; }
    const state = await deviceLock(() => reconcileDevice(db, owner, lifecycle));
    lifecycle.showState?.(owner,state);
    if (state === 'disabled') available = Boolean(await rpc(db, 'web_push_public_key'));
    active = state === 'active';
    if (state !== 'disabled') available = state !== 'unavailable';
    status.textContent = labels[!available ? 'unavailable' : state];
  }, 'Impossible de lire l’état des notifications.');
}

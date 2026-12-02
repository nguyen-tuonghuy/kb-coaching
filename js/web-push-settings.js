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
  active: 'Notifications actives sur cet appareil.',
  repair: 'L’abonnement doit être réparé. Utilise « Activer sur cet appareil » pour le rétablir.',
  blocked: 'Les notifications sont bloquées par le navigateur. Vérifie les réglages de cet appareil.',
  unknown: 'État temporairement indéterminé. Réessaie lorsque la connexion sera disponible.',
  preparing: 'L’application se prépare. Ferme ces réglages et réessaie.',
  unavailable: 'Les notifications push ne sont pas encore disponibles pour ce compte.',
};

export async function reconcileDevice(db, owner, lifecycle, explicit = false) {
  const { storedDevice, rememberDevice, intent, rememberIntent, sessionFor, marker,
    getBinding, binding, removeDevice, generation } = lifecycle;
  const epoch = generation();
  let attempted = false;
  try {
    const session = await sessionFor(db, owner);
    const paused = intent(owner).paused;
    if (paused && (paused === marker(session) || paused === "unknown")) return 'disabled';
    if (!explicit && !intent(owner).enabled) return 'disabled';
    if (Notification.permission === 'denied') return 'blocked';
    if (Notification.permission !== 'granted') return 'repair';
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.active) return 'preparing';

    let device = storedDevice();
    if (device && device.owner !== owner) {
      rememberIntent(device.owner, intent(device.owner));
      await removeDevice(null, device.owner);
      device = null;
    }
    let subscription = await registration.pushManager.getSubscription();
    const bound = await getBinding();
    const freshCheck = device?.checkedAt > Date.now() - 45000;
    if (!explicit && freshCheck && device.id && bound === device.id && subscription?.endpoint === device.endpoint &&
        (!subscription.expirationTime || subscription.expirationTime > Date.now())) return 'active';

    const server = await rpc(db, 'web_push_device_state', {
      p_proof: device?.proof ?? null, p_endpoint: subscription?.endpoint ?? null,
    });
    if (!server?.key) return 'unavailable';
    if (server.state === 'revoked' && !explicit) {
      if (generation() !== epoch || !intent(owner).enabled) return 'disabled';
      rememberIntent(owner, {enabled:false});
      await removeDevice(null, owner);
      return 'disabled';
    }
    const guard = async () => {
      const current = await sessionFor(db, owner);
      if (generation() !== epoch || !intent(owner).enabled || intent(owner).paused ||
          marker(current) !== marker(session)) throw new Error('Push account changed');
    };
    if (generation() !== epoch) return 'disabled';
    if (explicit || paused) rememberIntent(owner, {enabled:true});
    const key = decodeKey(server.key);
    const oldKey = subscription?.options?.applicationServerKey;
    const differentKey = oldKey && (
      oldKey.byteLength !== key.length || new Uint8Array(oldKey).some((byte,index) => byte !== key[index])
    );
    const replace = subscription && (!device || server.state === 'revoked' ||
      (server.state === 'expired' && server.matches) || differentKey ||
      (subscription.expirationTime && subscription.expirationTime <= Date.now()));
    if (server.state === 'active' && server.matches && !replace && bound === server.id) {
      await guard();
      rememberDevice({...device,id:server.id,endpoint:subscription.endpoint,checkedAt:Date.now(),sessionMarker:marker(session)});
      return 'active';
    }
    // Without an origin-wide lock, automatic repair cannot safely race an explicit action in another tab.
    if (!explicit && !navigator.locks) return 'repair';
    attempted = !explicit;
    await guard();
    if (server.state === 'active' && server.matches && !replace) {
      await binding(server.id);
      try { await guard(); }
      catch (error) { await binding(null); throw error; }
      rememberDevice({...device,id:server.id,endpoint:subscription.endpoint,checkedAt:Date.now(),sessionMarker:marker(session)});
      if (attempted) void rpc(db,'report_web_push_repair',{p_succeeded:true}).catch(() => {});
      attempted = false;
      return 'active';
    }
    if (replace) {
      await binding(null);
      if (await subscription.unsubscribe() !== true) return 'repair';
      subscription = null;
    }
    if (server.state === 'revoked') device = null;
    if (!device) {
      device = {owner,proof:crypto.randomUUID()};
      rememberDevice(device);
    }
    if (!subscription) {
      await binding(null);
      try {
        subscription = await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      } catch (error) {
        if (error?.name === 'NotAllowedError' || error?.name === 'InvalidStateError') return 'repair';
        throw error;
      }
    }
    await guard();
    // Persist the proof and endpoint before writing. A lost HTTP response can then be replayed.
    rememberDevice({...device,endpoint:subscription.endpoint,checkedAt:0});
    const {keys} = subscription.toJSON();
    const id = await rpc(db, 'register_web_push', {
      p_owner:owner,p_proof:device.proof,p_endpoint:subscription.endpoint,p_p256dh:keys.p256dh,p_auth:keys.auth,
    });
    await guard();
    await binding(id);
    try { await guard(); }
    catch (error) { await binding(null); throw error; }
    rememberDevice({...device,id,endpoint:subscription.endpoint,checkedAt:Date.now(),sessionMarker:marker(session)});
    if (attempted) void rpc(db,'report_web_push_repair',{p_succeeded:true}).catch(() => {});
    attempted = false;
    return 'active';
  } catch {
    // Network/storage failures leave consent and the known subscription available for a later retry.
    return 'unknown';
  } finally {
    if (attempted && generation() === epoch) {
      void rpc(db,'report_web_push_repair',{p_succeeded:false}).catch(() => {});
    }
  }
}

export function openSettings(db, owner, lifecycle) {
  const { storedDevice, deviceLock, removeDevice, intent, rememberIntent, sessionFor } = lifecycle;
  const dialog = document.querySelector('#webPushDialog');
  if (!owner || !dialog || dialog.open) return;
  const status = dialog.querySelector('[role=status]');
  const buttons = Object.fromEntries(['enable', 'disable', 'test', 'save'].map(action =>
    [action, dialog.querySelector(`[data-push-action="${action}"]`)]));
  const fields = Object.fromEntries(CATEGORIES.map(category => [category, dialog.querySelector(`[name="${category}"]`)]));
  let pending = false, active = false, available = true, applicable = false, preferencesLoaded = false;
  const sync = () => {
    buttons.enable.disabled = pending || active || !available || !applicable;
    buttons.disable.disabled = pending || !intent(owner).enabled;
    buttons.test.disabled = pending || !active || !applicable;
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
    if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') {
      status.textContent = platformIssue() || 'Autorisation non accordée.';
      applicable = !platformIssue();
      return;
    }
    const state = await deviceLock(async () => {
      await sessionFor(db, owner);
      rememberIntent(owner,{...intent(owner),enabled:true});
      return reconcileDevice(db, owner, lifecycle, true);
    });
    active = state === 'active';
    status.textContent = labels[state];
  }, 'Impossible d’activer les notifications sur cet appareil.');
  buttons.disable.onclick = () => report(async () => {
    try { await deviceLock(async () => {
      await sessionFor(db, owner);
      rememberIntent(owner,{enabled:false});
      if (storedDevice()?.owner === owner) await removeDevice(db, owner);
    }); }
    finally { active = false; }
    status.textContent = 'Notifications désactivées sur cet appareil.';
  }, 'Désactivation incomplète. Réessaie depuis cet appareil.');
  buttons.test.onclick = () => report(async () => {
    await rpc(db, 'test_web_push', { p_proof: storedDevice()?.proof });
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
    if (issue) { status.textContent = issue; return; }
    const state = await deviceLock(() => reconcileDevice(db, owner, lifecycle));
    if (state === 'disabled') available = Boolean(await rpc(db, 'web_push_public_key'));
    active = state === 'active';
    if (state !== 'disabled') available = state !== 'unavailable';
    status.textContent = labels[!available ? 'unavailable' : state];
  }, 'Impossible de lire l’état des notifications.');
}

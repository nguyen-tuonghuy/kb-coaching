/* One Drive transfer path for the player's space and the coach's selected player. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const uploadId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
  const mimeTypes = new Map([['mov','video/quicktime'],['mp4','video/mp4'],['m4v','video/x-m4v'],['webm','video/webm']]);

  async function mount({db,state,loadVideos,onSpaceReady}) {
    const {groupId,playerId,isCoach,config} = state;
    const owner = state.user?.id, route = location.search;
    if (state.reference || !groupId || !playerId || !owner) return;
    const card = $('#uploadCard'), toggle = $('#toggleCoachUpload'), send = $('#uploadBtn');
    const fileInput = $('#fileInput'), title = $('#titleInput'), comment = $('#commentInput');
    const status = $('#uploadStatus'), progress = $('#uploadProgress'), bar = progress.firstElementChild;
    const controls = [fileInput,title,comment,toggle,send,$('#syncBtn')];
    let pending = null, transfer = null, cancelled = false, busy = false;

    const current = () => !cancelled && !state.reference && state.user?.id === owner && state.isCoach === isCoach &&
      state.groupId === groupId && state.playerId === playerId && location.search === route && state.config === config;
    async function checkSession() {
      const {data,error} = await db.auth.getSession();
      if (error || !current() || data?.session?.user?.id !== owner || !data.session.access_token) {
        throw new Error('Compte ou espace modifié. Recharge la page avant tout nouvel envoi.');
      }
      return data.session.access_token;
    }

    if (isCoach) {
      const unavailable = reason => { $('#staffNotice').textContent += ' ' + reason; };
      const playerName = config?.player_name?.trim();
      if (!playerName || config.player_id !== playerId) return unavailable('Dépôt impossible sans joueur identifié.');
      if (!config.drive_folder_id) return unavailable('Aucun dossier Drive lié pour ce joueur.');
      try {
        const [group,coach] = await Promise.all([
          db.from('coaching_groups').select('id,name').eq('id',groupId).maybeSingle(),
          db.from('coaching_group_coaches').select('group_id').eq('group_id',groupId).eq('user_id',owner).maybeSingle(),
        ]);
        if (group.error || group.data?.id !== groupId || !group.data.name?.trim() ||
            coach.error || coach.data?.group_id !== groupId) throw new Error();
        await checkSession();
        state.groupName = group.data.name.trim();
        $('#subtitle').textContent = state.groupName;
        $('#uploadTitle').textContent = 'Déposer une vidéo pour ' + playerName;
        $('#uploadDestination').textContent = 'Groupe ' + state.groupName + ' · La vidéo sera visible dans l’espace de ce joueur.';
        comment.closest('.field').classList.add('hidden');
        toggle.classList.remove('hidden');
        toggle.onclick = () => {
          const open = card.classList.toggle('hidden') === false;
          toggle.setAttribute('aria-expanded',String(open));
          toggle.textContent = open ? 'Masquer le formulaire' : 'Ajouter une vidéo';
        };
      } catch {
        return unavailable('Impossible de vérifier le groupe ou tes droits pour le dépôt. Recharge la page.');
      }
    } else card.classList.remove('hidden');

    const invalidateSpace = onSpaceReady?.({checkSession,current});
    db.auth.onAuthStateChange?.((_event,session) => {
      if (session?.user?.id === owner) return;
      cancelled = true;
      invalidateSpace?.();
      transfer?.abort();
      pending = null;
      card.classList.add('hidden');
      toggle.classList.add('hidden');
      fileInput.value = title.value = comment.value = '';
      $('#status').textContent = 'Compte modifié. Recharge la page.';
    });

    async function invoke(body) {
      const token = await checkSession();
      const {data,error} = await db.functions.invoke('player-drive',{headers:{Authorization:'Bearer '+token},body});
      if (error || !data || data.error) {
        if (body.action === 'init_upload' && error?.context?.status === 409) {
          let detail;
          try { detail = await error.context.clone().json(); } catch { /* Use the generic upload error. */ }
          if (detail?.code === 'reload_required') throw new Error('Recharge la page pour mettre à jour le module vidéo avant de réessayer.');
        }
        if (error?.context?.status === 403) throw new Error('Tu n’as pas accès au dossier vidéo de ce joueur.');
        throw new Error(body.action === 'init_upload'
          ? 'Préparation impossible. Vérifie la connexion et le dossier Drive.'
          : 'Envoi non confirmé. Vérifie le dossier Drive avant de réessayer.');
      }
      return data;
    }

    function put(url,file,mime) {
      progress.classList.remove('hidden');
      bar.style.width = '0%';
      return new Promise((resolve,reject) => {
        const xhr = transfer = new XMLHttpRequest();
        xhr.open('PUT',url,true);
        xhr.setRequestHeader('Content-Type',mime);
        xhr.upload.onprogress = event => {
          if (!event.lengthComputable || !current()) return;
          const percent = Math.round(event.loaded/event.total*100);
          bar.style.width = percent+'%';
          status.textContent = 'Envoi '+percent+' %';
        };
        // A CORS-filtered Drive response is inconclusive. Only finalize can confirm the file.
        xhr.onerror = () => resolve();
        xhr.onabort = () => reject(new Error('Envoi interrompu.'));
        xhr.onload = () => {
          if (!xhr.status || (xhr.status >= 200 && xhr.status < 300)) resolve();
          else reject(new Error('Google Drive a refusé la vidéo ('+xhr.status+').'));
        };
        xhr.send(file);
      });
    }

    fileInput.onchange = () => {
      pending = null;
      send.textContent = 'Envoyer la vidéo';
      status.textContent = '';
      progress.classList.add('hidden');
    };
    send.onclick = async () => {
      if (busy || send.disabled || !current() || card.classList.contains('hidden')) return;
      const file = pending?.file || fileInput.files?.[0];
      if (!file?.size) { status.textContent = 'Choisis une vidéo non vide.'; return; }
      const mime = file.type && file.type !== 'application/octet-stream' ? file.type :
        mimeTypes.get(file.name.split('.').pop().toLowerCase());
      if (!mime?.startsWith('video/')) { status.textContent = 'Le fichier sélectionné n’est pas une vidéo.'; return; }
      const metadata = {group_id:groupId,file_name:file.name,mime_type:mime,size_bytes:file.size};
      if (isCoach) metadata.player_id = playerId;
      const final = {...metadata,action:'finalize_upload',title:title.value.trim() || null};
      if (!isCoach) final.comment = comment.value.trim() || null;
      busy = true;
      controls.forEach(control => { control.disabled = true; });
      try {
        if (pending?.file !== file) {
          status.textContent = 'Préparation de l’envoi…';
          const init = await invoke({...metadata,action:'init_upload',...(!isCoach ? {signed_upload:true} : {})});
          await checkSession();
          if (init.player_id !== playerId || typeof init.upload_id !== 'string' || !uploadId.test(init.upload_id) ||
              !/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/.test(init.upload_url)) {
            throw new Error('Destination non confirmée. Aucune vidéo envoyée.');
          }
          await put(init.upload_url,file,mime);
          if (!current()) throw new Error('Compte ou espace modifié. Recharge la page.');
          pending = {file,id:init.upload_id};
        }
        final.upload_id = pending.id;
        status.textContent = 'Vérification dans Google Drive…';
        const result = await invoke(final);
        await checkSession();
        if (result.ok !== true || !result.video_id) throw new Error('Dépôt non confirmé. Réessaie la vérification.');
        pending = null;
        send.textContent = 'Envoyer la vidéo';
        fileInput.value = title.value = comment.value = '';
        bar.style.width = '100%';
        status.textContent = isCoach ? 'Vidéo ajoutée pour '+state.playerName+'.' : 'Vidéo envoyée au staff.';
        try { await loadVideos(); }
        catch { $('#status').textContent = 'Vidéo enregistrée. Recharge la page pour actualiser la liste.'; }
      } catch (error) {
        progress.classList.add('hidden');
        status.textContent = error.message || 'Impossible de terminer l’envoi.';
        if (pending) {
          send.textContent = 'Vérifier à nouveau';
          status.textContent += ' Si le fichier est absent de Drive, sélectionne-le à nouveau pour relancer l’envoi.';
          fileInput.value = '';
        }
      } finally {
        transfer = null;
        busy = false;
        controls.forEach(control => { control.disabled = false; });
      }
    };
  }
  window.KinballVideoUpload = {mount};
})();

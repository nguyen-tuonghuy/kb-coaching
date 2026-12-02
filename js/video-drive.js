(() => {
  const safeCodes = new Set([
    'invalid_request','session_expired','forbidden','video_not_found','root_missing','root_unavailable',
    'legacy_folder','folder_unavailable','folder_conflict','invalid_folder','folder_create_failed',
    'drive_unavailable','upload_failed','upload_not_found','upload_ambiguous','upload_expired','finalize_failed','setup_failed',
    'video_error','review_gone'
  ]);
  const legacyMessages = new Set([
    'Dossier Drive du joueur non configuré.','Dossier Drive non configuré.',
    "La vidéo n'a pas été retrouvée dans Drive après l'envoi."
  ]);

  async function invoke(db, body, fallback) {
    let result;
    try {
      result = await db.functions.invoke('player-drive',{body});
    } catch {
      throw new Error(fallback);
    }
    const {data,error} = result;
    if (!error && !data?.error) return data;
    const response = error?.context;
    const status = response?.status;
    const details = response?.clone ? await response.clone().json().catch(() => null) : data;
    if (safeCodes.has(details?.code) && typeof details.error === 'string') {
      throw Object.assign(new Error(details.error),{code:details.code});
    }
    if (status === 401) throw new Error('Session expirée. Reconnecte-toi puis réessaie.');
    if (status === 403) throw new Error('Tu n’as pas les droits nécessaires pour cette opération.');
    if (legacyMessages.has(details?.error)) throw new Error(details.error);
    throw new Error(fallback);
  }

  function transfer(url,file,onProgress) {
    return new Promise((resolve,reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT',url,true);
      xhr.setRequestHeader('Content-Type',file.type);
      xhr.upload.onprogress = event => {
        if (event.lengthComputable) onProgress(Math.round(event.loaded/event.total*100));
      };
      // A completed cross-origin upload can still lose its HTTP response.
      // Let the authoritative Drive lookup resolve this ambiguous outcome.
      xhr.onerror = () => resolve(false);
      xhr.ontimeout = () => resolve(false);
      xhr.onabort = () => resolve(false);
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(true);
        else if (xhr.status === 0) resolve(false);
        else reject(new Error('Échec du transfert de la vidéo vers Google Drive.'));
      };
      xhr.send(file);
    });
  }

  function bindPlayerUpload({db,state,updateFolder,loadVideos}) {
    const fileInput = document.getElementById('fileInput');
    const title = document.getElementById('titleInput');
    const comment = document.getElementById('commentInput');
    const status = document.getElementById('uploadStatus');
    const button = document.getElementById('uploadBtn');
    const progress = document.getElementById('uploadProgress');
    const bar = progress.firstElementChild;
    let pending = null;

    fileInput.addEventListener('change',() => {
      pending = null;
      progress.classList.add('hidden');
      bar.style.width = '0%';
      status.textContent = '';
    });

    button.onclick = async () => {
      if (button.disabled || state.isCoach) return;
      const file = fileInput.files?.[0];
      if (!file) { status.textContent = 'Choisis une vidéo.'; return; }
      if (!file.type.startsWith('video/')) { status.textContent = 'Le fichier sélectionné n’est pas une vidéo.'; return; }
      button.disabled = true;
      fileInput.disabled = true;
      const group = state.groupId;
      const body = {group_id:group,upload_protocol:2,file_name:file.name,mime_type:file.type,size_bytes:file.size};
      const finalize = () => {
        status.textContent = 'Finalisation du transfert…';
        return invoke(db,{...body,action:'finalize_upload',upload_ticket:pending.ticket,
          title:title.value.trim()||null,comment:comment.value.trim()||null},'Impossible de finaliser le transfert. Réessaie.');
      };
      try {
        let saved = false;
        if (pending && pending.file === file && pending.group === group) {
          try {
            await finalize();
            saved = true;
          } catch (error) {
            if (error.code === 'upload_expired') pending = null;
            else if (error.code !== 'upload_not_found') throw error;
          }
        } else {
          pending = null;
        }
        if (!saved) {
          if (!pending) {
            status.textContent = state.config?.drive_folder_id ? 'Préparation de l’envoi…' : 'Préparation de votre espace vidéo…';
            const init = await invoke(db,{...body,action:'init_upload'},'Impossible de démarrer le transfert.');
            if (!init?.upload_ticket || typeof init.upload_url !== 'string' ||
                !init.upload_url.startsWith('https://www.googleapis.com/upload/drive/')) {
              throw new Error('Le transfert n’a pas pu être préparé. Réessaie dans un instant.');
            }
            pending = {file,group,ticket:init.upload_ticket,url:init.upload_url};
            if (init.drive_folder_id) updateFolder(init.drive_folder_id);
          } else {
            const resumed = await invoke(db,{...body,action:'resume_upload',upload_ticket:pending.ticket},'Impossible de reprendre le transfert.');
            if (typeof resumed?.upload_url !== 'string' || !resumed.upload_url.startsWith('https://www.googleapis.com/upload/drive/')) {
              throw new Error('Impossible de reprendre le transfert.');
            }
            pending.url = resumed.upload_url;
          }
          progress.classList.remove('hidden');
          bar.style.width = '0%';
          status.textContent = 'Envoi de la vidéo…';
          const confirmed = await transfer(pending.url,file,percent => {
            bar.style.width = percent + '%';
            status.textContent = 'Envoi ' + percent + ' %';
          });
          try {
            await finalize();
          } catch (error) {
            if (!confirmed && error.code === 'upload_not_found') {
              throw new Error('Le transfert de la vidéo a été interrompu. Réessaie pour le reprendre.');
            }
            throw error;
          }
        }
        pending = null;
        fileInput.value = '';
        title.value = '';
        comment.value = '';
        bar.style.width = '100%';
        status.textContent = 'Vidéo envoyée au staff.';
        try { await loadVideos(); }
        catch { status.textContent = 'Vidéo envoyée au staff. Actualise pour la voir dans la liste.'; }
      } catch (error) {
        if (error.code === 'upload_expired') pending = null;
        status.textContent = error.message || 'Échec de l’envoi vidéo.';
      } finally {
        button.disabled = false;
        fileInput.disabled = false;
      }
    };
  }

  function folderId(value) {
    const input = value.trim();
    const id = /^[A-Za-z0-9_-]{10,200}$/.test(input)
      ? input : /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{10,200})\/?(?:[?#].*)?$/.exec(input)?.[1];
    if (!id) throw new Error('Renseigne un identifiant ou un lien de dossier Google Drive.');
    return id;
  }

  function bindCoachSetup({db,onChange,getGroupName}) {
    const panel = document.getElementById('driveSetup');
    const rootForm = document.getElementById('driveRootForm');
    const rootInput = document.getElementById('driveRootInput');
    const association = document.getElementById('driveAssociationForm');
    const associationInput = document.getElementById('driveAssociationInput');
    const status = document.getElementById('driveSetupStatus');
    let group = '', state = null, version = 0, selection = null;

    function clearAssociation() {
      selection = null;
      association.classList.add('hidden');
      associationInput.value = '';
    }
    function render() {
      rootForm.classList.toggle('hidden',!state?.can_manage);
      document.getElementById('driveRootState').textContent = state
        ? (state.root_configured ? 'Dossier racine configuré.' : 'Dossier racine à configurer.')
        : '';
      onChange();
    }
    async function load(groupId) {
      const currentVersion = ++version;
      group = groupId;
      state = null;
      clearAssociation();
      rootInput.value = '';
      panel.classList.remove('hidden');
      status.textContent = '';
      render();
      try {
        const {data,error} = await db.rpc('get_group_video_drive_setup',{p_group_id:groupId});
        if (error) throw error;
        if (currentVersion !== version) return;
        state = {...data, players:new Map(data.players.map(row=>[row.player_id,row]))};
        rootInput.value = data.root_id || '';
        render();
      } catch {
        if (currentVersion === version) {
          status.textContent = 'Impossible de charger la configuration des dossiers vidéo.';
        }
      }
    }
    async function save(button,body,message) {
      if (button.disabled) return;
      button.disabled = true;
      const scope = group;
      const generation = version;
      try {
        await invoke(db,{...body,group_id:scope},'Impossible d’enregistrer la configuration vidéo.');
        if (generation !== version) return;
        await load(scope);
        if (scope === group && version === generation+1) status.textContent = message;
      } catch (error) {
        if (generation === version) status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    }
    rootForm.onsubmit = event => {
      event.preventDefault();
      if (!state?.can_manage) return;
      try {
        void save(rootForm.querySelector('button[type="submit"]'),{action:'set_group_root',folder_id:folderId(rootInput.value)},'Dossier racine enregistré.');
      } catch (error) { status.textContent = error.message; }
    };
    association.onsubmit = event => {
      event.preventDefault();
      if (!selection || !state?.can_manage) return;
      try {
        const id = folderId(associationInput.value);
        if (!confirm(`Associer le dossier ${id} à ${selection.player_name} dans le groupe ${getGroupName()} ?`)) return;
        void save(association.querySelector('button[type="submit"]'),{action:'associate_folder',folder_id:id,player_id:selection.player_id},'Dossier individuel associé.');
      } catch (error) { status.textContent = error.message; }
    };
    document.getElementById('cancelDriveAssociation').onclick = () => {
      const trigger = selection && [...document.querySelectorAll('[data-associate]')]
        .find(button=>button.dataset.associate===selection.player_id);
      clearAssociation();
      trigger?.focus();
    };

    return {
      load,
      canAssociate(player) {
        const value = state?.players.get(player)?.state;
        return state?.can_manage && state.root_configured && ['pending','legacy_folder','root_unavailable'].includes(value);
      },
      playerStatus(player) {
        const labels = {
          associated:'Dossier associé',
          pending:'Dossier non encore créé',
          legacy_folder:'Intervention requise · dossier historique à vérifier',
          root_missing:'Intervention requise · dossier racine absent',
          root_unavailable:'Intervention requise · dossier racine inaccessible',
          folder_unavailable:'Intervention requise · dossier individuel inaccessible',
        };
        const label = labels[state?.players.get(player)?.state];
        return label ? `<div class="small">${label}</div>` : '';
      },
      canReset(player) {
        return Boolean(state?.can_manage && state.players.get(player)?.can_reset);
      },
      resetReservation(row,button) {
        if (!this.canReset(row.player_id)) return;
        if (!confirm(`Réinitialiser la réservation de ${row.player_name} dans le groupe ${getGroupName()} ? Confirme que son ancienne racine Drive est définitivement inaccessible.`)) return;
        void save(button,{action:'reset_reservation',player_id:row.player_id},'Réservation réinitialisée. Le joueur peut relancer son envoi.');
      },
      showAssociation(row) {
        if (!this.canAssociate(row.player_id)) return;
        selection = row;
        document.getElementById('driveAssociationLabel').textContent = `Dossier historique de ${row.player_name} · ${getGroupName()}`;
        association.classList.remove('hidden');
        associationInput.value = '';
        associationInput.focus();
      },
    };
  }

  window.KinballVideoDrive = {invoke,bindPlayerUpload,bindCoachSetup};
})();

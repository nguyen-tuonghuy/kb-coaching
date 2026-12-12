/* Coach and uploader actions for personal videos. The server verifies all rights again. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  function create({db,state,checkSession,current,loadVideos,renderVideos,closeVideo,closeNotePopup,
    showAnalysisDialog,closeAnalysisDialog}) {
    const {groupId,playerId,groupName,playerName,isCoach} = state;
    const removed = new Set();
    const status = $('#videoActionStatus');
    let busy = false, confirming = false;
    const valid = () => current() && !state.reference && groupName && playerName &&
      groupName === state.groupName && playerName === state.playerName;
    function report(text,kind='') {
      status.className = 'small '+kind;
      status.textContent = text;
      status.focus();
    }

    async function trash(video) {
      if (busy || !valid() || state.dialogResolve || removed.has(video.id)) return;
      if (state.analysisActionPromise || $('#syncBtn').disabled) {
        report('Une opération est en cours. Attends sa fin avant de supprimer la vidéo.');
        return;
      }
      const {id,file_name,title,drive_file_id} = video;
      const matches = () => valid() && state.videos.some(row => row.id === id && row.file_name === file_name &&
        row.title === title && row.drive_file_id === drive_file_id);
      if (!matches()) return;
      busy = confirming = true;
      status.textContent = '';
      const choice = await showAnalysisDialog({
        title:'Supprimer cette vidéo ?', primary:'Supprimer la vidéo', destructive:true,
        text:'Joueur · '+playerName+'\nGroupe · '+groupName+'\nTitre · '+(title || 'Sans titre')+
          '\nFichier · '+file_name+'\n\nLe fichier sera placé dans la corbeille Google Drive. '+
          'Ses annotations et son analyse seront définitivement supprimées de Kinball Coach.'
      });
      confirming = false;
      if (choice !== 'primary') { busy = false; return; }
      const controls = [$('#uploadBtn'),$('#syncBtn')];
      const areas = [$('#videoList'),$('#playerBox')];
      controls.forEach(button => {button.disabled = true;});
      areas.forEach(area => {area.inert = true;});
      try {
        report('Suppression en cours…');
        const token = await checkSession();
        if (!matches()) throw new Error();
        const {data,error} = await db.functions.invoke('player-drive',{
          headers:{Authorization:'Bearer '+token},
          body:{action:'trash_video',group_id:groupId,player_id:playerId,video_id:id}
        });
        await checkSession();
        if (!matches()) throw new Error();
        if (error?.context?.status === 403) {
          report('Tu n’as pas le droit de supprimer cette vidéo.','error');
          return;
        }
        if (error?.context?.status === 409) {
          const detail = await error.context.clone().json();
          if (detail?.code === 'drive_trashed' && matches()) {
            report('Fichier déjà dans la corbeille Drive. Recharge la fiche et réessaie la suppression si la vidéo apparaît encore.','error');
            return;
          }
        }
        if (error || data?.error || data?.ok !== true || data.video_id !== id) throw new Error();
        removed.add(id);
        if (state.currentVideoId === id) {
          closeNotePopup();
          closeVideo();
          $('#noteList').replaceChildren();
          $('#analysisReviewText').value = '';
        }
        delete state.reviewDrafts[id];
        state.videos = state.videos.filter(row => row.id !== id);
        // Remove the confirmed card immediately, without a second permissions
        // request while the authoritative list is refreshed.
        if (!state.videos.length) renderVideos();
        else for (const play of document.querySelectorAll('#videoList [data-play]')) {
          if (play.dataset.play === id) play.closest('.card')?.remove();
        }
        try {
          await loadVideos(valid);
          if (valid()) report('Vidéo placée dans la corbeille Drive.','ok');
        } catch {
          if (valid()) {
            $('#status').textContent = '';
            report('Vidéo supprimée. Recharge la page pour actualiser la liste.');
          }
        }
      } catch {
        report('Suppression non confirmée. Recharge la page et vérifie ton compte et la vidéo avant de réessayer.','error');
      } finally {
        controls.forEach(button => {button.disabled = false;});
        areas.forEach(area => {area.inert = false;});
        busy = false;
      }
    }

    async function attach() {
      const rows = state.videos;
      if (!valid() || !rows.length) return;
      let own;
      if (!isCoach) {
        try {
          const token = await checkSession();
          if (!valid() || state.videos !== rows) return;
          const {data,error} = await db.functions.invoke('player-drive',{
            headers:{Authorization:'Bearer '+token},
            body:{action:'list_trashable_videos',group_id:groupId,player_id:playerId}
          });
          await checkSession();
          if (!valid() || state.videos !== rows) return;
          if (error || !Array.isArray(data?.video_ids)) throw new Error();
          own = new Set(data.video_ids);
        } catch {
          if (valid() && state.videos === rows) status.textContent = 'Droits de suppression indisponibles. Recharge la page pour réessayer.';
          return;
        }
      }
      const videos = new Map(rows.map(video => [video.id,video]));
      for (const play of document.querySelectorAll('#videoList [data-play]')) {
        const video = videos.get(play.dataset.play);
        if (!isCoach && !own.has(play.dataset.play)) continue;
        if (!video?.file_name?.trim() || !video.drive_file_id || play.parentElement.querySelector('[data-trash-video]')) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dangerAction';
        button.textContent = 'Supprimer';
        button.dataset.trashVideo = video.id;
        button.setAttribute('aria-label','Supprimer la vidéo '+(video.title || video.file_name));
        button.onclick = () => trash(video);
        play.parentElement.append(button);
      }
    }
    function invalidate() {
      if (confirming) closeAnalysisDialog('cancel');
      document.querySelectorAll('[data-trash-video]').forEach(button => button.remove());
      status.textContent = '';
    }
    return {attach,invalidate,removed};
  }
  window.KinballVideoTrash = {create};
})();

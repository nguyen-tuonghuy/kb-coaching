/* Shared, read-only technical reference library. Drive permissions remain authoritative. */
(function () {
  'use strict';

  function create(container, db) {
    const list = container.querySelector('[data-reference-list]');
    const summary = container.querySelector('summary');
    let request = 0;
    let currentGroup = '';

    function render(rows) {
      const valid = rows.filter(row => typeof row.title === 'string' && row.title.trim() &&
        typeof row.drive_id === 'string' && /^[A-Za-z0-9_-]+$/.test(row.drive_id) &&
        ['video', 'folder'].includes(row.kind));
      if (!valid.length) return;
      const count = valid.filter(row => row.kind === 'video').length;
      summary.textContent = `Références techniques${count ? ` · ${count} vidéo${count > 1 ? 's' : ''}` : ''}`;
      for (const row of valid) {
        const item = document.createElement('li');
        const label = document.createElement('strong');
        label.textContent = row.title;
        const actions = document.createElement('div');
        actions.className = 'technicalReferenceActions';
        if (row.kind === 'video') {
          const button = document.createElement('a');
          button.className = 'button ghost';
          button.textContent = 'Lire / analyser';
          button.href = 'videos.html?' + new URLSearchParams({group:currentGroup,reference:row.drive_id});
          button.setAttribute('aria-label', `Lire / analyser : ${row.title}`);
          actions.append(button);
        }
        const link = document.createElement('a');
        link.className = 'button ghost';
        link.href = row.kind === 'folder'
          ? `https://drive.google.com/drive/folders/${encodeURIComponent(row.drive_id)}`
          : `https://drive.google.com/file/d/${encodeURIComponent(row.drive_id)}/view`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = row.kind === 'folder' ? 'Ouvrir le dossier' : 'Ouvrir dans Drive';
        link.setAttribute('aria-label', `${link.textContent} : ${row.title} (nouvel onglet)`);
        actions.append(link);
        item.append(label, actions);
        list.append(item);
      }
      container.hidden = false;
    }

    async function load(groupId) {
      const token = ++request;
      currentGroup = groupId;
      container.hidden = true;
      container.open = false;
      list.replaceChildren();
      if (!groupId) return;
      try {
        const {data, error} = await db.from('coaching_group_video_references')
          .select('title,drive_id,kind').eq('group_id', groupId)
          .order('sort_order').order('title');
        if (token !== request) return;
        if (error) throw error;
        render(data || []);
      } catch (error) {
        if (token === request) console.warn('[video references] chargement impossible', error);
      }
    }
    return {load};
  }

  window.KinballVideoReferences = {create};
})();

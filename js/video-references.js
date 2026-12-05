/* Shared, read-only technical reference library. Drive permissions remain authoritative. */
(function () {
  'use strict';

  function create(container, db) {
    const list = container.querySelector('[data-reference-list]');
    const summary = container.querySelector('summary');
    const preview = container.querySelector('[data-reference-preview]');
    const close = container.querySelector('[data-reference-close]');
    let request = 0;
    let selectedButton = null;

    function closePreview(returnFocus = false) {
      preview.querySelector('iframe')?.remove();
      preview.hidden = true;
      if (selectedButton) {
        selectedButton.setAttribute('aria-expanded', 'false');
        if (returnFocus) selectedButton.focus();
      }
      selectedButton = null;
    }

    function showPreview(row, button) {
      closePreview();
      const frame = document.createElement('iframe');
      frame.title = `Vidéo de référence : ${row.title}`;
      frame.src = `https://drive.google.com/file/d/${encodeURIComponent(row.drive_id)}/preview`;
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'no-referrer';
      preview.append(frame);
      preview.hidden = false;
      selectedButton = button;
      button.setAttribute('aria-expanded', 'true');
    }

    close.addEventListener('click', () => closePreview(true));
    container.addEventListener('toggle', () => { if (!container.open) closePreview(); });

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
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'ghost';
          button.textContent = 'Voir ici';
          button.setAttribute('aria-expanded', 'false');
          button.setAttribute('aria-label', `Voir ici : ${row.title}`);
          button.addEventListener('click', () => {
            if (selectedButton === button) closePreview();
            else showPreview(row, button);
          });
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
      closePreview();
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

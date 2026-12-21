const SUPABASE_URL='https://chrbzchthloxowlzdvpe.supabase.co';
const SUPABASE_KEY='sb_publishable_4pQGJ5DSzMRBuHLrAUb30g_MGZVYvEY';
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[c]);
  const editor = $('editor');
  const scales = [
    ['sleep', 'Sommeil', 'très bon', 'très mauvais'],
    ['stress', 'Stress', 'très faible', 'très élevé'],
    ['fatigue', 'Fatigue', 'très faible', 'très élevée'],
    ['soreness', 'Courbatures', 'très faibles', 'très fortes']
  ];
  const labels = { done:'Séance initiale', adapted:'Séance adaptée', substituted:'Séance remplacée', free:'Activité libre' };
  const canManagePlan = row => row?.is_trainer && (row.can_manage_plan === true || !('can_manage_plan' in row));
  const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Paris' }).format(new Date());
  const shift = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
  const monday = date => shift(date, -((new Date(date).getUTCDay()+6)%7));
  const dayLabel = date => new Date(date).toLocaleDateString('fr-FR', {
    timeZone:'UTC', weekday:'short', day:'numeric', month:'short', year:'numeric'
  });
  const periodLabel = new Intl.DateTimeFormat('fr-FR',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});
  const fmt = value => Number(value).toLocaleString('fr-FR', {maximumFractionDigits:2});
  const score = row => scales.reduce((total, [key]) => total + Number(row[key]), 0);
  const volume = rows => rows.reduce((total, row) => total + Number(row.minutes), 0);
  const charge = rows => rows.reduce((total, row) => total + row.minutes * row.rpe, 0);
  let db, userId, accesses = [], access, week, tasks = [], selected = today(), start = monday(selected);
  let dashboard = null, restDays = null, preferences = {};
  let request = 0, saving = false, interval, disconnected = false;

  function notice(message, error=false) {
    $('notice').classList.toggle('error', error);
    $('notice').textContent = message;
  }

  function disconnect() {
    disconnected = true;
    request++;
    week = null;
    dashboard = restDays = null;
    tasks = [];
    access = null;
    accesses = [];
    if (editor.open) editor.close();
    $('fields').replaceChildren();
    $('view').replaceChildren();
    $('access').replaceChildren();
    $('navigation').hidden = true;
    notice('La session a changé. Reviens à l’accueil pour te connecter.', true);
  }

  async function rpc(name, args) {
    const {data, error} = await db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  async function boot() {
    try {
      db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      const {data, error} = await db.auth.getSession();
      if (error) throw error;
      userId = data.session?.user?.id;
      if (!userId) return disconnect();
      db.auth.onAuthStateChange((_event, session) => {
        if (session?.user?.id !== userId) disconnect();
      });
      const result = await rpc('physical_access');
      if (disconnected) return;
      accesses = result.filter(row => row.group_id && (row.is_trainer ? !row.player_id : !!row.player_id));
      if (!accesses.length) {
        notice('Aucun accès joueur ou entraîneur à la préparation physique pour ce compte.');
        return;
      }
      $('access').innerHTML = '<option value="" disabled>Choisir un groupe</option>'+accesses.map((row,i) =>
        `<option value="${i}">${row.is_trainer?(canManagePlan(row)?'Préparateur':'Entraîneur · consultation'):esc(row.player_name || 'Joueur')} · ${esc(row.group_name)}</option>`
      ).join('');
      const params = new URLSearchParams(location.search);
      const trainer = params.get('view') === 'trainer';
      const group = params.get('group');
      const eligible = accesses.filter(row => row.is_trainer === trainer && (!group || row.group_id === group));
      $('navigation').hidden = false;
      if (eligible.length === 1) {
        $('access').value = String(accesses.indexOf(eligible[0]));
        await load(selected);
      } else {
        $('access').value = '';
        notice(group ? 'Ce groupe est inaccessible. Choisis un autre espace disponible.' :
          eligible.length ? 'Choisis ton groupe pour afficher la semaine.' :
          'Aucun accès '+(trainer ? 'entraîneur' : 'joueur')+' pour ce compte. Choisis un autre espace disponible.');
      }
    } catch {
      if (disconnected) return;
      notice('Connexion indisponible. Vérifie ton réseau puis réessaie.', true);
      $('retry').hidden = false;
      $('retry').onclick = () => location.reload();
    }
  }

  async function load(date, success='') {
    if (saving || disconnected || !date) return;
    const token = ++request;
    if (!$('access').value) return;
    $('weekPicker').hidden = false;
    const target = accesses[Number($('access').value)];
    if (access !== target) preferences = {};
    access = target;
    $('home').href = access.is_trainer ? 'index.html' : 'index.html#player-home';
    selected = date;
    start = monday(date);
    week = null;
    dashboard = restDays = null;
    tasks = [];
    $('view').replaceChildren();
    $('date').value = date;
    $('period').textContent = periodLabel.formatRange(new Date(start),new Date(shift(start,6)));
    $('retry').hidden = true;
    $('prev').disabled = shift(selected,-7) < $('date').min;
    $('next').disabled = shift(selected,7) > $('date').max;
    notice('Chargement de la semaine…');
    try {
      const result = await rpc('physical_week', {
        p_group_id:access.group_id, p_player_id:access.player_id, p_start:start
      });
      if (token !== request) return;
      week = result;
      tasks = window.PhysicalPrograms.list(start, week.plan?.start_day ?? null, week.plan?.cycle_day ?? null);
      const pilot = result.pilot === true;
      $('view').innerHTML = pilot ? '<section class="panel"><h2>Groupe pilote</h2>' +
        '<p class="physicalInfo">Les saisies des joueurs sont enregistrées et visibles par les membres du staff autorisés.</p>' +
        (access.is_trainer && window.PhysicalDemo ?
          '<label class="pilotToggle"><input type="checkbox" id="demoProfiles"> Afficher les profils fictifs « Démo »</label>' +
          '<p class="physicalInfo">Exemples locaux sur 18 semaines, sans écriture dans le journal du groupe.</p>' : '') +
        '</section>' : '';
      if (access.is_trainer) {
        const toggle = $('demoProfiles');
        if (toggle) {
          toggle.checked = preferences.demo !== false;
          toggle.onchange = () => {
            preferences.demo = toggle.checked;
            renderTrainer(result, toggle.checked);
          };
        }
        renderTrainer(result, toggle?.checked);
      } else {
        $('view').insertAdjacentHTML('beforeend', playerView());
        if (start <= today()) loadRestDays();
        if ($('hooperBaseline')) loadHooperBaseline();
      }
      notice(success);
      if (success) $('notice').focus();
    } catch {
      if (token !== request) return;
      week = null;
      $('view').replaceChildren();
      notice((success ? success+' ' : '')+'Lecture impossible. Vérifie la connexion et les droits du groupe.', true);
      $('retry').hidden = false;
      $('retry').onclick = () => load(selected);
    }
  }

  function renderTrainer(result, demo) {
    // Keep real data unchanged. The example identifiers never enter a write request.
    const samples = demo ? window.PhysicalDemo.week(start, today()) : null;
    week = {...result};
    if (samples) {
      for (const key of ['players','hoopers','activities']) week[key] = result[key].concat(samples[key]);
      if (!preferences.player) preferences.player = samples.players[0]?.player_id;
    }
    const readHistory = async (name, args) => {
      const rows = await rpc(name, args);
      return samples && name === 'physical_history'
        ? rows.concat(window.PhysicalDemo.history(args.p_start, args.p_weeks, today())) : rows;
    };
    $('monitor')?.remove();
    $('dailyContent')?.remove();
    $('view').insertAdjacentHTML('beforeend', '<div id="monitor"></div><div id="dailyContent">'+trainerView()+'</div>');
    if (window.PhysicalDashboard && window.PhysicalMetrics) {
      dashboard = window.PhysicalDashboard.mount({
        root:$('monitor'), daily:$('dailyContent'), start, groupId:access.group_id,
        players:week.players, preferences, rpc:readHistory, esc, fmt, today, dayLabel
      });
    } else {
      $('monitor').textContent = 'Historique indisponible. Recharge la page pour réessayer.';
    }
  }

  function hooperSummary(row) {
    if (!row) return '<p>Hooper non renseigné</p>';
    return `<p><strong>Hooper ${score(row)} / 28</strong><br><span class="physicalInfo">${scales.map(([key,title]) =>
      title+' '+fmt(row[key])+'/7').join(' · ')}</span></p>`;
  }

  async function loadHooperBaseline() {
    const target = $('hooperBaseline');
    const day = today();
    const token = request;
    if (!target || !week || access.is_trainer || monday(day) !== start) return;
    const row = week.hoopers.find(r => r.day === day && r.player_id === access.player_id);
    if (!row) return;
    target.textContent = 'Lecture de ta moyenne habituelle…';
    // Une réponse reçue après minuit ne doit pas comparer la veille au nouveau jour.
    const stillCurrent = () => {
      if (token !== request || !target.isConnected) return false;
      if (today() !== day) {
        target.innerHTML = 'Le jour a changé. <button data-today>Actualiser le questionnaire du jour</button>';
        return false;
      }
      return true;
    };
    try {
      const baseline = await rpc('physical_hooper_baseline', {
        p_group_id:access.group_id, p_player_id:access.player_id, p_day:day
      });
      if (!stillCurrent()) return;
      const count = baseline?.count;
      if (!Number.isInteger(count) || count < 0 || count > 14) throw Error('Moyenne indisponible');
      const rows = [['hooper','Total',score(row)], ...scales.map(([key,title]) => [key,title,Number(row[key])])];
      if (!count) {
        target.textContent = 'Moyenne habituelle indisponible · 0/14 questionnaires sur les 14 jours précédents.';
        return;
      }
      if (!rows.every(([key]) => typeof baseline[key] === 'number' && Number.isFinite(baseline[key]))) {
        throw Error('Moyenne indisponible');
      }
      const delta = n => { const rounded = Math.round(n*100)/100; return (rounded>0?'+':'')+fmt(rounded || 0); };
      target.innerHTML = `<h3>Comparaison aux 14 jours précédents</h3>
        <p class="physicalInfo">${count}/14 questionnaires renseignés · aujourd’hui exclu</p>
        <table class="hooperBaselineTable"><thead><tr><th scope="col">Critère</th><th scope="col">Moyenne</th><th scope="col">Écart du jour</th></tr></thead>
          <tbody>${rows.map(([key,title,current]) => `<tr><th scope="row">${title}</th>
            <td>${fmt(baseline[key])}</td><td>${delta(current-baseline[key])}</td></tr>`).join('')}</tbody></table>
        <p class="physicalInfo">Les écarts sont exprimés en points. Aucun seuil d’adaptation automatique n’est activé.</p>`;
    } catch {
      if (stillCurrent()) target.innerHTML = 'Comparaison indisponible. <button data-retry-baseline>Réessayer</button>';
    }
  }

  function activitySummary(row) {
    return `<strong>${esc(row.name)}</strong>
      <span class="physicalInfo">${esc(labels[row.status])} · ${fmt(row.minutes)} min · RPE ${fmt(row.rpe)}/10${row.distance == null ? '' : ' · '+fmt(row.distance)+' m'} · Charge ${fmt(row.minutes*row.rpe)}</span>`;
  }

  function totals(rows) {
    return rows.length ? `${volume(rows)} min · Charge ${fmt(charge(rows))}` : 'Aucune activité renseignée';
  }

  function programmeCard() {
    const items = tasks.map((task, i) => {
      const row = week.activities.find(r => r.task === task.id);
      return `<li><button data-task="${i}"><strong>${esc(task.title)}</strong>
        <span class="physicalInfo">${esc(task.sub)}</span>
        ${row && !access.is_trainer ? '<span class="physicalDone">✓ '+esc(labels[row.status])+'</span>' : ''}</button></li>`;
    });
    return `<section class="panel"><h2>Programme de la semaine</h2>${items.length ?
      '<ul class="physicalList">'+items.join('')+'</ul>' :
      '<p>Aucune séance programmée pour cette semaine.</p>'}</section>`;
  }

  function playerView() {
    const own = week.activities.filter(row => row.player_id === access.player_id);
    const now = today();
    const current = monday(now) === start;
    const hooper = week.hoopers.find(row => row.player_id === access.player_id && row.day === now);
    const journal = own.map(row =>
      `<li><button data-edit="${week.activities.indexOf(row)}"><span>${dayLabel(row.day)}</span>${activitySummary(row)}<span>Modifier →</span></button></li>`
    ).join('');
    return `<section class="panel">
      <h2>Hooper du matin · ${now.slice(8)}/${now.slice(5,7)}</h2>
      ${current ? hooperSummary(hooper) + '<button class="primary" data-hooper>'+ (hooper ? 'Modifier mes réponses' : 'Remplir le questionnaire')+'</button>' :
        '<button data-today>Revenir à aujourd’hui pour le remplir</button>'}
      <p>Chaque matin, y compris les jours de repos.</p>
      ${current && hooper ? '<div id="hooperBaseline" aria-live="polite"></div>' : ''}
      <p class="physicalInfo">Tes réponses et ton journal sont visibles par le staff autorisé de ce groupe.</p>
    </section>
    ${start <= now ? '<button class="physicalQuickAdd" data-add>＋ Activité libre</button>' : ''}
    ${start <= now ? '<details class="panel"><summary>Jours de repos</summary><div id="restDays" role="status"></div></details>' : ''}
    <div class="physicalGrid">${programmeCard()}
      <section class="panel"><h2>Mon journal</h2><p>${totals(own)}</p>
        ${start <= now ? '<button class="primary" data-add>＋ Ajouter une activité</button>' : ''}
        <ul class="physicalList">${journal}</ul>
        <p class="physicalInfo">La charge correspond aux minutes multipliées par le ressenti (RPE). Ne compte chaque effort qu’une seule fois.</p>
        ${week.hoopers.length ? '<details><summary>Mon Hooper de la semaine</summary>'+week.hoopers.filter(row => row.player_id===access.player_id).map(row =>
          '<strong>'+dayLabel(row.day)+'</strong>'+hooperSummary(row)).join('')+'</details>' : ''}
      </section>
    </div>`;
  }

  function trainerView() {
    const players = week.players.map((player,i) => {
      const h = week.hoopers.find(row => row.player_id === player.player_id && row.day === selected);
      const rows = week.activities.filter(row => row.player_id === player.player_id);
      const daily = rows.filter(row => row.day === selected);
      return `<article class="playerReport"><h3>${esc(player.player_name)}</h3>${selected > today() ? '<p>Hooper · à venir</p>' : hooperSummary(h)}
        <p data-daily-total="${i}">${totals(daily)}</p>
        <ul class="physicalList">${daily.map(row => '<li>'+activitySummary(row)+'</li>').join('')}</ul>
        <p class="physicalInfo">Semaine · ${totals(rows)}</p></article>`;
    }).join('');
    return `<div class="physicalGrid">
      <section class="panel"><h2>Suivi du ${dayLabel(selected)}</h2>
        <label>Jour du groupe<select id="day">${Array.from({length:7},(_,i) => {
          const d = shift(start,i);
          return `<option value="${d}" ${d===selected?'selected':''}>${dayLabel(d)}</option>`;
        }).join('')}</select></label>
        <p class="physicalInfo">Données déclarées · lecture seule</p>
        ${players || '<p>Aucun joueur dans le groupe.</p>'}</section>
      <div><section class="panel"><h2>Calendrier du groupe</h2>
        <p>Cardio et frappe · ${week.plan?.start_day ? dayLabel(week.plan.start_day) : 'Non planifiés'}</p>
        <p>Renforcement général · ${week.plan?.cycle_day ? dayLabel(week.plan.cycle_day) : 'Non planifié'}</p>
        ${canManagePlan(access) ? '<button data-plan>Régler les dates</button>' : '<p class="physicalInfo">Calendrier en lecture seule</p>'}</section>
        ${programmeCard()}</div></div>`;
  }

  async function loadRestDays() {
    const target = $('restDays');
    target.textContent = 'Lecture des jours de repos…';
    try {
      const days = await rpc('physical_rests', {
        p_group_id:access.group_id, p_player_id:access.player_id, p_start:start
      });
      if (!target.isConnected) return;
      restDays = new Set(days);
      const now = today();
      target.innerHTML = '<p>Déclare les journées sans activité pour compléter le suivi de la semaine.</p>' +
        Array.from({length:7}, (_,i) => {
          const day = shift(start,i);
          if (day > now) return '';
          const done = week.activities.some(row => row.day === day);
          return `<div class="physicalRow restDay"><span>${dayLabel(day)}</span>${done ? '<strong>Activité</strong>' :
            `<button data-rest="${day}" aria-pressed="${restDays.has(day)}" aria-label="Repos le ${dayLabel(day)}">${restDays.has(day) ? 'Repos · retirer' : 'Déclarer le repos'}</button>`}</div>`;
        }).join('');
    } catch {
      if (target.isConnected) target.innerHTML = 'Repos indisponibles. <button data-retry-rest>Réessayer</button>';
    }
  }

  function restForm(day) {
    const mark = !restDays.has(day);
    show(mark ? 'Déclarer un repos' : 'Retirer le repos',
      `<p>${dayLabel(day)} · ${esc(access.player_name)}</p>
      <p>${mark ? 'Cette journée comptera pour zéro dans la charge hebdomadaire.' : 'Cette journée sera à renseigner dans le journal.'}</p>
      <form id="entry"><button class="primary">Confirmer</button></form>`,
      () => save('physical_set_rest', {p_day:day,p_rest:mark}, mark ? 'Repos enregistré.' : 'Repos retiré.'));
  }

  function show(title, html, submit) {
    clearInterval(interval);
    $('heading').textContent = title;
    $('fields').innerHTML = html;
    $('error').textContent = '';
    if (submit) $('entry').onsubmit = event => {
      event.preventDefault();
      if (!saving && !disconnected) submit(Object.fromEntries(new FormData(event.currentTarget)));
    };
    editor.showModal();
    editor.scrollTop = 0;
  }

  async function save(name, args, success='Enregistrement effectué.') {
    if (saving || disconnected || !week) return;
    saving = true;
    $('error').textContent = '';
    const controls = [...editor.querySelectorAll('button, input, select')].filter(el => !el.disabled);
    controls.forEach(el => { el.disabled = true; });
    try {
      const payload = { p_group_id:access.group_id, ...args };
      if (!access.is_trainer) payload.p_player_id = access.player_id;
      await rpc(name, payload);
    } catch (error) {
      if (!disconnected) {
        $('error').textContent = error?.code === '23505' ?
          'Cette séance est déjà renseignée. Actualise la semaine et modifie la ligne du journal.' :
          'Enregistrement non confirmé. Vérifie la connexion et les données du journal avant de réessayer.';
        if (error?.code === '23514' && ['physical_set_rest','physical_save_activity'].includes(name)) {
          $('error').textContent = 'Vérifie les champs et actualise la semaine. Une activité et un repos ne peuvent pas coexister le même jour.';
        }
        controls.forEach(el => { el.disabled = false; });
        $('error').scrollIntoView({block:'nearest'});
      }
      return;
    } finally {
      $('close').disabled = false;
      saving = false;
    }
    if (disconnected) return;
    editor.close();
    await load(selected, success);
  }

  function hooperForm() {
    const day = today();
    if (monday(day) !== start) return load(day);
    const row = week.hoopers.find(r => r.day === day && r.player_id === access.player_id);
    const fields = scales.map(([key,title,low,high]) => `<fieldset class="physicalScale">
      <legend>${title}</legend>
      <div class="physicalRow physicalInfo"><span>1 · ${low}</span><span>7 · ${high}</span></div>
      <div class="scaleChoices">${[1,2,3,4,5,6,7].map(n =>
        `<label><input type="radio" name="${key}" value="${n}" required ${row?.[key]===n?'checked':''}><span>${n}</span></label>`
      ).join('')}</div>
    </fieldset>`).join('');
    show('Hooper du matin', `<p>${dayLabel(day)} · ${esc(access.player_name)}</p>
      <form id="entry">${fields}<button class="primary">Enregistrer mes réponses</button></form>`,
      values => save('physical_save_hooper', {p_day:day, p_sleep:+values.sleep, p_stress:+values.stress,
        p_fatigue:+values.fatigue, p_soreness:+values.soreness}));
  }

  function planForm() {
    if (!canManagePlan(access)) return;
    const field = (name, title) => `<label>${title}<input type="date" name="${name}"
      value="${esc(week.plan?.[name])}" min="2000-01-03" max="2099-12-31" step="7"></label>`;
    show('Calendrier du groupe', `<p>${esc(access.group_name)}</p>
      <p>Choisis les lundis de départ. Effacer une date désactive ce programme. Toute modification s’applique au groupe entier et conserve les activités saisies.</p>
      <form id="entry">${field('start_day','Cardio et frappe · 18 semaines')}${field('cycle_day','Renforcement général · 8 semaines')}
      <button class="primary">Enregistrer le calendrier</button></form>`,
      values => save('physical_set_plan', {p_start_day:values.start_day || null, p_cycle_day:values.cycle_day || null}));
  }

  function timer(phases) {
    let index = 0, remaining = phases[0][1]*1000, deadline = 0;
    const run = $('run'), skip = $('skip');
    function update() {
      if (deadline) {
        remaining = deadline - Date.now();
        while (remaining <= 0 && index < phases.length) {
          index++;
          if (index < phases.length) {
            deadline += phases[index][1]*1000;
            remaining = deadline - Date.now();
          }
        }
      }
      if (index >= phases.length) {
        clearInterval(interval);
        $('phase').textContent = 'Terminé';
        $('clock').textContent = '00:00';
        run.disabled = skip.disabled = true;
        return;
      }
      const seconds = Math.ceil(remaining/1000);
      $('clock').textContent = [Math.floor(seconds/60),seconds%60].map(n => String(n).padStart(2,'0')).join(':');
      $('phase').textContent = phases[index][0];
      run.textContent = deadline ? 'Pause' : 'Démarrer';
    }
    run.onclick = () => {
      if (deadline) {
        update();
        deadline = 0;
        clearInterval(interval);
      } else {
        deadline = Date.now()+remaining;
        interval = setInterval(update, 200);
      }
      update();
    };
    skip.onclick = () => {
      index++;
      if (index < phases.length) {
        remaining = phases[index][1]*1000;
        if (deadline) deadline = Date.now()+remaining;
      }
      update();
    };
    update();
  }

  function activityForm(task, row) {
    const now = today();
    const planned = !!(task || row?.task);
    const last = shift(start,6) < now ? shift(start,6) : now;
    const day = row?.day || (selected <= last ? selected : last);
    // Only the static programme module supplies markup. Escape all persisted content.
    const details = task ? '<p><strong>'+esc(task.sub)+'</strong></p>'+task.detail : '';
    const chrono = task?.phases.length ? `<div class="physicalTimer"><span id="phase"></span>
      <output id="clock"></output><div class="physicalRow"><button id="run">Démarrer</button>
      <button id="skip">Phase suivante</button></div></div>` : '';
    if (access.is_trainer || start > now) {
      if (task) show(task.title, details);
      return;
    }
    show(task?.title || 'Journal d’activité', details+chrono+`
      <form id="entry">
        <h3>${row ? 'Modifier l’activité' : 'Noter mon activité'}</h3>
        <label>Date<input type="date" name="day" required min="${start}" max="${last}" value="${esc(day)}"></label>
        ${planned ? `<p class="physicalInfo">Tu peux conserver la séance initiale, ou déclarer une séance adaptée ou remplacée. L’application ne propose pas encore d’adaptation automatique.</p>
        <label>Séance effectuée<select name="status">${['done','adapted','substituted'].map(k =>
          `<option value="${k}" ${row?.status===k?'selected':''}>${labels[k]}</option>`).join('')}</select></label>` : ''}
        <label>Activité réalisée<input required maxlength="120" name="activity" list="suggestions"
          placeholder="Kin-ball, natation…" value="${esc(row?.name ?? task?.title)}"></label>
        <datalist id="suggestions">${['Kin-ball','Natation','Course','Vélo','Renforcement','Badminton','Marche'].map(n =>
          '<option value="'+n+'"></option>').join('')}</datalist>
        <div class="physicalRow">
          <label>Durée (min)<input required type="number" min="1" max="1440" name="minutes" value="${esc(row?.minutes)}"></label>
          <label>Ressenti / 10<input required type="number" min="0" max="10" step="any" name="rpe" value="${esc(row?.rpe)}"></label>
        </div>
        <label>Distance en mètres (facultatif)<input type="number" min="0" max="2147483647" name="distance" value="${esc(row?.distance)}"></label>
        <button class="primary">Enregistrer la séance</button>
        ${row ? '<button type="button" class="dangerAction" id="remove">Supprimer cette activité</button>' : ''}
      </form>`, values => {
      if (restDays?.has(values.day)) {
        $('error').textContent = 'Retire d’abord le repos de ce jour dans « Jours de repos ».';
        return;
      }
      if (!values.activity.trim()) {
        $('error').textContent = 'Précise le nom de l’activité.';
        return;
      }
      save('physical_save_activity', {p_id:row?.id ?? null, p_day:values.day, p_name:values.activity.trim(),
        p_minutes:+values.minutes, p_rpe:+values.rpe, p_distance:values.distance === '' ? null : +values.distance,
        p_task:row?.task ?? task?.id ?? null, p_status:values.status || 'free'});
    });
    if (row) $('remove').onclick = () => {
      if (confirm('Supprimer du journal « '+row.name+' » du '+dayLabel(row.day)+' ?'))
        save('physical_delete_activity', {p_id:row.id}, 'Activité supprimée.');
    };
    if (chrono) timer(task.phases);
  }

  $('view').onclick = event => {
    const button = event.target.closest('button');
    if (!week || !button || saving || disconnected || editor.open) return;
    const data = button.dataset;
    if ('task' in data) {
      const task = tasks[+data.task];
      if (task) activityForm(task, week.activities.find(r => r.task === task.id && r.player_id === access.player_id));
    } else if (access.is_trainer) {
      if ('plan' in data && canManagePlan(access)) planForm();
    } else if ('rest' in data && restDays) {
      restForm(data.rest);
    } else if ('retryRest' in data) {
      loadRestDays();
    } else if ('retryBaseline' in data) {
      loadHooperBaseline();
    } else if ('edit' in data) {
      const row = week.activities[+data.edit];
      if (row?.player_id === access.player_id) activityForm(tasks.find(t => t.id === row.task), row);
    } else if ('add' in data) activityForm();
    else if ('hooper' in data) hooperForm();
    else if ('today' in data) load(today());
  };
  $('view').onchange = e => {
    if (e.target.id === 'day' && week && access.is_trainer) {
      selected = e.target.value;
      $('date').value = selected;
      $('dailyContent').innerHTML = trainerView();
      dashboard?.updateDay();
      $('day').focus();
    }
  };
  $('prev').onclick = () => load(shift(selected,-7));
  $('next').onclick = () => load(shift(selected,7));
  $('today').onclick = () => load(today());
  $('access').onchange = () => load(selected);
  $('date').onchange = e => {
    if (e.target.value && e.target.validity.valid) load(e.target.value);
    else e.target.value = selected;
  };
  $('close').onclick = () => editor.close();
  editor.oncancel = e => { if (saving) e.preventDefault(); };
  editor.onclose = () => {
    if (editor.open) return;
    clearInterval(interval);
    $('fields').replaceChildren();
  };
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  boot();
})();

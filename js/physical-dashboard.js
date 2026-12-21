(() => {
  'use strict';
  const fields = {
    charge:'Charge', hooper:'Hooper moyen', minutes:'Volume (min)', monotony:'Monotonie',
    fatigue:'Fatigue', form:'Forme', chronic:'Charge chronique', acwr:'ACWR'
  };
  const names = Object.keys(fields);
  const dailyHooper = {hooper:'Total Hooper',sleep:'Sommeil',stress:'Stress',fatigue:'Fatigue ressentie',soreness:'Courbatures'};
  const tabs = {daily:'Jour', group:'Groupe', history:'Évolution'};
  const ranges = [4,8,12,18];
  const short = d => d.slice(8)+'/'+d.slice(5,7);
  const method = `<details class="metricHelp"><summary>Comment lire les chiffres ?</summary>
    <p>La semaine va du lundi au dimanche. Les charges des séances (minutes × ressenti) s’additionnent par jour. Un repos déclaré vaut zéro. Les jours futurs restent à venir.</p>
    <p>Les totaux partiels couvrent les seuls jours renseignés. Le Hooper moyen utilise uniquement les questionnaires remplis, sur 28 points.</p>
    <p>Sur sept jours renseignés, la monotonie divise la moyenne des charges quotidiennes par leur écart-type d’échantillon. La fatigue multiplie la charge par la monotonie. La forme soustrait la fatigue de la charge.</p>
    <p>La charge chronique est la moyenne de la semaine et des trois précédentes, toutes complètes. L’ACWR divise la charge de la semaine par cette moyenne.</p>
    <p>Un tiret indique une valeur indisponible ou une division par zéro. Ces indices décrivent la charge déclarée et ne mesurent pas la performance.</p></details>`;

  function mount({root, daily, start, groupId, players, preferences, rpc, esc, fmt, today, dayLabel}) {
    let count = preferences.count || 4;
    let active = preferences.tab || 'daily';
    let index = Math.max(0, players.findIndex(p => p.player_id === preferences.player));
    let metric = preferences.metric || 'charge';
    let sort = preferences.sort || 'name', gapsOnly = preferences.gapsOnly || false;
    let data = null, pending = false, failed = false, received = 0;
    const value = n => Number.isFinite(n) ? fmt(n) : '—';
    const name = p => esc(p.player_name || 'Sans nom');
    root.innerHTML = `<div class="metricTabs" role="group" aria-label="Vue staff">
      ${Object.entries(tabs).map(([k,label]) => `<button data-tab="${k}">${label}</button>`).join('')}
      </div><div class="panel" id="metricContent" hidden></div>`;
    const content = root.querySelector('#metricContent');

    function updateDay() {
      if (!data) return;
      const day = daily.querySelector('#day').value;
      for (const cell of daily.querySelectorAll('[data-daily-total]')) {
        const d = data[+cell.dataset.dailyTotal].at(-1).days.find(item => item.day === day);
        cell.dataset.initial ??= cell.textContent;
        cell.textContent = d?.rest ? 'Repos déclaré' : d?.future ? 'À venir' : cell.dataset.initial;
      }
    }

    function gaps(row) {
      const missing = row.missing.length + row.missingHooper.length;
      const dates = days => days.map(d => dayLabel(d)).join(', ');
      return missing ? `<details class="missingDays"><summary>À renseigner · journal ${row.missing.length} · Hooper ${row.missingHooper.length}</summary>
        ${row.missing.length ? '<p><b>Journal</b> · '+dates(row.missing)+'</p>' : ''}
        ${row.missingHooper.length ? '<p><b>Hooper</b> · '+dates(row.missingHooper)+'</p>' : ''}</details>` : '';
    }

    function adherence(row) {
      const days = row.days.filter(d => !d.future);
      return days.length ? days.filter(d => d.hooper !== null).length+'/'+days.length : null;
    }

    function status(row) {
      if (row.complete) return 'Complet';
      if (row.days.every(d => d.future)) return 'À venir';
      if (row.charge == null) return 'Non renseigné';
      return 'Partiel';
    }

    function summary() {
      const current = data.map(series => series.at(-1));
      const needsData = row => row.missing.length || row.missingHooper.length;
      const incomplete = current.filter(needsData).length;
      const indices = current.map((_,i)=>i).filter(i=>!gapsOnly || needsData(current[i]));
      indices.sort((a,b) => {
        if (sort !== 'name') {
          const left = current[a][sort], right = current[b][sort];
          if (left !== right) return left == null ? 1 : right == null ? -1 : right-left;
        }
        return (players[a].player_name || '').localeCompare(players[b].player_name || '', 'fr');
      });
      return `<h2>Comparaison de la semaine</h2>
        <p class="physicalInfo">${incomplete} sur ${players.length} avec des saisies manquantes, aujourd’hui inclus. L’état du journal concerne l’activité et le repos.</p>
        <div class="physicalRow comparisonFilters">
          <label>Trier par<select id="metricSort">${[['name','Nom'],['charge','Charge décroissante'],['hooper','Hooper décroissant']].map(([k,label]) =>
            `<option value="${k}" ${k===sort?'selected':''}>${label}</option>`).join('')}</select></label>
          <label><input id="gapsOnly" type="checkbox" ${gapsOnly?'checked':''}> Saisies manquantes uniquement</label>
        </div>
        <div class="comparison">
        ${indices.length ? '' : '<p>Aucune saisie manquante sur cette période.</p>'}
        ${indices.map(i => {
          const row = current[i];
          return `<article>
          <div class="physicalRow"><button data-profile="${i}">${name(players[i])} →</button>
            <span class="physicalInfo">Journal · ${status(row)}</span></div>
          <p>Hooper · ${adherence(row) ? adherence(row)+' questionnaires renseignés' : 'À venir'}</p>
          <dl class="metricList">${names.map(k => `<div><dt>${fields[k]}</dt><dd>${value(row[k])}</dd></div>`).join('')}</dl>
          ${gaps(row)}</article>`;
        }).join('')}</div>${method}`;
    }

    function chart(series, key) {
      const points = series.map(s => s[key]);
      const valid = points.filter(Number.isFinite);
      if (!valid.length) return '<p class="physicalInfo">Aucune valeur disponible pour cette période.</p>';
      const low = Math.min(0,...valid);
      const high = key === 'hooper' ? 28 : Math.max(0,...valid) || (low < 0 ? 0 : 1);
      const x = i => 49+254*i/(points.length-1);
      const y = n => 112-96*(n-low)/(high-low);
      const middle = y(0) > 36 && y(0) < 92 ? 0 : (high+low)/2;
      const ticks = [high,middle,low];
      const label = fields[key]+' · semaines du '+dayLabel(series[0].start)+' au '+dayLabel(series.at(-1).start);
      const tickFmt = new Intl.NumberFormat('fr-FR',{notation:'compact',maximumFractionDigits:2});
      return `<svg role="img" aria-label="${label}" viewBox="0 0 326 142">
        ${ticks.map(n=>`<line x1="49" x2="303" y1="${y(n)}" y2="${y(n)}" stroke="var(--line)"/>
          <text x="44" y="${y(n)+4}" text-anchor="end">${tickFmt.format(n)}</text>`).join('')}
        ${[0,Math.round((points.length-1)/3),Math.round(2*(points.length-1)/3),points.length-1].map(i=>
          `<text x="${x(i)}" y="133" text-anchor="middle">${short(series[i].start)}</text>`).join('')}
        ${points.map((n,i) => {
          if (!Number.isFinite(n)) return '';
          const partial = key !== 'hooper' ? !series[i].complete : series[i].days.some(d => d.hooper == null);
          const line = Number.isFinite(points[i-1]) ?
            `<line x1="${x(i-1)}" y1="${y(points[i-1])}" x2="${x(i)}" y2="${y(n)}" stroke="currentColor" stroke-width="2"/>` : '';
          return line+`<circle cx="${x(i)}" cy="${y(n)}" r="3.5" stroke="currentColor" stroke-width="2" fill="${partial ? 'var(--panel)' : 'currentColor'}"><title>${dayLabel(series[i].start)} · ${value(n)}</title></circle>`;
        }).join('')}</svg>`;
    }

    function dailyChart(days,key) {
      const max = key==='hooper'?28:7;
      const min = key==='hooper'?4:1;
      const points = days.map(d => d[key]);
      const means = days.map(d => d.baseline?.[key]);
      if (![...points,...means].some(Number.isFinite)) return '<p class="physicalInfo">Aucune valeur disponible pour cette période.</p>';
      const x = i => 49+254*i/Math.max(1,days.length-1);
      const y = n => 112-96*(n-min)/(max-min);
      const label = dailyHooper[key]+' · valeurs quotidiennes et moyenne des 14 jours précédents';
      const lines = (values,dashed) => {
        const path = values.map((n,i) => Number.isFinite(n)
          ? (Number.isFinite(values[i-1])?'L':'M')+x(i)+' '+y(n) : '').join(' ');
        const dots = values.map((n,i) => Number.isFinite(n)
          ? `<circle cx="${x(i)}" cy="${y(n)}" r="${days.length>56?1.5:2.5}" stroke="currentColor" stroke-width="1" fill="${dashed?'var(--panel)':'currentColor'}"><title>${dayLabel(days[i].day)} · ${value(n)}${dashed?' · moyenne ('+days[i].baseline.count+'/14)':''}</title></circle>`
          : '').join('');
        return `<path d="${path}" fill="none" stroke="currentColor" stroke-width="${dashed?'1.5':'2'}"${dashed?' stroke-dasharray="3 2"':''}/>`+dots;
      };
      return `<svg role="img" aria-label="${label}" viewBox="0 0 326 142">
        ${[max,(max+min)/2,min].map(n=>`<line x1="49" x2="303" y1="${y(n)}" y2="${y(n)}" stroke="var(--line)"/>
          <text x="44" y="${y(n)+4}" text-anchor="end">${n}</text>`).join('')}
        ${[0,Math.round((days.length-1)/3),Math.round(2*(days.length-1)/3),days.length-1].map(i=>
          `<text x="${x(i)}" y="133" text-anchor="middle">${short(days[i].day)}</text>`).join('')}
        <g class="hooperMean">${lines(means,true)}</g><g class="hooperActual">${lines(points,false)}</g></svg>`;
    }

    function dailyHistory(series) {
      const days = series.flatMap(w=>w.days);
      const elapsed = days.filter(d=>!d.future);
      const count = elapsed.filter(d=>d.hooper !== null).length;
      return `<p>Hooper · ${elapsed.length ? count+'/'+elapsed.length+' questionnaires renseignés sur la période.' : 'Période à venir.'}</p>
        <p class="physicalInfo">Trait plein et points pleins · réponses du jour. Trait pointillé et points creux · moyenne des 14 jours précédents, hormis les jours sans réponse. Une interruption indique une valeur indisponible.</p>
        <div id="metricChart">${Object.entries(dailyHooper).map(([k,label]) =>
          `<figure><figcaption>${label}</figcaption>${dailyChart(days,k)}</figure>`).join('')}</div>
        <div class="metricScroll" tabindex="0" role="region" aria-label="Historique quotidien Hooper">
          <table><caption>Réponses de ${name(players[index])}</caption><thead><tr><th scope="col">Jour</th>
            ${Object.values(dailyHooper).map(label=>`<th scope="col">${label} · jour</th><th scope="col">${label} · moyenne (14 j.)</th>`).join('')}
            <th scope="col">Couverture</th></tr></thead>
          <tbody>${elapsed.slice().reverse().map(d=>`<tr><th scope="row">${short(d.day)}/${d.day.slice(2,4)}</th>
            ${Object.keys(dailyHooper).map(k=>`<td>${value(d[k])}</td><td>${value(d.baseline?.[k])}</td>`).join('')}
            <td>${d.baseline?.count ?? 0}/14</td></tr>`).join('')}</tbody></table>
        </div>`;
    }

    function history() {
      const series = data[index].slice(-count);
      return `<div class="historyFilters">
        <label>Joueur<select id="metricPlayer">${players.map((p,i) =>
          `<option value="${esc(p.player_id)}" ${i===index?'selected':''}>${name(p)}</option>`).join('')}</select></label>
        <label>Période<select id="metricWeeks">${ranges.map(n => `<option value="${n}" ${n===count?'selected':''}>${n} semaines</option>`).join('')}</select></label>
        <label>Indicateur<select id="metricKind">${[...names,'hooperDaily'].map(k => `<option value="${k}" ${k===metric?'selected':''}>${fields[k] || 'Hooper quotidien'}</option>`).join('')}</select></label>
        </div>
        ${metric==='hooperDaily' ? dailyHistory(series) : `<div id="metricChart">${[metric,metric==='hooper'?'charge':'hooper'].map(k =>
          `<figure><figcaption>${fields[k]}</figcaption>${chart(series,k)}</figure>`).join('')}</div>
        <p class="physicalInfo">Dates du lundi · cercle vide pour une saisie partielle · interruption en l’absence de valeur.</p>
        <div class="metricScroll" tabindex="0" role="region" aria-label="Historique chiffré">
        <table><caption>Semaines de ${name(players[index])}</caption><thead><tr><th scope="col">Lundi</th>
          ${names.map(k => `<th scope="col">${fields[k]}</th>`).join('')}<th scope="col">Journal</th><th scope="col">Hooper</th></tr></thead>
          <tbody>${series.slice().reverse().map(row => `<tr><th scope="row">${short(row.start)}/${row.start.slice(2,4)}</th>
            ${names.map(k=>`<td>${value(row[k])}</td>`).join('')}<td>${status(row)}</td>
            <td>${adherence(row) ?? 'À venir'}</td></tr>`).join('')}</tbody></table>
        </div>`}${method}`;
    }

    function draw() {
      for (const b of root.querySelectorAll('[data-tab]')) {
        const on = active === b.dataset.tab;
        b.classList.toggle('primary',on);
        b.setAttribute('aria-pressed',String(on));
      }
      daily.hidden = active !== 'daily';
      content.hidden = !daily.hidden;
      if (content.hidden) return;
      if (!players.length) content.innerHTML = '<p>Aucun joueur dans le groupe.</p>';
      else if (pending) content.innerHTML = '<p role="status">Lecture des indicateurs…</p>';
      else if (failed) content.innerHTML = '<p role="alert">Historique indisponible. Vérifie la connexion et les droits du groupe.</p><button data-history-retry>Réessayer</button>';
      else content.innerHTML = active==='group' ? summary() : history();
    }

    async function read() {
      if (pending || !players.length) return draw();
      pending = true;
      draw();
      try {
        const rows = await rpc('physical_history',{p_group_id:groupId,p_start:start,p_weeks:count+3});
        if (!root.isConnected) return;
        const now = today();
        data = players.map(p => window.PhysicalMetrics.series(p.player_id,rows,start,count,now));
        received = count;
        failed = false;
        updateDay();
      } catch {
        failed = true;
        data = null;
        received = 0;
        for (const cell of daily.querySelectorAll('[data-daily-total][data-initial]')) {
          cell.textContent = cell.dataset.initial;
        }
      } finally {
        pending = false;
        if (root.isConnected) draw();
      }
    }

    root.onclick = e => {
      const button = e.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-history-retry')) return read();
      if (button.hasAttribute('data-profile')) {
        index = +button.dataset.profile;
        preferences.player = players[index].player_id;
        active = preferences.tab = 'history';
        draw();
        content.querySelector('#metricPlayer').focus();
      } else if (button.dataset.tab) {
        active = preferences.tab = button.dataset.tab;
        draw();
      }
    };
    root.onchange = e => {
      const {id,value} = e.target;
      if (id === 'metricSort') sort = preferences.sort = value;
      else if (id === 'gapsOnly') gapsOnly = preferences.gapsOnly = e.target.checked;
      else if (id === 'metricPlayer') {
        index = e.target.selectedIndex;
        preferences.player = value;
      } else if (id === 'metricWeeks') {
        count = preferences.count = +value;
        if (count > received) return read();
      } else if (id === 'metricKind') metric = preferences.metric = value;
      else return;
      draw();
      content.querySelector('#'+id).focus();
    };
    read();
    return {updateDay};
  }

  window.PhysicalDashboard = Object.freeze({mount});
})();

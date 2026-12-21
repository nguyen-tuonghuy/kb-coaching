(() => {
  'use strict';

  // Les dates civiles proviennent du calendrier de Paris. UTC évite les décalages aux changements d'heure.
  const iso = time => new Date(time).toISOString().slice(0, 10);
  const isDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && iso(Date.parse(value)) === value;
  const hooperKeys = ['hooper','sleep','stress','fatigue','soreness'];
  const numberOrNull = n => n == null ? null : Number(n);
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

  function dayFor(day, row, today) {
    const future = day > today;
    if (future) row = null;
    const rest = row?.rest === true;
    const active = row?.minutes > 0 && row.charge != null;
    return {
      day, rest, future,
      minutes: rest ? 0 : active ? Number(row.minutes) : null,
      charge: rest ? 0 : active ? Number(row.charge) : null,
      ...Object.fromEntries(hooperKeys.map(key => [key, numberOrNull(row?.[key])]))
    };
  }

  function summarize(days, previous) {
    const logged = days.filter(d => d.charge !== null);
    const answered = days.filter(d => d.hooper !== null);
    const complete = logged.length === 7;
    const charge = logged.length ? sum(logged, 'charge') : null;
    let monotony = null;
    // Si les sept valeurs décimales sont identiques, les arrondis de la moyenne
    // peuvent donner un faux écart-type non nul.
    if (complete && days.some(d => d.charge !== days[0].charge)) {
      const mean = charge / 7;
      const deviation = Math.sqrt(days.reduce((n, d) => n + (d.charge - mean) ** 2, 0) / 6);
      if (deviation > 0) monotony = mean / deviation;
    }
    const fatigue = monotony === null ? null : charge * monotony;
    const chronic = complete && previous.length === 3 && previous.every(w => w.complete)
      ? (charge + sum(previous, 'charge')) / 4 : null;
    return {
      start: days[0].day, days, complete,
      minutes: logged.length ? sum(logged, 'minutes') : null,
      charge, monotony, fatigue, form: fatigue === null ? null : charge - fatigue,
      chronic, acwr: chronic > 0 ? charge / chronic : null,
      hooper: answered.length ? sum(answered, 'hooper') / answered.length : null,
      missing: days.filter(d => !d.future && d.charge === null).map(d => d.day),
      missingHooper: days.filter(d => !d.future && d.hooper === null).map(d => d.day)
    };
  }

  // physical_history fournit au plus une ligne par joueur et par date.
  function series(playerId, rows, monday, weeks, today) {
    if (!playerId || !Array.isArray(rows) || !isDay(monday) || new Date(monday).getUTCDay() !== 1 ||
        !isDay(today) || !Number.isInteger(weeks) || weeks < 1 || weeks > 18) return [];
    const byDate = new Map();
    for (const row of rows) {
      if (row.player_id === playerId) byDate.set(row.day, row);
    }
    const history = [];
    const lastStart = Date.parse(monday);
    for (let offset = -weeks - 2; offset <= 0; offset++) {
      const days = Array.from({length: 7}, (_, i) => {
        const day = iso(lastStart + (offset * 7 + i) * 86400000);
        return dayFor(day, byDate.get(day), today);
      });
      history.push(summarize(days, history.slice(-3)));
    }
    // Trois semaines supplémentaires sont chargées, donc chaque jour affiché
    // dispose d'une fenêtre civile complète des 14 jours antérieurs.
    const allDays = history.flatMap(w => w.days);
    for (let i=21; i<allDays.length; i++) {
      const current = allDays[i];
      if (current.future) continue;
      const previous = allDays.slice(i-14, i);
      const count = previous.filter(d => d.hooper !== null).length;
      current.baseline = {count};
      for (const key of hooperKeys) {
        const answered = previous.filter(d => d[key] !== null);
        current.baseline[key] = answered.length ? sum(answered,key) / answered.length : null;
      }
    }
    return history.slice(3);
  }

  window.PhysicalMetrics = Object.freeze({series});
})();

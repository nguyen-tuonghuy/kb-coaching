(() => {
  'use strict';

  // Exemples locaux réservés à l’affichage du pilote. Aucune identité Supabase.
  const dayMs = 86400000;
  const profiles = ['Alex', 'Sam', 'Lou'];
  const schedule = ['Renforcement frappe', 'Kin-ball', null, 'Zone 2', 'RSA', null, 'Natation'];

  // Les deux vues partagent la même chronologie. La graine dépend du jour civil,
  // jamais du jour de consultation ni du nombre de semaines affichées.
  function samples(start, weeks, today, collect) {
    const monday = Date.parse(start);
    const now = Date.parse(today);
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 21 ||
        new Date(monday).getUTCDay() !== 1 || !Number.isFinite(now)) return;
    const thisMonday = now - (new Date(now).getUTCDay() + 6) % 7 * dayMs;
    const first = Math.max(thisMonday - 17 * 7 * dayMs, monday - (weeks - 1) * 7 * dayMs);
    const last = Math.min(now, monday + 6 * dayMs);
    for (let t = first; t <= last; t += dayMs) {
      const day = new Date(t).toISOString().slice(0, 10);
      const weekday = (new Date(t).getUTCDay() + 6) % 7;
      profiles.forEach((_, i) => {
        const player_id = 'demo-' + i;
        const seed = Math.abs(t / dayMs + i * 19);
        const phase = Math.floor(seed / 7) % 5;
        const slot = (weekday + i) % 7;
        // Lou conserve des cases vides, y compris des matins sans questionnaire.
        const missing = i === 2 && (weekday === 0 || weekday === 4);
        const hooper = i === 2 && (weekday === 0 || weekday === 2) ? null : {
          day, player_id, sleep: 2 + seed % 3, stress: 1 + phase,
          fatigue: 2 + phase, soreness: 1 + seed % 4
        };
        const rest = !missing && schedule[slot] === null;
        const activity = missing || rest ? null : {
          id: player_id + '-' + day, day, player_id, name: schedule[slot],
          minutes: (slot === 1 ? 75 : 30) + phase * 5 + i * 5,
          rpe: 3 + seed % 6, task: null, status: 'free', distance: null
        };
        if (hooper || rest || activity) collect(player_id, day, activity, hooper, rest);
      });
    }
  }

  function week(start, today) {
    const players = profiles.map((name, i) => ({player_id:'demo-' + i, player_name:'Démo · ' + name}));
    const activities = [], hoopers = [];
    samples(start, 1, today, (_, day, activity, hooper) => {
      if (activity) activities.push(activity);
      if (hooper) hoopers.push(hooper);
    });
    return {players, activities, hoopers};
  }

  function history(start, weeks, today) {
    const rows = [];
    samples(start, weeks, today, (player_id, day, activity, h, rest) => {
      rows.push({
        player_id, day, rest,
        minutes: activity ? activity.minutes : rest ? 0 : null,
        charge: activity ? activity.minutes * activity.rpe : rest ? 0 : null,
        hooper: h ? h.sleep + h.stress + h.fatigue + h.soreness : null,
        sleep: h?.sleep ?? null, stress: h?.stress ?? null,
        fatigue: h?.fatigue ?? null, soreness: h?.soreness ?? null
      });
    });
    return rows;
  }

  window.PhysicalDemo = Object.freeze({week, history});
})();

(() => {
  'use strict';

  // Index 0 = semaine 17 du modèle Erfurt. Les deux dates de départ sont indépendantes.
  const zoneMinutes = [30,35,40,25,45,50,45,30,40,40,45,30,40,40,40,30,30,30];
  const rsa = [[2,6],[2,7],[3,6],[2,5],[3,6],[3,7],[3,8],[2,6],[3,6],
               [3,7],[3,8],[2,5],[4,6],[4,7],[4,8],[3,6],[2,5],[2,5]];
  const strikes = [
    '4 × 4','3 × 6','4 × 5','2 × 6 + 2 × 5','4 × 6','3 × 6 + 2 × 4',
    '5 × 6','4 × 5','4 × 6','5 × 6','5 × 6','3 × 6',
    '4 × 6','5 × 6','6 × 6','3 × 6','2 × 5','2 × 4'
  ];
  const core = '<details><summary>Gainage en fin de séance</summary><p>McGill curl-up, planche latérale puis bird-dog. Pour chaque exercice, faire 6, puis 4, puis 2 répétitions de 10 s. Chaque série se fait à droite puis à gauche. Récupération de 5 s entre répétitions et de 20 s entre séries.</p></details>';
  const warmup = '<details><summary>Échauffement cardio</summary><p>2 min de footing, 2 min de gammes puis 1 min de pas croisés et course arrière. Mobiliser hanches et épaules, travailler l’équilibre et les passages au sol. Avant RSA ou dégressif, ajouter 3 × 10 s de petits bonds et 3 accélérations de 15 m à 60, 80 puis 95 %.</p></details>';

  // Une matrice par semaine. Lignes squat/press/pull, colonnes séances A/B/C.
  const strength = [
    [
      ["3 × (3, 6, 3)","MYOREP 12 RM","3 × (4, 6, 4)"],
      ["3 × (4, 6, 4)","3 × (3, 6, 3)","MYOREP 12 RM"],
      ["MYOREP 12 RM","3 × (4, 6, 4)","3 × (3, 6, 3)"]
    ],
    [
      ["3 × (3, 4, 6)","MYOREP 10 RM","3 × (6, 5, 4)"],
      ["3 × (6, 5, 4)","3 × (3, 4, 6)","MYOREP 10 RM"],
      ["MYOREP 10 RM","3 × (6, 5, 4)","3 × (3, 4, 6)"]
    ],
    [
      ["4 × (3, 6, 3)","MYOREP 10 RM","4 × (6, 4, 3)"],
      ["4 × (6, 4, 3)","4 × (3, 6, 3)","MYOREP 10 RM"],
      ["MYOREP 10 RM","4 × (6, 4, 3)","4 × (3, 6, 3)"]
    ],
    [
      ["2 × (3, 4, 5)","MYOREP 9 RM","2 × (6, 4, 3)"],
      ["2 × (6, 4, 3)","2 × (3, 4, 5)","MYOREP 9 RM"],
      ["MYOREP 9 RM","2 × (6, 4, 3)","2 × (3, 4, 5)"]
    ],
    [
      ["4 × (3, 4, 6)","MYOREP 8 RM","4 × (6, 4, 4)"],
      ["4 × (6, 4, 4)","4 × (3, 4, 6)","MYOREP 8 RM"],
      ["MYOREP 8 RM","4 × (6, 4, 4)","4 × (3, 4, 6)"]
    ],
    [
      ["4 × (4, 4, 6)","MYOREP 7 RM","4 × (6, 4, 6)"],
      ["4 × (6, 4, 6)","4 × (4, 4, 6)","MYOREP 7 RM"],
      ["MYOREP 7 RM","4 × (6, 4, 6)","4 × (4, 4, 6)"]
    ],
    [
      ["2 × (4, 4, 6)","MYOREP 10 RM","2 × (6, 5, 4)"],
      ["2 × (6, 5, 4)","2 × (4, 4, 6)","MYOREP 10 RM"],
      ["MYOREP 10 RM","2 × (6, 5, 4)","3 × (4, 4, 6)"]
    ],
    [
      ["TEST RM","LIBRE","LIBRE"],
      ["2 × (4, 4, 4)","TEST RM","LIBRE"],
      ["LIBRE","2 × (4, 4, 4)","TEST RM"]
    ]
  ];

  function mondayTime(day) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
    const date = new Date(day + 'T00:00:00Z');
    if (date.getUTCDay() !== 1 || date.toISOString().slice(0, 10) !== day) return NaN;
    return date.getTime();
  }

  function conditioning(index, add) {
    const week = 17 + index;
    const minutes = zoneMinutes[index];
    add('zone', 'Zone 2', minutes + ' min + gainage',
      warmup + '<p>Course continue pendant ' + minutes + ' minutes. L’allure permet de parler mais pas de chanter.</p>' + core,
      [['Zone 2', minutes * 60]]);

    const [blocks, reps] = rsa[index];
    const intervals = [];
    for (let b = 1; b <= blocks; b++) {
      for (let r = 1; r <= reps; r++) {
        intervals.push([`Bloc ${b} · Sprint ${r}/${reps}`, 10]);
        if (r < reps) intervals.push(['Récupération', 30]);
      }
      if (b < blocks) intervals.push(['Entre les blocs', 120]);
    }
    const diagrams = [
      'Étoile, 4 plots à 5 m du centre. Glissade en salle ou fente dehors, retour en pas chassés.',
      'Navette de 10 m, départ à plat ventre, toucher la ligne et revenir.',
      'Triangle de 6 m, sprint, pas chassés puis course arrière. Inverser le sens à chaque répétition.',
      '<b>Parcours à confirmer avec le préparateur.</b>'
    ];
    add('rsa', 'RSA', `${blocks} blocs de ${reps} sprints + gainage`,
      warmup + '<p>10 s de sprint, 30 s de repos entre les répétitions. 2 min entre les blocs.</p><ol>' +
      diagrams.slice(0, blocks).map(text => '<li>' + text + '</li>').join('') + '</ol>' + core, intervals);

    if (week >= 28 && week <= 32) {
      const phases = [];
      for (const t of [4, 3, 2]) {
        for (let k = 1; k <= 2 * t; k++) {
          phases.push([`${t} min · Effort ${k}/${2 * t}`, 15], ['Récupération', 15]);
        }
        phases.push(['Entre les blocs', 120]);
      }
      phases.push(['Dernière minute', 60]);
      add('frac', 'Fractionné dégressif', '16 min + gainage',
        warmup + '<p>Navette sur 20 m. Blocs de 4, 3 et 2 min en alternant 15 s d’effort et 15 s de récupération. Après chacun, 2 min de repos. Finir par 1 min à fond. Relever la distance en mètres.</p><details><summary>Circuit de substitution</summary><p>4 tours de 8 exercices en 20 s / 10 s, avec 90 s entre les tours. Montées de genoux, pompes, chaise avec directs, mountain climber, fentes alternées, burpees, gainage table basse, squat sauté 180°.</p></details>' + core, phases);
    }

    const count = week === 31 ? 3 : 2;
    for (let n = 1; n <= count; n++) {
      add('frappe', 'Frappe · séance ' + n, strikes[index] + ' + gainage',
        '<p>Pour chaque bloc, faire ' + strikes[index] + ' répétitions par exercice. Enchaîner les mouvements, puis récupérer 90 s entre les tours.</p><ol><li>Swing kettlebell, chaîne antérieure bras droit puis gauche, dos à l’attache.</li><li>Goblet squat avec 3 s en bas, chaîne postérieure bras droit puis gauche, face à l’attache.</li><li>Fentes latérales à droite puis à gauche.</li></ol><p>Élastique léger à hauteur d’épaule. Geste rapide et retour contrôlé.</p>' + core, [], n);
    }
  }

  function lifting(index, add) {
    const movements = ['Squat', 'Press', 'Pull'];
    const targets = ['Force', 'Puissance', 'Hypertrophie'];
    for (const [j, letter] of ['A', 'B', 'C'].entries()) {
      // La rotation place le Myo-rep en fin de séance.
      const sets = targets.map((target, offset) => {
        const k = (j + offset) % 3;
        const label = movements[k] + (index === 7 ? '' : ' · ' + target);
        return '<p><b>' + label + '</b><br>' + strength[index][k][j] + '</p>';
      });
      add('renfo', 'Renfo général · ' + letter, `Cycle · semaine ${index + 1} sur 8`,
        '<p>Reprendre les mouvements choisis pour le cycle.</p>' + sets.join('') +
        '<p>Les parenthèses indiquent les trois séries de chaque échelle. Repos de 1 min entre séries et de 2 min entre échelles.' +
        (index === 7 ? '' : ' Le Myo-rep se fait en fin de séance, en une série prolongée par de courtes pauses de trois respirations.') +
        '</p>', [], letter);
    }
  }

  function list(monday, startDay, cycleDay) {
    const tasks = [];
    const current = mondayTime(monday);
    const offset = start => (current - mondayTime(start)) / 604800000;
    const append = week => (kind, title, sub, detail, phases = [], suffix = '') => {
      tasks.push({id: `${monday}:${week}:${kind}${suffix}`, kind, title, sub, detail, phases});
    };
    const i = offset(startDay);
    const j = offset(cycleDay);
    if (i >= 0 && i < zoneMinutes.length) conditioning(i, append(17 + i));
    if (j >= 0 && j < strength.length) lifting(j, append(1 + j));
    return tasks;
  }

  // Aucun seuil métier par défaut. Réduction en pourcentage ou null sans règle exploitable.
  function reduction(score, rules) {
    const valid = value => Number.isInteger(value) && value >= 4 && value <= 28;
    if (rules?.enabled !== true || !valid(score) || !valid(rules.at20) ||
        !valid(rules.at30) || rules.at20 >= rules.at30) return null;
    return score >= rules.at30 ? 30 : score >= rules.at20 ? 20 : 0;
  }

  window.PhysicalPrograms = Object.freeze({list, reduction});
})();

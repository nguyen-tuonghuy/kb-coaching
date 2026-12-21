# Calcul du suivi hebdomadaire

Le tableau du préparateur utilise des semaines civiles du lundi au dimanche, avec la date du jour à Paris. Pour afficher 4, 8, 12 ou 18 semaines, il charge également les trois semaines antérieures. Le calcul se fait en mémoire, sans stocker d’indicateurs dérivés.

## Journal, repos et saisies manquantes

La durée journalière additionne les minutes des séances du jour. La charge additionne les produits durée × RPE de chaque activité, y compris les activités libres. Une activité à RPE nul compte dans le volume. Un repos déclaré vaut zéro minute et zéro charge. Une date sans déclaration garde une valeur inconnue, même si le joueur a rempli son questionnaire.

Pour la semaine en cours, les totaux portent sur les jours renseignés. Les jours à venir ne sont jamais signalés comme manquants. Sans aucune saisie d’activité ni de repos, les totaux sont indisponibles. Une semaine est complète lorsque les sept jours ont une activité ou un repos déclaré.

Le Hooper hebdomadaire est la moyenne des scores journaliers disponibles, chacun compris entre 4 et 28. Les questionnaires manquants restent distincts des jours sans activité renseignée. Le questionnaire ne modifie aucun calcul de charge ni aucune prescription.

## Formules

Les formules reprennent les colonnes X à AG du suivi Erfurt 2026. Pour la monotonie, les sept cases de séance du tableur deviennent sept **jours**. Plusieurs séances effectuées le même jour sont donc regroupées avant le calcul de la dispersion, ce qui peut changer le résultat par rapport au fichier initial.

| Indicateur | Calcul | Condition |
|---|---|---|
| Monotonie | Moyenne des sept charges journalières divisée par leur écart-type échantillon (diviseur 6 pour la variance) | Semaine complète et écart-type positif |
| Fatigue | Charge hebdomadaire × monotonie | Monotonie disponible |
| Forme | Charge hebdomadaire − fatigue | Fatigue disponible |
| Charge chronique | Moyenne des charges de la semaine sélectionnée et des trois précédentes | Quatre semaines consécutives complètes |
| ACWR | Charge de la semaine sélectionnée divisée par sa charge chronique | Charge chronique positive |

Les calculs conservent leur précision jusqu’à l’affichage. Une valeur indisponible est représentée par `null`. Les indices de forme et de fatigue dérivent du journal, sans mesure directe de la performance. Aucun seuil d’alerte n’est appliqué.

Le script classique expose `PhysicalMetrics.series(playerId, rows, monday, weeks, today)`. Les lignes issues de `physical_history` sont déjà agrégées par joueur et par date. Le résultat est chronologique et se termine par la semaine qui commence à `monday`. Les dates sont au format AAAA-MM-JJ.

Validation locale avec `node --test tests/physical-metrics.test.cjs`.

## Hooper quotidien et référence individuelle

Le joueur est invité à répondre chaque matin, y compris les jours de repos. Après enregistrement, la comparaison affiche le score total et chacun des quatre critères, leurs moyennes sur les 14 jours civils précédents (jour courant exclu), l'écart du jour en points et la couverture de questionnaires. Les jours non renseignés ne sont jamais traités comme des zéros. Si aucune réponse antérieure n'existe, la moyenne n'est pas affichée.

Dans l'espace staff, choisir Évolution puis Hooper quotidien. Les cinq graphiques affichent les réponses quotidiennes et leurs moyennes mobiles sur 14 jours, calculées sur les lignes déjà chargées par l'historique, sans requête par joueur. Le tableau expose aussi les moyennes du score total et des quatre composantes sur les 14 jours précédents, ainsi que leur couverture. Les jours futurs restent vides. Les courbes quotidiennes s'interrompent en l'absence de réponse. Les moyennes mobiles peuvent rester calculables sur des réponses antérieures même si le questionnaire du jour manque.

Le suivi hebdomadaire indique séparément la complétude du journal et le nombre de questionnaires remplis par rapport aux jours civils écoulés, jour courant inclus. Aucune classification de fatigue ou recommandation automatique n'est déduite de ces écarts avant validation des seuils et règles d'adaptation par Thomas.

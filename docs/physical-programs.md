# Programmation physique Erfurt

Le groupe choisit deux dates de début indépendantes, toujours un lundi. Le premier lundi correspond à la semaine 17 du modèle cardio et frappe (20 avril 2026 dans le calendrier historique). La programmation dure 18 semaines. Le second lundi démarre le cycle de renforcement général de huit semaines. Une date absente désactive uniquement le programme concerné. Le calendrier ne boucle jamais.

Les séances proviennent des documents de Thomas, tables cardio pages PDF 4 à 6, frappe pages 8 et 9, renforcement général page 9. Le gainage est présenté en fin de séance. Le quatrième parcours RSA reste à confirmer. Le chrono modélise le travail cardio, hors échauffement et gainage. Le dernier sprint d’un bloc est suivi directement du repos interbloc de deux minutes ou de la fin de séance.

Le script classique expose `PhysicalPrograms.list(monday, startDay, cycleDay)`. Les trois dates sont civiles au format AAAA-MM-JJ. Chaque séance reçoit un identifiant formé du lundi, de la semaine du modèle et du type de séance avec sa variante. Déplacer un cycle peut donc changer les correspondances dans le journal. Le champ `detail` est produit exclusivement à partir des modèles statiques. Ne jamais y injecter de texte saisi par les utilisateurs.

`PhysicalPrograms.reduction(score, rules)` calcule le pourcentage théorique sur un score entier de 4 à 28. Sans activation explicite et deux seuils inclusifs ordonnés `at20` et `at30`, le moteur retourne `null`. Aucun seuil réel n’est configuré. Les valeurs des tests sont fictives. Avant toute activation, faire confirmer le mode de calcul et les modalités par type de séance. Cette fonction ne réécrit ni les séries ni le journal.

En V1.2, l'approche retenue est une comparaison individuelle aux 14 jours précédents (voir le calcul du suivi hebdomadaire). L'ancien auxiliaire fondé sur un score absolu ne correspond donc pas à la règle métier cible. Il n'est utilisé par aucun écran. Une réduction de volume de 20 % a été demandée pour la fatigue globale modérée, et une réduction d'intensité pour la fatigue centrale. Les seuils de détection, la distinction des deux types de fatigue, la réduction d'intensité par type de séance, le cas de 30 % et la combinaison des règles restent à confirmer.

Le journal enregistre toujours le statut, la durée et le RPE réellement renseignés. La saisie d’une séance programmée ne propose plus de choix de statut : une nouvelle saisie est enregistrée comme séance initiale et une modification conserve le statut historique existant. Les prescriptions et chronomètres restent identiques tant qu'aucune règle d'adaptation n'est validée, aucun calcul automatique n'est activé et aucun bouton de choix d’adaptation n'est affiché.

Contrôle local sans réseau avec `node --test tests/physical-programs.test.cjs`.

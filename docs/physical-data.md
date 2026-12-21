# Accès au suivi physique

La migration `20261220221500_physical_preparation.sql` ajoute six tables sans accès direct pour les rôles web. Les six RPC sont réservées au rôle `authenticated`. Elle ne crée aucune habilitation, ne programme aucune semaine et ne copie aucune donnée du tableur. Les deux fonctions internes de contrôle et de sélection de l’effectif sont interdites aux rôles web.

## Activer le pilote

Le module est fermé tant que le groupe ne figure pas dans `physical_groups` avec `enabled=true`. Le mode pilote, activé par défaut pour chaque configuration, exige également un accord explicite par compte dans `physical_pilot_accounts`, y compris pour les préparateurs. L’inscription au groupe ne suffit pas. Les joueurs doivent avoir un compte associé et conserver les deux indicateurs actifs dans `players` et `coaching_group_players`. Les préparateurs conservent leur double condition d’appartenance au staff et d’habilitation spécifique pour modifier le calendrier. À partir de la V1.2, la lecture est aussi ouverte aux entraîneurs des groupes activés hors pilote. Pendant le pilote, les accès du staff restent limités aux préparateurs désignés et individuellement autorisés, même lorsque le compte joueur appartient aussi au staff.

Appliquer les migrations dans l’ordre avant l’activation, y compris `20261221080000_physical_hooper_baseline.sql` pour la V1.2. Vérifier les UUID en administration. Pour initialiser un nouveau groupe, exécuter dans une transaction SQL d’administration les trois instructions paramétrées suivantes. Remplacer les paramètres liés par les UUID vérifiés du groupe ($1), du compte joueur ($2) et du compte préparateur ($3).

```sql
insert into public.physical_groups(group_id, enabled, pilot) values ($1, true, true);
insert into public.physical_pilot_accounts(group_id, user_id) values ($1, $2), ($1, $3);
insert into public.physical_trainers(group_id, user_id) values ($1, $3);
```

Le retrait d’une autorisation individuelle masque aussi les données du joueur pour le préparateur. Pour fermer le module au groupe sans effacer le journal, régler `enabled=false` sur ce groupe. Conserver `pilot=true` pendant les essais. Régler `pilot=false` ouvrirait le suivi à tous les joueurs actifs associés du groupe et à tous ses entraîneurs. Seuls les préparateurs habilités peuvent modifier le calendrier.

## Désigner un préparateur

L'administrateur vérifie le groupe et le compte avec le responsable de l'équipe. Après validation, il ajoute le couple d'UUID exact dans `public.physical_trainers(group_id, user_id)` via l'éditeur de table d'administration. Le compte doit déjà appartenir aux entraîneurs de ce groupe. Le retrait de cette ligne révoque le droit de gestion du calendrier à la prochaine requête et, pendant le pilote, le contexte de consultation du staff. Quitter les entraîneurs du groupe retire automatiquement cette habilitation, y compris si le compte rejoint ensuite le groupe à nouveau.

Le préparateur voit le détail des réponses et du journal de tous les joueurs actifs associés du groupe. Seul le joueur peut saisir et corriger ses propres réponses et activités. Un joueur qui est également préparateur dispose de deux contextes séparés. À partir de la V1.2, les autres entraîneurs des groupes activés hors pilote peuvent aussi consulter leur suivi, sans modifier le calendrier ni saisir pour les joueurs. Ils perdent cet accès à la prochaine requête lorsqu’ils quittent le staff. Hors pilote, le retrait de la désignation de préparateur révoque la gestion du calendrier tout en conservant la consultation tant que le compte reste entraîneur du groupe. Pendant le pilote, le retrait de cette désignation révoque également la consultation du staff.

Le rattachement des données au groupe, au joueur et au compte évite de transmettre l'historique lors d'une réaffectation. Un retrait de l'effectif masque les données sans les supprimer. Une réassociation du même triplet restaure leur visibilité. Supprimer définitivement le compte d'authentification, le joueur global ou le groupe supprime les réponses et activités correspondantes. Avant ouverture, définir qui informe les joueurs, la durée de conservation et la procédure d'effacement.

## Contrats

- `physical_access()` liste les contextes autorisés. Pour un entraîneur, `player_id` vaut null et `is_trainer` vaut true. Le nouveau champ `can_manage_plan` vaut true uniquement pour un préparateur habilité.
- `physical_week` renvoie le booléen `pilot`, le plan, l'effectif visible, les questionnaires et les activités sur sept jours à partir d'un lundi. Les jours non renseignés n'ont aucune ligne.
- `physical_hooper_baseline(p_group_id,p_player_id,p_day)` renvoie les moyennes des quatre critères (`sleep`, `stress`, `fatigue`, `soreness`) et du score total (`hooper`) sur les 14 jours calendaires qui précèdent strictement la date demandée. Les jours absents ne sont pas imputés. Le champ `count` indique le nombre de jours renseignés ; zéro implique toutes les moyennes à null. La date ne peut être future à Paris. Seuls le joueur lui-même et les entraîneurs autorisés du groupe peuvent consulter cette référence.
- `physical_save_hooper` crée ou corrige un questionnaire par jour et par compte joueur. Chaque note est comprise entre 1 et 7. Aucune règle d'allègement n'est activée.
- `physical_save_activity` renvoie l'UUID de l'activité créée ou corrigée. Une tâche du programme ne peut être comptée qu'une fois par semaine. Les activités libres ont une tâche nulle et peuvent être multiples. Le jour d'une saisie ne peut dépasser la date du jour à Paris.
- `physical_delete_activity` retire une activité du journal du joueur avec son identifiant.
- `physical_set_plan` réserve au préparateur le choix des lundis de départ de la semaine 17 du modèle cardio/frappe et du cycle de renforcement général. Chaque date peut être nulle. Ce réglage remplace le calendrier du groupe, sans réécrire les activités déjà renseignées.

## Contrôle hors production

Avec `@electric-sql/pglite` disponible dans le chemin de modules Node, lancer `node --test --test-concurrency=1 tests/physical-data.test.cjs tests/physical-pilot.test.cjs tests/physical-v12-data.test.cjs`. Ces tests créent en mémoire une base PostgreSQL, un schéma minimal d'identités et de groupes synthétiques et une fonction de test simulant `auth.uid()`. Ils appliquent les migrations et exécutent les RPC sous les rôles PostgreSQL. Ils ne valident pas le routage PostgREST, les JWT ni les migrations historiques de Supabase. Vérifier ces points sur une instance isolée avant publication.

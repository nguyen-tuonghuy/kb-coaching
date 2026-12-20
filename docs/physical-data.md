# Accès au suivi physique

La migration `20261220221500_physical_preparation.sql` ajoute quatre tables sans accès direct pour les rôles web. Les six RPC sont réservées au rôle `authenticated`. Elle ne crée aucune habilitation, ne programme aucune semaine et ne copie aucune donnée du tableur.

## Désigner un préparateur

L'administrateur vérifie le groupe et le compte avec le responsable de l'équipe. Après validation, il ajoute le couple d'UUID exact dans `public.physical_trainers(group_id, user_id)` via l'éditeur de table d'administration. Le compte doit déjà appartenir aux entraîneurs de ce groupe. Le retrait de cette ligne révoque l'accès à la prochaine requête. Quitter les entraîneurs du groupe retire automatiquement cette habilitation, y compris si le compte rejoint ensuite le groupe à nouveau.

Le préparateur voit le détail des réponses et du journal de tous les joueurs actifs associés du groupe. Seul le joueur peut saisir et corriger ses propres réponses et activités. Un joueur qui est également préparateur dispose de deux contextes séparés. Les autres entraîneurs ne voient aucune réponse ni activité de tiers.

Le rattachement des données au groupe, au joueur et au compte évite de transmettre l'historique lors d'une réaffectation. Un retrait de l'effectif masque les données sans les supprimer. Une réassociation du même triplet restaure leur visibilité. Supprimer définitivement le compte d'authentification, le joueur global ou le groupe supprime les réponses et activités correspondantes. Avant ouverture, définir qui informe les joueurs, la durée de conservation et la procédure d'effacement.

## Contrats

- `physical_access()` liste les contextes autorisés. Pour le préparateur, `player_id` vaut null.
- `physical_week` renvoie un objet contenant le plan, l'effectif visible, les questionnaires et les activités sur sept jours à partir d'un lundi. Les jours non renseignés n'ont aucune ligne.
- `physical_save_hooper` crée ou corrige un questionnaire par jour et par compte joueur. Chaque note est comprise entre 1 et 7. Aucune règle d'allègement n'est activée.
- `physical_save_activity` renvoie l'UUID de l'activité créée ou corrigée. Une tâche du programme ne peut être comptée qu'une fois par semaine. Les activités libres ont une tâche nulle et peuvent être multiples. Le jour d'une saisie ne peut dépasser la date du jour à Paris.
- `physical_delete_activity` retire une activité du journal du joueur avec son identifiant.
- `physical_set_plan` réserve au préparateur le choix des lundis de départ de la semaine 17 du modèle cardio/frappe et du cycle de renforcement général. Chaque date peut être nulle. Ce réglage remplace le calendrier du groupe, sans réécrire les activités déjà renseignées.

## Contrôle hors production

Avec `@electric-sql/pglite` disponible dans le chemin de modules Node, lancer `node --test tests/physical-data.test.cjs`. Le test crée en mémoire une base PostgreSQL, un schéma minimal d'identités et de groupes synthétiques et une fonction de test simulant `auth.uid()`. Il applique la migration et exécute les RPC sous les rôles PostgreSQL. Il ne valide pas le routage PostgREST, les JWT ni les migrations historiques de Supabase. Vérifier ces points sur une instance isolée avant publication.

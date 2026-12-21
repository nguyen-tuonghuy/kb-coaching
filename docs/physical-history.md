# Historique et déclaration du repos

Après la migration V1, appliquer `20261221060000_physical_history.sql` dans une seule transaction. Elle rattache les activités existantes à leur journée sans modifier les séances. Aucun jour vide ne devient automatiquement un repos.

## Contrats de lecture

- `physical_history(p_group_id, p_start, p_weeks)` est réservé aux préparateurs habilités du groupe. Le lundi `p_start` fixe la dernière semaine incluse. La fenêtre comprend de 1 à 21 semaines, ce qui permet d'afficher 18 semaines avec les trois précédentes nécessaires à la moyenne glissante.
- Le tableau JSON contient au plus une ligne par joueur et par jour renseigné. Chaque ligne expose `player_id`, `day`, `minutes`, `charge`, `hooper` et `rest`. Les minutes et les produits durée × RPE sont additionnés par jour. Le score de Hooper additionne les quatre notes ou reste nul sans réponse. Avec le questionnaire seul, durée et charge valent `null`. Un repos déclaré les fixe à zéro. Une activité avec RPE nul garde ses minutes, une charge de zéro et `rest=false`.
- Les données sont filtrées par groupe, effectif et compte associé actuel. La suppression de l'association masque son historique, même si un autre compte reprend le même joueur.
- `physical_rests(p_group_id, p_player_id, p_start)` liste les dates de repos de la semaine du lundi sélectionné, pour le joueur connecté uniquement.

## Écritures

Le joueur appelle `physical_set_rest(p_group_id, p_player_id, p_day, p_rest)` avec un booléen pour déclarer ou retirer le repos, jusqu'à la date du jour à Paris. Les répétitions identiques sont sans effet. Un jour de repos peut avoir un Hooper. Une activité et un repos le même jour provoquent un conflit SQL `23514`. Il faut d'abord retirer le repos ou déplacer l'activité.

La table privée `physical_days` porte une clé unique par groupe, jour, joueur et compte. Le compteur vaut zéro pour un repos explicite et est positif pour une journée active. Le déclencheur du journal et la déclaration du repos écrivent sur la même clé, ce qui sérialise les insertions concurrentes. Le retrait de la dernière activité supprime la ligne. Les rôles web ne peuvent ni éditer les compteurs directement, ni invoquer le déclencheur.

## Vérification

Lancer `node --test tests/physical-history.test.cjs` avec `@electric-sql/pglite` installé. Ce test local couvre les deux migrations, les droits, les bornes, les conflits séquentiels, les changements de date, la réassociation et les suppressions en cascade. Avant publication, valider le routage PostgREST et le cas de deux sessions concurrentes sur une base isolée.

# Références vidéo techniques

La bibliothèque est distincte des vidéos personnelles. Elle ne crée ni joueur, ni statistique, ni notification, ni repère d'analyse. Les pages `coach-videos.html` et `videos.html` chargent les liens du groupe en arrière-plan. La prévisualisation Google Drive n'est initialisée qu'à la demande ; le lien externe demeure disponible si la prévisualisation nécessite une connexion Google ou échoue. La lecture et les annotations de la vidéo personnelle restent indépendantes.

## Déploiement

1. Valider la migration `20261205101645_group_video_references.sql` en environnement isolé : vérifier les droits d'un entraîneur, d'un joueur actif, d'un joueur inactif, d'un utilisateur d'un autre groupe et d'un utilisateur anonyme ; aucun client authentifié ne doit pouvoir écrire dans la table.
2. Après validation explicite, appliquer la migration en production puis renseigner les liens dans `coaching_group_video_references` côté administration, uniquement pour les groupes autorisés. Ne placer aucun identifiant de dossier ou fichier réel dans le dépôt public. Les champs `kind` (`folder` ou `video`), `title`, `drive_id`, `sort_order` déterminent l'affichage.
3. Vérifier les droits Google Drive des destinataires avant de partager la bibliothèque. Supabase contrôle la visibilité des liens dans l'application, Google Drive contrôle l'accès aux fichiers. Ne pas activer un partage public pour contourner les permissions.
4. Vérifier les deux vues vidéo sur mobile et desktop, ainsi que la lecture d'une vidéo de référence avec un compte autorisé. Les groupes sans référence n'affichent pas la rubrique.

La V1 ne propose pas encore de ralentissement synchronisé ou d'annotations sur les références elles-mêmes ; ces travaux nécessiteraient une évolution du pipeline de streaming et des droits d'accès aux notes.

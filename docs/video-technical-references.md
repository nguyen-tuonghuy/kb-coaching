# Références vidéo techniques

Les références sont distinctes des vidéos personnelles : elles ne créent ni joueur, ni statistique, ni notification. Les pages `coach-videos.html` et `videos.html` chargent les liens du groupe en arrière-plan. Les références vidéo ouvrent le lecteur natif à l'adresse `videos.html?group=…&reference=…` ; le lien externe Drive reste disponible en dépannage.

## Lecture et annotations

La fonction Edge `reference-video-stream` vérifie la session et la visibilité de la référence vidéo sous RLS avant de signer un lien temporaire pour le Worker Cloudflare existant (même format HMAC que `player-drive`). Aucun octet vidéo ne transite par Supabase. Aucun changement de Worker ni de la fonction `player-drive` n'est nécessaire.

Les contrôles natifs (ralenti, pas image par image, dessin, capture et commentaire) sont réutilisés. Les repères sont stockés séparément dans `coaching_group_video_reference_notes`. Un entraîneur du groupe peut créer et supprimer des repères, et modifier ses propres repères. Les joueurs actifs du groupe y ont accès en lecture dès l'enregistrement ; aucun envoi de retour personnel ni état de lecture joueur n'est déclenché. Le lecteur d'une vidéo personnelle et son processus de partage restent inchangés.

## Déploiement

1. La migration `20261205101645_group_video_references.sql` crée le catalogue en lecture seule. Les identifiants Drive réels sont configurés en privé, jamais dans le dépôt public.
2. Appliquer la migration `20261205102737_reference_video_annotations.sql` après validation isolée des droits (entraîneur, joueur actif, inactif, compte extérieur, anonyme ; contrôle des fichiers de type dossier et des champs immuables). Déployer `reference-video-stream` avec vérification JWT activée et le secret Worker existant.
3. Tester l'ouverture d'une vidéo avec un vrai compte autorisé, l'image par image, la capture annotée, le retour à la liste et la visibilité du repère avec un compte joueur. Vérifier qu'un compte extérieur ne peut ni obtenir de lien signé ni lire les repères.
4. Ne pas rendre le dossier Drive public pour contourner les droits d'accès. Le lien externe conserve les droits Drive existants.

La comparaison côte à côte synchronisée reste hors périmètre.

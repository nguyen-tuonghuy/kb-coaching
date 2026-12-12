# Retirer une vidéo personnelle

Dans **Vidéos**, ouvrir la fiche du joueur et choisir **Supprimer** sur la carte concernée. Le joueur retrouve cette action dans **Mes vidéos** pour ses propres dépôts. Contrôler le joueur, le groupe, le titre et le fichier. **Annuler** est sélectionné par défaut.

Le fichier passe dans la corbeille Google Drive. Kinball Coach supprime définitivement la fiche, l’analyse, les repères, les lectures et les jetons associés. Restaurer le fichier dans Drive ne restaure pas l’analyse. Les références techniques sont exclues.

## Fonctionnement

La fonction `player-drive` résout le fichier depuis la fiche. Seuls les coachs du groupe et le compte lié au joueur qui a déposé la vidéo sont autorisés. Les imports sans auteur restent réservés aux coachs. Le serveur contrôle les dossiers parents et les références puis confirme la mise à la corbeille avant le retrait en base. Les droits sont contrôlés de nouveau à chaque étape. Un refus ou une absence de réponse de Drive ne suffit jamais à supprimer la fiche.

Les opérations Drive et SQL sont distinctes. Si la confirmation SQL échoue, actualiser la liste et réessayer si la fiche est encore présente. Ne pas vider la corbeille. Si la vérification du dossier échoue, faire contrôler le lien du joueur, les droits et le fichier avant toute intervention. Les restrictions d’accès peuvent imposer l’intervention d’un autre coach du même groupe.

Le déclencheur SQL bloque pendant 30 minutes le réimport d’un fichier retiré par une synchronisation concurrente. Seule une empreinte et son échéance sont enregistrées. Les empreintes expirées sont nettoyées au retrait suivant. Les appels privilégiés restent réservés au serveur. Les notifications déjà reçues et les liens de lecture déjà délivrés ne peuvent pas être rappelés.

## Déploiement et retour arrière

1. Vérifier les clés étrangères avec suppression en cascade des repères, lectures et jetons. Appliquer la migration `20261212120000_player_video_trash.sql` une seule fois.
2. Publier la fonction puis le site. Les anciens onglets joueur doivent être rechargés avant un dépôt. Vérifier sur données fictives le refus pour un autre joueur, l’annulation, la reprise après interruption, les références et le retrait dans les deux services.
3. En cas de retour arrière, restaurer le site et la fonction précédents ensemble. Conserver la protection contre les réimports pendant au moins 30 minutes après le dernier retrait. Les objets SQL peuvent rester en place en l’absence d’appel. Avant retrait éventuel, vérifier les dépendances, retirer le déclencheur puis les fonctions et la table de garde. Ce retour arrière ne recrée aucune donnée supprimée.

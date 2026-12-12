# Déposer une vidéo pour un joueur

Dans **Vidéos**, ouvrir le groupe puis **Voir les vidéos** sur la fiche du joueur. Appuyer sur **Ajouter une vidéo**. Vérifier le nom et le groupe, choisir le fichier sur le téléphone, donner éventuellement un titre et appuyer sur **Envoyer la vidéo**. Garder la page ouverte jusqu’à confirmation.

La vidéo apparaît dans **Mes vidéos** du joueur. L’entraîneur reste l’auteur du dépôt. Le champ « Message au staff » reste réservé au joueur. Les analyses suivent le circuit de partage habituel. La notification push dépend des préférences, du périmètre pilote et de la présence d’un appareil actif. L’accès à la vidéo ne dépend pas de la notification.

## Contrôles et reprise

- Le serveur vérifie le compte, le rôle d’entraîneur, le rattachement actif du joueur et son dossier Drive. Une référence technique ne reçoit aucun dépôt.
- Le navigateur transfère directement le fichier dans Drive. La fonction `player-drive` prépare puis confirme l’envoi. Elle associe le dépôt entraîneur à un identifiant unique et vérifie une empreinte signée dans les métadonnées privées Drive. Deux fichiers homonymes de même taille restent distincts.
- Si la confirmation échoue, garder le formulaire ouvert et utiliser **Vérifier à nouveau** pour le même fichier. Cette action ne retransfère pas la vidéo. Si la page est fermée avant confirmation, la vidéo peut rester dans Drive sans apparaître dans l’application. Vérifier le dossier avant tout nouvel envoi. Un dépôt entraîneur marqué reste exclu des imports automatiques pour éviter une attribution incorrecte.
- Pour les nouveaux dépôts joueur, la synchronisation manuelle laisse cinq minutes à la confirmation avant de pouvoir importer un fichier resté sans fiche. Si une synchronisation importe ensuite le fichier avant une confirmation tardive, la confirmation est refusée pour préserver la fiche existante. Vérifier la liste avant de renvoyer. Depuis la mise en place de la [corbeille](video-trash.md), les nouveaux dépôts joueur exigent eux aussi une preuve signée du transfert associée au compte et à la destination. Recharger les anciens onglets avant le prochain envoi.
- Un changement de compte ou une révocation pendant le transfert peut empêcher la confirmation. Une URL Drive déjà émise peut encore permettre au transfert en cours de se terminer. Ne jamais partager le lien d’envoi.

## Recette et publication

La fonction `player-drive` était jusque-là hors dépôt. Le premier commit de la branche en conserve la version 18 pour comparaison. Avant toute publication, comparer à nouveau avec la fonction en service et intégrer séparément tout changement intervenu depuis cette version.

1. En recette isolée avec dossier Drive de test, vérifier un dépôt depuis un téléphone et l’accès du joueur depuis un autre compte. Tester deux fichiers différents de même nom et de même taille, puis une interruption réseau et une nouvelle vérification. Vérifier l’absence de doublons et la conservation des annotations.
2. Refuser les dépôts vers un autre groupe, un joueur inactif ou un dossier manquant. Retirer le rôle avant confirmation et vérifier qu’aucune vidéo n’est inscrite. Tester également le dépôt historique du joueur, la lecture et les références.
3. Après autorisation, publier **d’abord** la fonction Supabase `player-drive`, avec les réglages et secrets existants, puis le site. Aucune migration SQL. Un ancien serveur ne retourne pas l’identifiant attendu par le nouveau client coach, qui doit alors interrompre l’envoi avant le transfert.
4. Si nécessaire, revenir d’abord au site précédent. Maintenir le serveur compatible pendant les transferts en cours. Avant de restaurer la fonction précédente, rapprocher les fichiers coach non confirmés du contenu de Drive, car l’ancienne synchronisation ignore leur marqueur. Ne supprimer ni vidéo ni analyse.

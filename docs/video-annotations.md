# Coordonnées des repères vidéo

Les nouveaux repères stockent `drawing_data` sous la forme `{"version":2,"shapes":[...]}`. La liste interne conserve les outils et les points. Les coordonnées vont de 0 à 1 sur l’image vidéo. Le lecteur réserve les bandes noires à l’extérieur du canvas. L’épaisseur utilise 0,7 % du côté le plus court de l’image, et la pointe de flèche mesure trois épaisseurs. La même projection sert au lecteur et au JPEG. Les réglages JPEG existants restent à 560 px de largeur maximale et 0,82 de qualité.

Les anciens repères utilisent un tableau. Quand leur JPEG est disponible, celui-ci reste la référence dans **Ouvrir le repère**. Sans JPEG, le lecteur peut afficher le dessin selon l’ancien référentiel afin de permettre sa consultation. Le repère indique alors que ce rendu dépend du lecteur courant. Les dimensions du lecteur lors de la création sont inconnues.

Le bouton **Modifier** permet d’enregistrer le commentaire d’un repère en conservant exactement sa capture, son horodatage et son dessin, même si l’image vidéo est temporairement indisponible. Pour corriger un ancien dessin, le coach peut choisir **Redessiner sur la vidéo**. L’enregistrement remplace alors le dessin et la capture du repère sélectionné. Quitter cette édition conserve le repère stocké.

Les RPC transmettent le JSON sans conversion. Un ancien frontend peut encore consulter la capture JPEG d’un nouveau repère. La superposition de ces nouveaux repères nécessite le frontend qui comprend la version 2.

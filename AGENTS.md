# AGENTS.md — Kinball Coach

Instructions pour les agents de développement. **Portée : tout le dépôt**, y compris HTML, CSS, JavaScript, Supabase, tests, UX/UI et livrables.

## 1. Priorités et déroulement

Respecter cet ordre :

1. préserver les données et leur compatibilité ;
2. éviter les régressions fonctionnelles ;
3. conserver une architecture cohérente ;
4. préserver un démarrage rapide ;
5. maintenir une UI uniforme, responsive et accessible ;
6. produire des changements minimaux et faciles à vérifier.

**Déroulement obligatoire :** inspecter l'état local → identifier la cause → corriger au bon niveau → vérifier → livrer un bilan fidèle.

Une amélioration visuelle ne doit pas dégrader les performances. Une optimisation ne doit pas modifier les données. Une refactorisation ne doit pas changer le comportement utilisateur sans demande explicite.

Les règles ci-dessous sont obligatoires, sauf celles indiquées comme recommandations ou objectifs. Les exemples illustrent les règles ; ils ne sont pas des blocs à recopier systématiquement.

## 2. État local et protection du travail existant

Toujours partir de **l'état le plus récent du dépôt local**. Avant une modification importante :

```bash
git status --short
git branch --show-current
git diff
```

- Considérer les changements non commités comme faisant partie de l'état courant ; ne pas les écraser.
- Inspecter les fichiers actuels, même si un résumé de conversation décrit leur contenu ou leur état Git.
- Ne pas reconstruire un fichier depuis un ancien ZIP, une ancienne conversation, une copie supposée proche ou une version monolithique remplacée.
- Ne pas utiliser `git reset --hard`, `git checkout -- .`, `git restore` ou équivalent pour effacer du travail sans autorisation explicite.
- Ne pas reconstruire un fichier depuis `HEAD` pour réparer une petite édition : cela peut effacer des changements locaux. Corriger le bloc concerné dans le fichier actuel.
- Les versions historiques peuvent servir à comparer, jamais à remplacer automatiquement la source locale.

Si la source ou la propriété d'un changement est incertaine, inspecter avant d'éditer.

## 3. Repères d'architecture

Projet web statique. Cette arborescence est un **repère non exhaustif**, à vérifier dans le dépôt :

```text
/
├── AGENTS.md
├── index.html / training.html / training-live.html
├── videos.html / coach-videos.html / player-stats.html
├── quick-collection.html / face-a-face.html
├── css/
│   ├── common.css
│   └── CSS spécifiques aux pages
├── js/
│   ├── index.js
│   ├── training.js
│   ├── training-live.js
│   └── pwa.js
├── service-worker.js
├── manifest.webmanifest
├── supabase/
├── tests/
└── kinball-brand/
    ├── logo-full.png
    ├── logo-symbol.png
    └── favicon.png
```

- Ne pas réintégrer dans le HTML du CSS ou du JavaScript déjà externalisé.
- Externaliser un JavaScript dès qu'il devient significatif ou difficile à maintenir inline.
- Utiliser `common.css` pour les composants partagés ; un CSS de page pour sa structure et ses composants uniques.
- Ne pas créer de nouvelles implémentations concurrentes d'un même composant sans nécessité.
- L'accueil et l'entraînement utilisent les implémentations partagées de `js/shared/` et un contexte explicite `window.KinballCoach.app`. `js/index.js` et `js/training.js` portent les politiques propres aux pages ; `js/training/sessions.js` porte l'édition des séances. Modifier une implémentation commune dans sa source unique et vérifier les deux pages consommatrices. Ne pas uniformiser leurs différences intentionnelles.
- Les composants HTML communs sont dans `js/shared/page-shell.js`, montés avant l'initialisation. `css/coaching-shared.css` fournit la structure commune à ces deux pages ; `common.css`, chargé en dernier, reste l'autorité visuelle pour tout le site.
- Pour limiter les requêtes du premier affichage, ces modules sont publiés dans `js/shared/coaching.bundle.js`. Ne pas modifier ce fichier généré à la main. Après une modification de `js/shared/`, exécuter `node tools/build-coaching-runtime.cjs`, puis `node tools/build-coaching-runtime.cjs --check`. Inclure le bundle actualisé dans tout patch/publication. Les harnais refusent un bundle périmé. Voir `docs/shared-pages-architecture.md`.
- Une mutualisation plus large doit répondre au besoin, sans transformer une correction ciblée en refonte.

## 4. Design system, CSS et accessibilité

### Autorité partagée

`css/common.css` définit la palette, la typographie, les boutons, champs, panneaux, headers, navigation, états hover/focus/disabled, bordures, rayons et composants réellement partagés.

Les CSS de page définissent uniquement la structure, les grilles, les composants uniques et le responsive propre au module. Conserver l'ordre :

```html
<link rel="stylesheet" href="css/page-specifique.css">
<link rel="stylesheet" href="css/common.css">
```

Avant un override local, vérifier si la cause appartient au composant commun. Si oui, corriger `common.css` plutôt qu'empiler des overrides ou des `!important` locaux.

Un composant partagé doit fonctionner de manière autonome : structure visuelle, bordure et espacement, pas seulement couleurs. Par exemple, `border-color` seul ne crée pas une bordure. Après une modification partagée, identifier et vérifier ses pages consommatrices, y compris les variantes et états existants.

### Apparence

- Panneaux et headers sans ombre portée par défaut.
- Boutons et champs plats, sans rendu navigateur `outset` / `inset`.
- Bordures des contrôles et surfaces bordées explicitement définies en `1px solid`.
- Conserver un focus visible ; ne pas le supprimer pour obtenir un aspect plat.
- Réutiliser les variables du design system.

Exemple de normalisation des contrôles :

```css
button, a.button, input, select, textarea {
  border: 1px solid var(--line);
  box-shadow: none;
}
```

Ne jamais communiquer un état uniquement par une couleur : ajouter texte, icône, bordure, graisse ou forme selon le cas. Vérifier la lisibilité et les contrastes, pas seulement les différences de teinte.

Tout vrai bouton de navigation arrière utilisant le design commun porte `class="ghost backNav"`. Ne pas appliquer `backNav` aux contrôles vidéo tels que `−5 s` ni automatiquement aux boutons qui ferment un dialogue.

## 5. JavaScript, réseau et démarrage

L'interface utile doit apparaître dès que les données indispensables sont disponibles. Ne pas attendre notifications, profil secondaire, droits admin secondaires, métriques ou détails différables pour masquer le splash.

Lancer les tâches secondaires en arrière-plan, avec gestion de leurs erreurs. Exemple :

```js
function runStartupBackground(label, task) {
  Promise.resolve()
    .then(task)
    .catch(error => console.warn('[startup background]', label, error));
}
```

- Paralléliser les requêtes indépendantes ; si une seule suffit au rendu, ne pas attendre les autres via `Promise.all` avant d'afficher.
- Réutiliser les données en mémoire et les requêtes déjà en cours, avec une clé adaptée au compte et au contexte. Éviter les caches périmés après mutation ou changement de compte.
- Éviter de recharger une liste complète après une petite mutation si une mise à jour locale suffit.
- Éviter les listeners ajoutés à chaque rendu, doubles abonnements, timers/polling dupliqués et re-renders complets inutiles.
- Une erreur sur une action utilisateur doit être visible et compréhensible. Une erreur secondaire peut être journalisée sans bloquer l'écran principal.
- Une annulation volontaire doit être traitée comme telle, sans message de panne ni journal d'erreur trompeur.

### Mesurer avant d'optimiser

Utiliser `performance.now()` et des traces ciblées. Conserver les traces utiles :

```text
[startup] session Supabase disponible: ...
[startup] groupes entraîneur chargés: ...
[startup] splash masqué: ...
```

Sur les entraînements, conserver aussi les mesures pertinentes pour séances et exercices. Pour une régression, mesurer séparément session, groupes, accès joueur, exercices, séances, profils, vidéos et statistiques selon le flux concerné.

**Objectifs**, sur une connexion normale : session locale quasi immédiate et affichage principal idéalement en moins d'une seconde. Corriger une cause observée, pas une cause supposée.

## 6. Supabase et contrats de données

**Localhost et la version publiée utilisent actuellement le même projet Supabase.** Une action depuis `http://localhost:8000` peut modifier la production. Ne pas traiter localhost comme un staging ; pour les tests destructifs, utiliser exclusivement des données de test prévues à cet effet.

- Dans le navigateur, utiliser uniquement la clé publique / publishable ; jamais `service_role`.
- Respecter les RLS ; ne pas les contourner depuis le front.
- Toute modification de policy, RPC, trigger ou schéma doit être explicitement demandée ou clairement nécessaire, minimale, vérifiée et compatible avec les données existantes.
- La présence d'un appel RPC dans le front ne prouve pas que sa définition SQL existe dans le dépôt. Vérifier les sources disponibles avant de proposer une migration (voir « Historique SQL »).
- Ne pas appliquer de migration à la base distante dans le cadre d'un simple test local.

Préserver les contrats existants, notamment `action_type`, `result`, `fault_type`, `family`, `restart_location`, `zone` et leurs valeurs historiques. Pour un nouveau champ, gérer `null`, les anciennes lignes et une interprétation rétrocompatible ; éviter les migrations destructives.

Exemple : une séance sans champ `draft` et sans heure de début peut être interprétée comme brouillon.

Avant une suppression, vérifier ce qui disparaît de l'UI, ce qui est supprimé en base et ce qui doit rester dans l'historique. Retirer un joueur d'un groupe ne doit pas supprimer son identité globale ni son historique.

### Historique SQL

`supabase/migrations/` peut être incomplet sans qu'aucune migration n'ait été omise : un fichier absent ne prouve pas qu'il n'a jamais été appliqué. Devant un écart, vérifier l'historique réel dans `supabase_migrations.schema_migrations`, comparer avec le dépôt, restaurer dans Git les migrations confirmées si elles sont nécessaires à la reproductibilité ou aux tests, et ne jamais réappliquer une migration déjà appliquée. Une migration restaurée garde son timestamp et son contenu d'origine ; ne pas reconstruire un SQL manquant par déduction.

### Association de compte et consentement

Pour un flux d'association exigeant confirmation :

- afficher le compte, le joueur et le groupe réellement concernés ; ne pas autoriser une mutation sur la base d'un libellé de repli qui masque une identité non résolue ;
- ne lancer la mutation qu'après validation explicite ; une auto-sélection ne vaut pas consentement ;
- un rapprochement de prénoms est indicatif, jamais une preuve d'identité ni une autorisation ;
- une annulation conserve les informations nécessaires pour réessayer, sans mutation d'association ni nettoyage de l'invitation ;
- protéger le flux entier contre les soumissions concurrentes, pas seulement le double clic dans le dialogue ;
- conserver l'autorisation côté serveur/RLS : le dialogue ne remplace pas les contrôles Supabase.

## 7. Responsive, dialogues et tactile

Toute modification UI significative doit être vérifiée sur desktop, tablette et mobile. Éviter largeurs fixes inutiles, texte collé aux bords, boutons trop petits, sticky masquant le contenu et grilles difficiles au tactile.

Les notes longues d'entraînement doivent s'agrandir automatiquement, sans scroll vertical interne, en laissant la page principale défiler.

Pour les dialogues :

- titre accessible, `role="dialog"` et `aria-modal="true"` lorsque le dialogue est modal ;
- focus initial approprié, navigation clavier contenue dans le dialogue et restitution du focus à la fermeture ;
- fermeture cohérente par les contrôles prévus et par Échap, sauf raison fonctionnelle explicite ;
- résolution unique de la promesse éventuelle et nettoyage des listeners à la fermeture ;
- contenu et boutons accessibles sur petit écran, y compris avec des libellés longs.

Pour les annotations vidéo : `touch-action:none` seulement en mode dessin, scroll bloqué uniquement pendant le dessin puis restauré, listeners compatibles avec `preventDefault()` lorsque nécessaire. Après enregistrement, effacer le dessin temporaire. Ne pas confondre contrôles vidéo et navigation générale.

## 8. Vérification proportionnée et preuves

### Validation proportionnée au risque

Le temps consacré à la validation doit rester proportionné au risque du changement. Ne pas passer plus de temps à déboguer l'environnement ou le harnais de test qu'à implémenter le changement lui-même, sauf si le changement est critique.

#### Niveau 1 — changement local simple

Exemples : texte, bouton, CSS, largeur ou espacement, déplacement de markup, petit ajustement UI sans logique métier.

Validation attendue :

- `git diff --check` ;
- `node --check` uniquement si du JavaScript a été modifié ;
- test Node existant directement concerné, s'il existe ;
- inspection structurelle du diff ;
- validation visuelle manuelle laissée à l'utilisateur si nécessaire.

Ne pas lancer de harnais Chrome, Playwright, JSDOM ou test navigateur personnalisé par défaut.

#### Niveau 2 — changement fonctionnel moyen

Exemples : navigation, changement d'état UI, formulaire, comportement d'un onglet, appel RPC déjà existant.

Validation attendue :

- tests légers ;
- tests Node ciblés ;
- éventuellement un test navigateur ciblé s'il apporte une vraie valeur.

Ne pas construire de nouveau framework ou harnais de test si aucun n'existe déjà.

#### Niveau 3 — changement critique ou transversal

Exemples : authentification, droits d'accès, écritures Supabase, migration, workflow complet, logique statistique importante, changement partagé entre plusieurs pages.

Une validation navigateur ou end-to-end plus complète peut être utilisée.

Si un harnais de test échoue pour une modification de niveau 1 ou 2 :

- ne pas déboguer longuement le harnais ;
- terminer avec les contrôles légers ;
- signaler ce qui n'a pas pu être validé automatiquement ;
- laisser la validation visuelle finale à l'utilisateur.

Ne pas rechercher JSDOM, Playwright ou `playwright-core` à chaque tâche. Ne pas installer ces dépendances dans le projet pour une validation ponctuelle.

### Syntaxe et tests existants

Pour chaque JS externe modifié, exécuter `node --check` sur ce fichier. Exemple :

```bash
node --check js/index.js
node --check js/training.js
```

Vérifier également les scripts inline modifiés par une méthode adaptée. Une modification documentaire seule appelle une relecture et un contrôle du diff, pas un test fonctionnel de toute l'application.

Le dépôt ne comporte actuellement pas de `package.json`. `tests/categories.test.cjs` utilise `node:test`, `jsdom`, `@electric-sql/pglite` et applique les migrations catégories dans l'ordre réel de `supabase_migrations.schema_migrations`. `supabase/migrations/` n'est pas l'historique complet de la base de production, qui a aussi été modifiée hors CLI ; ces migrations sont restaurées pour ce seul harnais, sans le reste de l'historique. Vérifier leur présence et les dépendances avant de lancer :

```bash
node --test tests/categories.test.cjs
```

Ne pas inventer une commande `npm test` ni installer des dépendances dans le dépôt sans nécessité. Si un prérequis manque, annoncer le blocage ; ne pas déclarer la suite validée.

### Navigateur local

Depuis la racine, réutiliser un serveur existant approprié ou lancer :

```bash
python3 -m http.server 8000
```

Ouvrir `http://localhost:8000`. Après modification CSS/JS, effectuer `Ctrl + Shift + R` et vérifier, si nécessaire, le comportement du service worker/PWA pour distinguer cache et régression.

Tester les zones concernées et leurs dépendances. Pour un changement transversal (auth, navigation, CSS commun, données partagées), étendre les contrôles aux modules consommateurs : connexion, accueil, groupes, matchs, statistiques, entraînements, vidéos, vue joueur, Collecte rapide, Face-à-face et navigation Retour selon l'impact.

Vérifier console et réseau : aucune nouvelle erreur JS, aucun 404, aucune requête en boucle, aucun polling dupliqué.

### Fidélité des tests

- Distinguer explicitement tests avec mocks, navigateur local et tests connectés à Supabase. Un mock valide un comportement simulé, pas les droits ni la mutation réels en base.
- Un harnais doit tester le code actuel. Actualiser les copies JS/CSS après toute modification ; valider sa syntaxe et ses attentes avant de conclure.
- Éviter les extracteurs fragiles de fonctions par simple comptage d'accolades : paramètres déstructurés, chaînes et templates peuvent les tromper.
- Exiger une fin explicite de suite et le nombre attendu de résultats : un dump partiel ou une promesse bloquée ne vaut pas réussite.
- Lire le résultat DOM produit, pas une chaîne de rapport présente dans le source du script.
- Vérifier la largeur **réelle** du viewport. Un navigateur demandé à 390 px mais exécuté à 500 px ne valide pas un écran de 390 px ; utiliser une émulation adaptée si nécessaire.
- Les propriétés calculées complètent le contrôle visuel ; elles ne prouvent pas à elles seules la lisibilité ou la qualité globale du rendu.
- Ajouter des tests durables pour les comportements sensibles ou régressions utiles ; éviter les tests qui reproduisent simplement l'implémentation.

Après réussite des contrôles pertinents, ne les répéter ou les élargir que si une nouvelle modification ou un doute concret le justifie.

### Stabilité de la machine pendant les tests

La stabilité du poste de travail prime sur la vitesse d'exécution des tests.

- Ne jamais exécuter plusieurs opérations lourdes en parallèle : un seul `node --test`, un seul Chromium et une seule génération de bundle à la fois.
- `node --test` exécute les fichiers dans des processus distincts. Pour une validation multi-fichiers, imposer `--test-concurrency=1` ou lancer chaque fichier successivement ; ne pas compter sur l'absence de parallélisation des cas d'un même fichier.
- Pour les tests navigateur, utiliser un seul worker et une seule instance Chromium réutilisée lorsque le harnais le permet. Garantir la fermeture du navigateur, des contexts, des pages, des serveurs et des processus enfants, y compris après erreur ou timeout, avec des hooks ou `try/finally` adaptés.
- Avant de relancer un test navigateur après échec ou timeout, vérifier que l'exécution précédente est terminée. Après les tests, contrôler l'absence de processus Playwright, Chromium, Node ou serveur laissés par l'exécution.
- Suivre une validation progressive : 1) diff, syntaxe et HTML/CSS pertinent ; 2) bundle une seule fois si nécessaire et tests ciblés ; 3) scénarios navigateur concernés avec un worker ; 4) smoke tests navigateur plus larges, une seule fois sur un lot stabilisé. Une correction CSS, un renommage ou une modification locale n'appelle pas automatiquement la suite navigateur complète.
- Régénérer `coaching.bundle.js` uniquement après une modification effective de ses modules `js/shared/`, une seule fois et jamais dans une boucle ou en parallèle. Ne jamais modifier le bundle généré à la main.
- Un timeout navigateur n'est pas automatiquement une régression. Identifier le cas bloquant, l'isoler et distinguer harnais, navigateur et application. Une suite aux résultats variables est instable : en rechercher la cause plutôt que multiplier les relances.
- Avant une commande à risque pour le CPU ou la mémoire, contrôler la charge et la mémoire disponible. Si elles sont dégradées, privilégier une validation partielle fiable ou reporter l'étape ; ne pas saturer la machine pour accélérer une vérification.
- Avant toute commande lançant un serveur, watcher, navigateur ou processus persistant, vérifier qu'un équivalent n'est pas déjà actif. Éviter les watchers pour les tâches ponctuelles et arrêter proprement les processus créés.

## 9. Outils et environnement

- Privilégier les outils dédiés de lecture, recherche et patch ; utiliser le shell pour commandes, Git, serveurs et tests.
- Faire des patches ciblés avec le contexte exact. Pour une indentation, corriger les lignes concernées plutôt que réécrire le fichier.
- Utiliser le répertoire de travail de l'outil et citer les chemins contenant des espaces.
- Créer les harnais et artefacts temporaires hors du projet, dans l'espace temporaire autorisé par l'environnement.
- Conserver le PID des processus démarrés et arrêter uniquement ceux-ci. Éviter les commandes larges telles que `pkill -f`, qui peuvent viser le shell ou des processus préexistants.
- Réutiliser ou laisser intact un serveur préexistant ; nettoyer uniquement les artefacts créés pendant l'intervention.
- Si un outil échoue, diagnostiquer séparément environnement et code. Ne pas remplacer un binaire global, modifier la configuration système ou réparer l'environnement sans autorisation appropriée.
- Garder les mises à jour utilisateur concises : découvertes, décisions et blocages, plutôt que narration de chaque lecture ou correction.

## 10. Git et livrables

Ne commiter ou pousser que sur demande explicite. L'autorisation de commit ne vaut pas autorisation de push ni de réécriture d'historique.

### Branches de travail et publication

- Pour les changements significatifs, développer sur une branche de travail dédiée à la fonctionnalité ou au refactor, créée avant les modifications après inspection de l'état local. Un changement de branche ne sauvegarde pas les modifications non commitées ; préserver le travail en cours.
- Faire des commits cohérents aux étapes validées, si l'utilisateur les autorise. Les push sur la branche de travail nécessitent également son autorisation explicite.
- GitHub Pages publie actuellement la racine (`/`) de la branche `main`. Un push sur une autre branche ne met pas à jour le site avec cette configuration ; toute mise à jour distante de `main`, par push ou fusion d'une PR sur GitHub, déclenche une publication et nécessite une autorisation explicite.
- Regrouper idéalement les changements vérifiés pour une publication en fin de journée. Cette cadence concerne les mises à jour de `main`, pas les sauvegardes autorisées sur les branches de travail.
- Garder un refactor incomplet sur sa branche dédiée, même s'il dure plusieurs jours. Ne pas le fusionner uniquement pour respecter une cadence quotidienne ; vérifier le diff et les tests pertinents avant intégration dans `main`.

### Commits et livrables

Avant commit :

```bash
git status --short
git diff
git log --oneline -10
```

Stager explicitement les fichiers concernés, vérifier le diff stagé et ne jamais inclure de secrets ou du travail non lié. Exemple à adapter aux fichiers réellement modifiés :

```bash
git add -- AGENTS.md
git diff --cached
git commit -m "Description claire"
```

Exécuter `git push` seulement si demandé. Ne pas contourner les hooks, amender ni réécrire l'historique sans autorisation explicite. Si un push forcé est explicitement autorisé et nécessaire, préférer `--force-with-lease` à `--force`, avec la branche et le remote vérifiés.

Si un patch est demandé, fournir les seuls fichiers concernés avec leur arborescence exacte. Si une version consolidée est demandée, partir de l'état local actuel, intégrer les changements, inclure le projet complet et vérifier les fichiers clés ; un assemblage d'anciennes versions n'est pas une consolidation.

## 11. Critères de fin et bilan

Avant livraison :

1. inspecter le diff final et confirmer l'absence de modification accidentelle ou de correctif perdu ;
2. vérifier syntaxe et contrôles pertinents pour le changement ;
3. vérifier les fonctions adjacentes et pages consommatrices concernées ;
4. confirmer compatibilité des données, design system et absence de requête bloquante inutile ;
5. vérifier que les fichiers annoncés correspondent aux changements réels.

Le bilan final reste court : **changements effectués, vérifications réellement réalisées, limites ou blocages restants**, et état commit/push si pertinent. Ne pas annoncer une validation visuelle, mobile, Supabase ou de non-régression qui n'a pas été effectuée. Si un contrôle manque, le travail est partiel sur ce point : le dire clairement.

## 12. Collaboration multi-agents et coordination via GitHub

Par défaut, l'utilisateur exprime son besoin dans le projet ChatGPT Kinball Coach. L'agent coordinateur organise la conception, l'implémentation, les revues et leurs itérations dans la même conversation, sans demander de copier-coller entre ChatGPT et Codex Cloud.

GitHub reste la source de vérité commune. Les issues portent les besoins, critères d'acceptation et arbitrages ; les PR portent les modifications, revues et résultats de validation ; `docs/` conserve les décisions durables et procédures. Ne pas dupliquer inutilement ces informations.

### Rôles et indépendance

- **Utilisateur (product owner)** : exprime le besoin, tranche les ambiguïtés fonctionnelles importantes et valide la publication.
- **Coordinateur** : reformule le besoin, inspecte le dépôt, établit le périmètre et les critères d'acceptation, délègue, suit les corrections et restitue le résultat. Résoudre directement les choix techniques courants et réversibles ; ne solliciter l'utilisateur que pour un arbitrage nécessaire ou une autorisation manquante.
- **Agent codeur distinct** : implémente sur une branche dédiée, respecte AGENTS.md, exécute les tests pertinents et fournit le diff et les preuves de validation. Il n'est pas le reviewer de son propre changement.
- **Agent reviewer distinct** : intervient en lecture seule dans un contexte indépendant, sans hériter du raisonnement du codeur. Il reçoit les spécifications, critères d'acceptation, instructions du dépôt et référence exacte à vérifier (base et commit/diff), inspecte lui-même les sources et les tests, recherche les régressions et problèmes de sécurité, et rapporte ses constats avec gravité, fichier/lignes et preuve. Il ne modifie pas le code.
- Déléguer l'implémentation et la revue à deux agents distincts pour chaque correction ou évolution du code. Adapter la profondeur des tests et de la revue au risque. Une simple discussion, investigation en lecture seule ou modification documentaire mineure ne nécessite pas obligatoirement un codeur distinct.
- Si les agents distincts ou les vérifications nécessaires ne sont pas disponibles, l'annoncer clairement ; ne jamais présenter une auto-revue comme indépendante. Codex Cloud reste une option de repli, avec transmission via GitHub plutôt que copier-coller, quand l'accès le permet.

### Déroulement

1. Avant chaque reprise, lire AGENTS.md, l'issue liée, la PR et ses commentaires récents ; vérifier la branche, les derniers commits et les modifications locales/distantes.
2. Le coordinateur fixe les critères d'acceptation et confie l'implémentation au codeur. Créer une branche de travail dédiée ; ouvrir une PR brouillon lorsque le push est autorisé. Ne pas modifier simultanément les mêmes fichiers ou la même branche.
3. Le codeur restitue les fichiers modifiés, le diff ou commit exact, les tests réellement exécutés et les limites ; ne jamais annoncer un contrôle non réalisé.
4. Le reviewer vérifie le changement sur cette version exacte : conformité au besoin, sécurité (notamment RLS, RPC, droits des groupes et exposition de données), compatibilité historique, régressions, performances, UI responsive et couverture de tests selon le risque. Distinguer anomalies bloquantes, non bloquantes et suggestions facultatives.
5. Le coordinateur renvoie les constats au codeur, qui corrige. Soumettre à nouveau la version corrigée au reviewer et itérer jusqu'à résolution des constats bloquants. Toute modification significative post-revue doit être revue avant livraison.
6. Le coordinateur présente une synthèse unique à l'utilisateur : changement fonctionnel, référence de la PR/du commit, tests et résultats réels, conclusions de revue, risques ou contrôles restants. Aucune action manuelle de transmission entre agents ne doit être nécessaire.
7. Après validation explicite de l'utilisateur, procéder à la fusion/publication et aux éventuelles migrations ou fonctions Supabase nécessaires, puis vérifier l'état publié. Un test simulé ne remplace pas une validation réelle sur un environnement isolé.

Respecter les autorisations de commit et de push de la section 10 : une demande explicite de mise à jour du dépôt sur une branche de travail autorise les commits et push nécessaires à cette demande, pas la fusion. Toute fusion dans main, publication ou modification de la production Supabase nécessite une validation explicite de l'utilisateur. Si celle-ci est déjà donnée pour le périmètre concerné, ne pas la redemander. L'accès à la production ne constitue pas une autorisation de modification.

Traiter les demandes de revue dans la PR et répondre point par point avec les commits, tests réellement exécutés, résultats, écarts et limitations. Ne pas déclarer une demande résolue sans preuve pertinente.

Ne jamais publier de secrets, données personnelles de joueurs ou données de production dans les issues, PR, logs ou documentation. Le dépôt peut être public. Pour une évolution durable, actualiser la documentation pertinente ; éviter de créer un second backlog parallèle aux issues.

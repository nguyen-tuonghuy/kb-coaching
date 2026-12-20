/* Static shared markup. Mounted synchronously before application initialization. */
(() => {
 const components=Object.freeze({
  "pageHeader": `<div class="top">
    <div class="kcBrand" aria-label="Kinball Coach"><img class="kcBrandMark" src="kinball-brand/logo-symbol.png" alt="" aria-hidden="true"><span class="kcBrandWord"><span class="kcBrandKin">Kinball</span><span class="kcBrandCoach">Coach</span></span></div>
    <div class="topActions">
     <div class="badge syncStatus" id="cloudBadge"><span class="statusDot" id="cloudDot"></span><span id="cloudStatus">Connexion…</span></div>
     <div class="badge hidden" id="count">0 actions</div>
     <button class="ghost hidden" id="newMatchTop">Nouveau match</button>
     <button class="ghost hidden" id="homeBtn" aria-label="Accueil" title="Accueil" style="min-width:48px;padding-left:12px;padding-right:12px;display:inline-flex;align-items:center;justify-content:center">
      <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" style="display:block"><path d="M3 11.2 12 4l9 7.2v8.3a.5.5 0 0 1-.5.5H15v-6H9v6H3.5a.5.5 0 0 1-.5-.5v-8.3Z" fill="currentColor"/></svg>
     </button>
     <button class="ghost hidden" id="playerSpaceBtn">Mon espace joueur</button>
     <button class="ghost hidden" id="profileBtn">Profil</button>
     <button class="ghost hidden" id="logout">Déconnexion</button>
    </div>
  </div>`,
  "authPanel": `<section class="panel" id="authPanel">
   <div class="kcAuthBrand"><img class="kcAuthLogo" src="kinball-brand/logo-full.png" alt="Kinball Coach"></div>
   <h2 style="font-size:20px;margin-bottom:6px">Bienvenue sur Kinball Coach</h2>
   <p class="small" style="margin-bottom:16px">
     Connectez-vous pour retrouver vos matchs enregistrés. Si vous utilisez Kinball Coach pour la première fois, créez votre compte depuis le bouton dédié.
   </p>

   <div class="playerJoinBox hidden" id="playerJoinBox">
    <h3>Accès joueur</h3>
    <div class="small" id="playerJoinGroupName">Sélectionne ton prénom avant de te connecter ou de créer ton compte.</div>
    <div class="field"><label>Mon prénom</label><select id="playerJoinSelect"><option value="">Chargement…</option></select></div>
    <div class="small" id="playerJoinStatus" style="margin-top:8px"></div>
    <button class="primary hidden" id="playerJoinContinue" type="button" style="width:100%;margin-top:10px">Continuer avec ce compte</button>
   </div>

   <div id="playerLoginBox" style="padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--panel2);margin-bottom:14px">
    <h3 style="font-size:16px;margin-bottom:10px">Déjà un compte ?</h3>
    <div class="row">
     <div class="field"><label>Email</label><input id="authEmail" type="email" autocomplete="email" placeholder="vous@exemple.fr"></div>
     <div class="field"><label>Mot de passe</label><input id="authPassword" type="password" autocomplete="current-password" placeholder="Votre mot de passe"></div>
    </div>
    <button class="primary" id="login" style="width:100%;margin-top:12px">Se connecter</button>
    <button class="ghost" id="forgotPassword" type="button" style="width:100%;margin-top:8px">Mot de passe oublié ?</button>
   </div>

   <div id="playerSignupBox" style="padding:14px;border:1px solid var(--line);border-radius:14px">
    <h3 style="font-size:16px;margin-bottom:6px">Première utilisation ?</h3>
    <p class="small" style="margin-bottom:12px">
      Créez votre compte pour enregistrer vos matchs dans la base centrale et retrouver vos données sur tous vos appareils.
    </p>
    <button class="primary" id="signup" style="width:100%">Créer mon compte</button>
   </div>

   <div class="authStatus" id="authStatus"></div>
   <p class="small"><a href="privacy.html">Politique de confidentialité</a></p>
 </section>`,
  "adminHome": `<section class="panel hidden" id="adminHome">
   <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:12px">
    <div>
     <h2 style="font-size:20px">🛡️ Administration</h2>
     <div class="small">Tous les groupes créés et leurs entraîneurs</div>
    </div>
    <button class="ghost backNav" id="adminBackHome">← Accueil</button>
   </div>
   <div id="adminGroupsStatus" class="small" style="margin-bottom:10px"></div>
   <div id="adminGroupsList"></div>
 </section>`,
  "settingsHome": `<section class="panel hidden" id="settingsHome">
   <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:14px">
    <h2 style="font-size:20px">⚙️ Paramètres</h2>
    <button class="ghost backNav" id="settingsBackHome">← Accueil</button>
   </div>
   <h3 style="font-size:17px;margin:0 0 8px">Catégories d’exercices</h3>
   <p class="small" style="margin-bottom:14px">Ces catégories sont partagées entre tous les entraîneurs. Une catégorie archivée reste visible sur les anciens exercices et dans les statistiques.</p>
   <form id="categoryCreateForm" class="row" style="align-items:end;margin-bottom:14px">
    <div class="field"><label for="categoryName">Nouvelle catégorie</label><input id="categoryName" maxlength="100" required placeholder="Nom de la catégorie" autocomplete="off"></div>
    <button class="primary" type="submit">＋ Ajouter une catégorie</button>
   </form>
   <div class="authStatus" id="categoryStatus" role="status" aria-live="polite"></div>
   <div id="categoryList" class="trainingList"></div>

   <hr style="border:0;border-top:1px solid var(--line);margin:22px 0">

   <h3 style="font-size:17px;margin:0 0 8px">Types de match</h3>
   <p class="small" style="margin-bottom:14px">Le type sert à classer les matchs dans la bibliothèque. « Entraînement » est fixe ; les compétitions peuvent être créées avec leur nom exact, par exemple « CDE 2026 ».</p>
   <form id="matchTypeCreateForm" class="row" style="align-items:end;margin-bottom:14px">
    <div class="field"><label for="matchTypeName">Nouveau type</label><input id="matchTypeName" maxlength="100" required placeholder="ex. CDE 2026" autocomplete="off"></div>
    <button class="primary" type="submit">＋ Ajouter un type</button>
   </form>
   <div class="authStatus" id="matchTypeStatus" role="status" aria-live="polite"></div>
   <div id="matchTypeList" class="trainingList"></div>
 </section>`,
  "groupsHome": `<section class="panel hidden" id="groupsHome">
   <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">
    <div><h2 style="font-size:20px">Groupes</h2><div class="small">Effectifs et entraîneurs associés</div></div>
    <button class="ghost backNav" id="groupsBackHome">← Accueil</button>
   </div>

   <div class="trainingToolbar" style="margin-bottom:14px">
    <button class="primary" id="showCreateGroup">＋ Créer un groupe</button>
    <button class="ghost" id="showJoinGroup">Rejoindre un groupe</button>
   </div>

   <div id="createGroupBox" class="historyItem hidden" style="margin-bottom:12px">
    <div class="field"><label>Nom du groupe</label><input id="newGroupName" placeholder="ex. Seniors compétition"></div>
    <div class="field" style="margin-top:8px"><label>Club — facultatif</label><input id="newGroupClub" placeholder="ex. Kin-Ball Rennes"></div>
    <button class="primary" id="createGroupBtn" style="width:100%;margin-top:10px">Créer le groupe</button>
    <div class="authStatus" id="createGroupStatus"></div>
   </div>

   <div id="joinGroupBox" class="historyItem hidden" style="margin-bottom:12px">
    <div class="field"><label>Code d’invitation</label><input id="joinGroupCode" placeholder="ex. A1B2C3D4" autocapitalize="characters"></div>
    <button class="primary" id="joinGroupBtn" style="width:100%;margin-top:10px">Rejoindre comme entraîneur</button>
    <div class="authStatus" id="joinGroupStatus"></div>
   </div>

   <h3 style="font-size:16px;margin:14px 0 8px">Mes groupes</h3>
   <div id="groupsList"></div>
 </section>`,
  "playerClaimSuccess": `<div class="successNotice hidden" id="playerClaimSuccess" role="status" aria-live="polite">
   <p>Ton compte est maintenant associé à ton profil joueur. Pour tes prochaines visites, accède directement à Kinball Coach. Tu n'auras plus besoin de ce lien d'invitation.</p>
   <button class="primary" type="button" id="playerClaimSuccessContinue">Accéder à mon espace joueur</button>
  </div>`,
  "playerTrainingAttendance": `<section class="panel hidden" id="playerTrainingAttendance" aria-labelledby="playerTrainingAttendanceTitle">
     <h2 id="playerTrainingAttendanceTitle">Disponibilités aux entraînements</h2>
     <p class="small" id="playerTrainingAttendanceStatus" role="status"></p>
     <div id="playerTrainingAttendanceList"></div>
    </section>`,
  "playerTrainingResults": `<section class="playerTrainingResults hidden" id="playerTrainingResults" aria-labelledby="playerTrainingResultsTitle">
   <div class="playerTrainingResultsHead"><div><div class="analysisSubtle">Entraînement</div><h2 id="playerTrainingResultsTitle">Mes résultats à saisir</h2></div><span class="small" id="playerTrainingResultsCount"></span></div>
   <div id="playerTrainingResultsList"></div>
  </section>`,
  "playerPortalStatsView": `<div class="hidden" id="playerPortalStatsView">
   <div class="playerPortalStatsHeader">
    <div><div class="analysisSubtle">Matchs</div><h2 id="playerPortalTitle">Mes statistiques</h2><div class="small" id="playerPortalSubtitle"></div></div>
   </div>
   <div class="playerPortalToolbar"><button type="button" class="ghost" id="playerPortalSelectAll">Tous les matchs</button><button type="button" class="ghost" id="playerPortalLatest">Dernier match</button><span class="small" id="playerPortalSelectionStatus"></span></div>
   <div id="playerPortalMatches" class="playerPortalMatchList"></div>
   <div class="playerPortalScopeTabs" id="playerPortalScopeTabs"><button type="button" class="ghost active" data-player-scope="all">Cumulé</button><button type="button" class="ghost" data-player-scope="center">Jeu au centre</button><button type="button" class="ghost" data-player-scope="restart">Remise en jeu</button></div>
   <div class="field hidden" id="playerPortalRestartField" style="max-width:260px;margin:8px 0 12px"><label>Type de remise en jeu</label><select id="playerPortalRestart"><option value="all">Toutes les remises</option><option value="center">Au centre</option><option value="line">Sur ligne</option><option value="corner">Sur coin</option></select></div>
   <div id="playerPortalContent"><div class="statsEmpty">Chargement…</div></div>
  </div>`,
  "playerPortalMessagesView": `<div class="hidden" id="playerPortalMessagesView">
   <div class="playerPortalHeader">
    <div><div class="analysisSubtle">Suivi</div><h2>Messages</h2><div class="small" id="playerPortalConversationLabel">Échanges avec les entraîneurs</div></div>
   </div>
   <div class="playerPortalConversation">
    <div class="playerPortalConversationList" id="playerPortalConversationList"><div class="playerPortalConversationEmpty">Aucun message pour le moment.</div></div>
    <div class="playerPortalMessageComposer">
     <textarea id="playerPortalMessageInput" class="textareaCompact" maxlength="2000" placeholder="Écrire un message…"></textarea>
     <div class="playerPortalMessageComposerActions"><span class="small" id="playerPortalMessageStatus"></span><button type="button" class="primary" id="playerPortalMessageSend">Envoyer</button></div>
    </div>
   </div>
  </div>`,
  "playerFollowUpDetailPopup": `<div class="popupBackdrop hidden" id="playerFollowUpDetailPopup">
 <div class="sheet" style="max-width:560px" role="dialog" aria-modal="true" aria-labelledby="playerFollowUpDetailTitle">
  <div class="sheetTop">
   <div>
    <div class="meta" id="playerFollowUpDetailMeta"></div>
    <h2 id="playerFollowUpDetailTitle">Détail de l’objectif</h2>
   </div>
   <button class="closePopup" id="playerFollowUpDetailClose" aria-label="Fermer">×</button>
  </div>
  <div id="playerFollowUpDetailBody"></div>
  <div class="row" style="margin-top:16px;gap:8px;align-items:center">
   <span class="small" id="playerFollowUpDetailStatus"></span>
   <button type="button" class="ghost" id="playerFollowUpDetailCancel" style="margin-left:auto">Fermer</button>
   <button type="button" class="primary" id="playerFollowUpDetailSave">Enregistrer</button>
  </div>
 </div>
</div>`,
  "groupPlayerFollowupPage": `<section class="panel hidden followupPage" id="groupPlayerFollowup">
 <div class="followupPageHead">
  <button type="button" class="ghost backNav" id="groupPlayerFollowupBack">← Retour au groupe</button>
  <div class="followupPageHeadInfo">
   <h2 id="groupPlayerFollowupTitle">Suivi joueur</h2>
   <div class="small" id="groupPlayerFollowupSubtitle"></div>
  </div>
 </div>

 <nav class="followupNav" aria-label="Sections du suivi joueur">
  <button type="button" class="followupTab active" id="groupPlayerFollowupTabFollowup" data-followup-tab="followup" aria-current="page">Suivi</button>
  <button type="button" class="followupTab" id="groupPlayerFollowupTabMessages" data-followup-tab="messages">Messages</button>
  <a class="followupTab" id="groupPlayerFollowupVideosLink" href="videos.html">Vidéos</a>
  <button type="button" class="followupTab" id="groupPlayerFollowupTabAccess" data-followup-tab="access">Accès &amp; profil</button>
 </nav>

 <div class="followupView" id="groupPlayerFollowupPanelFollowup">

  <section class="followupSection">
   <div class="followupSectionHead"><h3>Message des entraîneurs</h3><span class="small">Visible sur la page d’accueil du joueur.</span></div>
   <textarea id="groupPlayerFollowupMessage" class="textareaLong" maxlength="2000" placeholder="Retour général, point fort, axe de travail ou consigne…"></textarea>
   <div class="followupActions"><span class="small" id="groupPlayerFollowupMessageStatus" role="status" aria-live="polite"></span><button type="button" class="ghost" id="saveGroupPlayerFollowupMessage">Enregistrer le message</button></div>
   <details class="coachMessageHistory">
    <summary>Historique des messages</summary>
    <div class="coachMessageHistoryList" id="groupPlayerFollowupHistory"><div class="small">Aucun message antérieur.</div></div>
   </details>
  </section>

  <section class="followupSection">
   <div class="followupSectionHead"><h3>Objectifs coach</h3><span class="small">Objectifs actifs maximum 3 par source (coach).</span></div>
   <div id="groupPlayerFollowupObjectivesList"><div class="small">Aucun objectif actif.</div></div>
   <div class="field" style="margin-top:10px">
    <label for="groupPlayerFollowupObjectiveNew">Ajouter un objectif</label>
    <textarea id="groupPlayerFollowupObjectiveNew" class="textareaCompact" maxlength="500" placeholder="Objectif de travail (max 500 caractères)"></textarea>
   </div>
   <div class="followupActions"><span class="small"></span><button type="button" class="ghost" id="groupPlayerFollowupObjectiveAdd">Ajouter l’objectif</button></div>
  </section>

  <section class="followupSection">
   <div class="followupSectionHead"><h3>Retour au joueur</h3><span class="small">Dernier échange de la conversation joueur–entraîneurs.</span></div>
   <div id="groupPlayerFollowupLastExchange" class="followupLastExchange"><div class="small">Aucun échange pour le moment.</div></div>
   <div class="followupActions"><span class="small"></span><button type="button" class="ghost" id="groupPlayerFollowupWriteFeedback">Écrire un retour</button></div>
  </section>

  <div class="authStatus" id="groupPlayerFollowupStatus" role="status" aria-live="polite"></div>
 </div>

 <div class="followupView hidden" id="groupPlayerFollowupPanelMessages">
  <div class="playerPortalConversation">
   <div class="playerPortalConversationHeader"><div><h3 style="margin:0;font-size:15px">Messages</h3><div class="small">Échanges avec ce joueur</div></div></div>
   <div class="playerPortalConversationList" id="groupPlayerFollowupConversationList"><div class="playerPortalConversationEmpty">Aucun message pour le moment.</div></div>
   <div class="playerPortalMessageComposer">
    <textarea id="groupPlayerFollowupConversationInput" class="textareaCompact" maxlength="2000" placeholder="Écrire un message…"></textarea>
    <div class="playerPortalMessageComposerActions"><span class="small" id="groupPlayerFollowupConversationStatus" role="status" aria-live="polite"></span><button type="button" class="primary" id="groupPlayerFollowupConversationSend">Envoyer</button></div>
   </div>
  </div>
 </div>

 <div class="followupView hidden" id="groupPlayerFollowupPanelAccess">

  <div class="field" style="margin-top:12px">
   <label for="groupPlayerFollowupRole">Poste préféré</label>
   <select id="groupPlayerFollowupRole">
    <option value="R">Rapproché (R)</option>
    <option value="A">Ailier (A)</option>
    <option value="P">Pointe (P)</option>
    <option value="AP">A ou P</option>
   </select>
  </div>
  <div class="field" style="margin-top:12px">
   <label for="groupPlayerFollowupStatsAccess">Statistiques d’entraînement</label>
   <select id="groupPlayerFollowupStatsAccess">
    <option value="personal">Statistiques personnelles uniquement</option>
    <option value="group">Classement d’entraînement du groupe · lecture seule</option>
   </select>
   <div class="small" style="margin-top:5px">Le réglage du groupe détermine si les présences et les résultats affichent les noms ou des pseudonymes.</div>
  </div>
  <div class="field" style="margin-top:12px">
   <label for="groupPlayerFollowupMatchStatsAccess" style="display:flex;gap:8px;align-items:flex-start">
    <input type="checkbox" id="groupPlayerFollowupMatchStatsAccess" style="margin-top:3px">
    <span>Statistiques de match du groupe · lecture seule</span>
   </label>
   <div class="small" style="margin-top:5px">Désactivé par défaut. Donne accès aux analyses de match du groupe, sans édition.</div>
  </div>
  <div class="historyItem" style="margin-top:12px">
   <div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
    <div>
     <strong>Accès joueur</strong>
     <div class="small" id="groupPlayerFollowupAccessStatus">—</div>
    </div>
    <button type="button" class="ghost hidden" id="groupPlayerFollowupUnlink">Délier l’accès</button>
   </div>
  </div>
  <div class="authStatus" id="groupPlayerFollowupAccessSaveStatus" role="status" aria-live="polite"></div>
  <div class="row" style="margin-top:14px">
   <button class="primary" style="flex:1" id="saveGroupPlayerFollowup">Enregistrer les droits</button>
  </div>
 </div>
</section>`,
  "playerPortalProfileView": `<div class="hidden" id="playerPortalProfileView">
   <div class="playerPortalHeader">
    <div><div class="analysisSubtle">Espace joueur</div><h2>Mon profil</h2><div class="small" id="playerPortalProfileSubtitle"></div></div>
   </div>
   <div class="playerPortalProfileGrid">
    <div class="playerPortalProfileCard">
     <h3>Préférence de poste</h3>
     <div class="field" id="playerPortalRoleField">
      <label>Mon poste préféré</label>
      <select id="playerPortalRole">
       <option value="R">Rapproché (R)</option>
       <option value="A">Ailier (A)</option>
       <option value="P">Pointe (P)</option>
       <option value="AP">A ou P</option>
      </select>
      <div class="small" id="playerPortalRoleStatus">Modifiable par le joueur.</div>
     </div>
    </div>
    <div class="playerPortalProfileCard" id="playerPortalAccountCard">
     <h3>Mon compte joueur</h3>
     <div class="accountText"><span class="small">Adresse de connexion</span><strong id="playerPortalAccountEmail"></strong></div>
     <div style="margin-top:12px"><button type="button" class="ghost" id="playerPortalChangePassword">Changer mon mot de passe</button> <button type="button" class="ghost" data-open-web-push>Notifications</button></div>
     <div class="playerPortalPrivacyNote">Ton espace n’affiche que tes données personnelles. Les résultats individuels des autres joueurs ne sont pas transmis à cette vue ; seuls les repères collectifs anonymisés sont utilisés.</div>
    </div>
   </div>
  </div>`,
  "statsHome": `<section class="panel hidden" id="statsHome">
   <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">
     <div><div class="row" style="gap:8px;align-items:center"><h2 id="statsTitle" style="font-size:20px">📊 Statistiques</h2><span class="statsReadOnlyBadge hidden" id="statsReadOnlyBadge">Lecture seule</span></div><div class="small" id="statsSubtitle">Centre d’analyse : entraînements, matchs, performance offensive et face-à-face</div></div>
    <div class="row" style="gap:8px">
      <button class="statsHelpBtn" id="statsHelpBtn" type="button" title="Aide sur les statistiques" aria-label="Aide sur les statistiques">?</button>
      <button class="ghost backNav" id="statsBackHome">← Accueil</button>
    </div>
   </div>

   <div class="field">
     <label>Groupe <span class="small" id="statsGroupHint">(utilisé pour entraînements, matchs et joueurs)</span></label>
    <select id="statsGroup"><option value="">— Choisir un groupe —</option></select>
   </div>

   <div id="groupStatsChoices" class="moduleGrid hidden">
    <button type="button" class="moduleCard hidden" id="groupStatsMatches" data-group-stats="matches">
     <strong>Statistiques de match du groupe</strong>
     <span>Analyse les matchs, les performances offensives et les face-à-face.</span>
    </button>
    <button type="button" class="moduleCard hidden" id="groupStatsTraining" data-group-stats="training">
     <strong>Statistiques d’entraînement du groupe</strong>
     <span>Consulte les résultats par exercice, les évolutions et les classements.</span>
    </button>
   </div>
   <div id="groupStatsDetails">
   <div class="statsDomainTabs">
    <button class="statsDomainTab active" data-stats-domain="training">Entraînements</button>
    <button class="statsDomainTab" data-stats-domain="matches">Matchs</button>
    <button class="statsDomainTab" data-stats-domain="impact">Performance offensive joueurs</button>
    <button class="statsDomainTab" data-stats-domain="reference">Référentiel offensif</button>
    <button class="statsDomainTab" id="openFaceToFaceFromStats" type="button">Face-à-face</button>
   </div>

   <div id="statsStatus" class="small" style="margin-bottom:10px"></div>

   <div id="statsTrainingDomain">
    <div class="statsTabs">
     <button class="statsTab active" data-stats-tab="group">Groupe</button>
     <button class="statsTab" data-stats-tab="player">Joueur</button>
     <button class="statsTab" data-stats-tab="exercise">Exercice</button>
     <button class="statsTab" data-stats-tab="leaderboards">Classements</button>
    </div>

    <div id="statsGroupView">
     <div class="statsMetrics" id="statsGroupMetrics"></div>
     <h3 style="font-size:16px;margin:12px 0 8px">Exercices les plus utilisés</h3>
     <div id="statsTopExercises"></div>
     <h3 style="font-size:16px;margin:16px 0 8px">Répartition par catégorie</h3>
     <div id="statsCategoryDistribution"></div>
    </div>

    <div id="statsPlayerView" class="hidden">
     <div class="row">
      <div class="field"><label>Joueur</label><select id="statsPlayer"><option value="">— Choisir —</option></select></div>
      <div class="field"><label>Exercice</label><select id="statsPlayerExercise"><option value="">— Choisir —</option></select></div>
     </div>
     <div class="statsMetrics" id="statsPlayerMetrics"></div>
     <div id="statsPlayerExerciseSummary"></div>
     <div id="statsPlayerEvolution"></div>
    </div>

    <div id="statsExerciseView" class="hidden">
     <div class="row">
      <div class="field"><label>Exercice</label><select id="statsExercise"><option value="">— Choisir —</option></select></div>
      <div class="field hidden" id="statsExerciseFocusWrap">
       <label>Focus</label>
       <select id="statsExerciseFocus"><option value="attaque">Attaque</option><option value="defense">Défense</option></select>
      </div>
     </div>
     <div class="statsMetrics" id="statsExerciseMetrics"></div>
     <div id="statsExerciseEvolution"></div>

     <div class="row" style="justify-content:space-between;align-items:center;margin:18px 0 8px">
      <h3 style="font-size:16px">Leaderboard</h3>
      <div class="row" style="gap:6px">
       <button class="ghost statsLeaderboardMode active" data-leader-mode="recent">Récent</button>
       <button class="ghost statsLeaderboardMode" data-leader-mode="global">Global</button>
      </div>
     </div>
     <div class="small" id="statsLeaderboardHint" style="margin-bottom:8px"></div>
     <div id="statsLeaderboard"></div>
    </div>

    <div id="statsLeaderboardsView" class="hidden">
     <div class="analysisBlock">
      <h3>Classements cumulés multi-exercices</h3>
      <div class="analysisSubtle">Cumul des réussites/tentatives sur plusieurs exercices et séances. Seuls les exercices à mesure « Réussites/Tentatives » sont compatibles.</div>
      <div class="row" style="flex-wrap:wrap;gap:12px;align-items:flex-end;margin-top:10px">
       <div class="field" style="min-width:260px;max-width:100%">
        <label>Exercices</label>
        <select id="statsLeaderboardExercises" multiple size="6"></select>
        <div class="small" style="margin-top:4px">Maintiens Ctrl/Cmd pour sélectionner plusieurs exercices.</div>
       </div>
       <div class="field">
        <label for="statsLeaderboardPeriod">Période</label>
        <select id="statsLeaderboardPeriod">
         <option value="all">Toutes les séances</option>
         <option value="range">Entre deux dates</option>
         <option value="sessions">Séances au choix</option>
        </select>
       </div>
       <div class="row hidden" id="statsLeaderboardDates" style="gap:8px">
        <div class="field" style="min-width:150px">
         <label for="statsLeaderboardStart">Début</label>
         <input type="date" id="statsLeaderboardStart" disabled>
        </div>
        <div class="field" style="min-width:150px">
         <label for="statsLeaderboardEnd">Fin</label>
         <input type="date" id="statsLeaderboardEnd" disabled>
        </div>
       </div>
       <div class="field" style="min-width:160px">
        <label>Seuil minimal de tentatives</label>
        <input type="number" id="statsLeaderboardMinAttempts" min="0" step="1" value="5">
       </div>
       <div id="statsLeaderboardSessionPicker" class="hidden" style="flex:1 1 100%;min-width:0" role="group" aria-label="Séances au choix">
        <div class="small" id="statsLeaderboardSessionCount" aria-live="polite"></div>
        <div class="statsMatchSelector" id="statsLeaderboardSessions"></div>
       </div>
       <div class="row" style="gap:6px;margin-top:8px">
        <button class="primary" id="statsLeaderboardCompute">Calculer le classement</button>
        <button class="ghost" id="statsLeaderboardClear">Effacer</button>
       </div>
      </div>
     </div>
     <div class="analysisBlock" style="margin-top:12px">
      <div id="statsLeaderboardSummary" class="small" style="margin-bottom:8px"></div>
      <div id="statsLeaderboardTable"></div>
     </div>
    </div>
   </div>

   <div id="statsMatchesDomain" class="hidden">
    <div class="analysisBlock">
     <h3>Statistiques de matchs</h3>
     <div class="analysisSubtle">Un match est analysé par défaut. Coche plusieurs matchs uniquement lorsque tu veux construire un cumul spécifique.</div>
     <div class="statsMatchSelectionBar">
      <div class="small" id="statsMatchSelectionStatus"></div>
      <div class="row" style="gap:6px">
       <button class="ghost" id="statsMatchLatest" type="button">Dernier match</button>
       <button class="ghost" id="statsMatchClear" type="button">Effacer la sélection</button>
      </div>
     </div>
     <div class="statsMatchFilterBar">
      <input id="statsMatchSearch" type="search" placeholder="Rechercher un match, adversaire, compétition…">
      <select id="statsMatchTypeFilter"><option value="">Toutes les compétitions</option></select>
     </div>
     <div id="statsMatchSelector" class="statsMatchSelector"></div>
     <div id="statsMatchSummary" style="margin-top:14px"></div>
    </div>
   </div>

   <div id="statsReferenceDomain" class="hidden">
    <div class="analysisBlock">
     <div class="row" style="justify-content:space-between;align-items:end;gap:10px">
      <div style="flex:1;min-width:260px">
       <h3>Référentiel offensif</h3>
       <div class="analysisSubtle">Les performances sont comparées à une version stable du référentiel. Ajouter de nouvelles données ne change rien tant qu’une nouvelle version n’est pas créée.</div>
       <div id="statsReferenceActiveMeta" style="margin-top:7px"></div>
      </div>
      <div class="row" style="align-items:end;gap:8px;flex-wrap:wrap">
       <button class="ghost" type="button" id="openQuickCollectionFromReference">⚡ Collecte rapide</button>
       <div class="field" style="max-width:190px">
        <label>Population</label>
        <select id="statsReferencePopulation"><option value="H">Hommes</option><option value="F">Femmes</option></select>
       </div>
      </div>
     </div>
     <div id="statsReferenceContent" style="margin-top:10px"></div>

     <div class="referenceManager hidden" id="statsReferenceManager">
      <div class="referenceManagerHeader">
       <div>
        <h3 style="margin-bottom:4px">Préparer la prochaine version</h3>
        <div class="analysisSubtle">Coche les matchs et collectes qui doivent contribuer. Modifier cette sélection ne change pas la référence active : il faut ensuite créer une nouvelle version.</div>
       </div>
       <button class="ghost" id="statsReferenceReloadSources" type="button">Actualiser</button>
      </div>
      <div id="statsReferenceSourceStatus" class="small" style="margin-top:9px"></div>
      <div id="statsReferenceSources" class="referenceSourceList"></div>
      <div class="referenceManagerActions">
       <button class="ghost" id="statsReferenceSaveSources" type="button">Enregistrer la sélection</button>
       <div class="field">
        <label>Nom de la nouvelle version</label>
        <input id="statsReferenceVersionLabel" placeholder="ex. Référence internationale · Mondial 2026 + CDE 2027">
       </div>
       <button class="primary" id="statsReferenceCreateVersion" type="button">Créer et activer cette version</button>
      </div>
      <div class="analysisSubtle" style="margin-top:8px">Les nouvelles prises de notes sont exclues par défaut. Tu choisis explicitement celles qui rejoignent la prochaine version.</div>
      <details class="referenceVersionHistory">
       <summary>Historique des versions</summary>
       <div id="statsReferenceVersions"></div>
      </details>
     </div>
    </div>
   </div>

   <div id="statsImpactDomain" class="hidden">
    <div class="analysisBlock">
     <div class="row" style="justify-content:space-between;align-items:end;gap:10px">
      <div>
       <h3>Performance offensive des joueurs</h3>
       <div class="analysisSubtle">Choisis un match, ou plusieurs matchs pour construire un cumul spécifique.</div>
      </div>
      <div class="field" style="max-width:190px">
       <label>Référentiel</label>
       <select id="statsImpactPopulation"><option value="H">Hommes</option><option value="F">Femmes</option></select>
      </div>
     </div>

     <div class="statsImpactViewTabs" id="statsImpactViewTabs" style="margin-top:12px">
      <button type="button" class="ghost active" data-impact-view="staff">Vue staff</button>
      <button type="button" class="ghost" data-impact-view="player">Vue joueur</button>
     </div>
     <div class="row hidden" id="statsImpactPlayerViewControl" style="gap:10px;align-items:end;margin-top:10px;flex-wrap:wrap">
      <div class="field" style="max-width:260px">
       <label>Joueur</label>
       <select id="statsImpactPlayerViewSelect"></select>
      </div>
      <div class="analysisSubtle" style="flex:1 1 320px">Vue partageable : aucun classement nominatif, uniquement des repères anonymisés du groupe.</div>
     </div>

     <div class="statsMatchSelectionBar">
      <div class="small" id="statsImpactMatchSelectionStatus"></div>
      <div class="row" style="gap:6px">
       <button class="ghost" id="statsImpactLatest" type="button">Dernier match</button>
       <button class="ghost" id="statsImpactClear" type="button">Effacer la sélection</button>
      </div>
     </div>
     <div class="statsMatchFilterBar">
      <input id="statsImpactMatchSearch" type="search" placeholder="Rechercher un match, adversaire, compétition…">
      <select id="statsImpactMatchTypeFilter"><option value="">Toutes les compétitions</option></select>
     </div>
     <div id="statsImpactMatchSelector" class="statsMatchSelector"></div>

     <div class="statsImpactScopeTabs" id="statsImpactScopeTabs">
      <button type="button" class="ghost active" data-impact-scope="all">Cumulé</button>
      <button type="button" class="ghost" data-impact-scope="center">Jeu au centre</button>
      <button type="button" class="ghost" data-impact-scope="restart">Remise en jeu</button>
     </div>
     <div class="row hidden" id="statsImpactRestartFilter" style="gap:10px;align-items:end;margin-top:10px;flex-wrap:wrap">
      <div class="field" style="max-width:260px">
       <label>Type de remise en jeu</label>
       <select id="statsImpactRestartLocation">
        <option value="all">Toutes les remises</option>
        <option value="center">Au centre</option>
        <option value="line">Sur ligne</option>
        <option value="corner">Sur coin</option>
       </select>
      </div>
     </div>
     <div class="row" id="statsImpactSortControls" style="gap:10px;align-items:end;margin-top:10px;flex-wrap:wrap">
      <div class="field" style="max-width:260px">
       <label>Trier par</label>
       <select id="statsImpactSortField">
        <option value="impact100">Performance /100</option>
        <option value="creation100">Création /100</option>
        <option value="safety100">Sécurité /100</option>
        <option value="pointRate">% points</option>
        <option value="faultRate">% fautes</option>
        <option value="total">N</option>
        <option value="name">Prénom</option>
       </select>
      </div>
      <div class="field" style="max-width:190px">
       <label>Ordre</label>
       <select id="statsImpactSortDirection">
        <option value="desc">Décroissant</option>
        <option value="asc">Croissant</option>
       </select>
      </div>
     </div>
     <div id="statsImpactContent" style="margin-top:14px"></div>
    </div>
   </div>
   </div>
 </section>`,
  "matchLibrary": `<section class="panel hidden" id="matchLibrary">
   <div class="row" style="justify-content:space-between;align-items:flex-start;gap:10px">
    <div style="min-width:0;flex:1 1 0">
     <h2 style="font-size:20px">Matchs</h2>
     <div class="small">Bibliothèque des matchs enregistrés : analyser, consulter, reprendre ou supprimer.</div>
    </div>
    <button class="ghost backNav" id="matchLibraryBack">← Accueil</button>
   </div>
   <details class="matchLibraryDetails" open>
    <summary>
     <span>Bibliothèque des matchs</span>
     <span class="matchLibraryChevron">⌄</span>
    </summary>
    <div class="matchLibraryDetailsBody">
     <div class="matchLibraryPrimaryActions">
      <button class="primary" id="libraryNewMatch">＋ Nouveau match</button>
      <button class="ghost" id="libraryGroupAnalysis">📊 Analyse groupée</button>
     </div>
     <div class="matchLibraryToolbar">
      <input id="matchLibrarySearch" placeholder="Rechercher un match…">
      <select id="matchLibraryGroup"><option value="">Tous les groupes</option></select>
      <select id="matchLibraryType"><option value="">Tous les types</option></select>
     </div>
     <div class="small" id="matchLibraryCount" style="margin-bottom:8px"></div>
     <div id="matchLibraryList"></div>
    </div>
   </details>
 </section>`,
  "matchMetaPopup": `<div class="popupBackdrop hidden" id="matchMetaPopup">
  <div class="sheet" style="max-width:720px">
   <div class="sheetTop">
    <div>
     <h2>Modifier les informations du match</h2>
     <div class="small">Ces changements modifient les informations générales du match, pas les actions déjà relevées.</div>
    </div>
    <button class="ghost" id="closeMatchMetaPopup" type="button">✕</button>
   </div>
   <div class="row" style="margin-top:12px">
    <div class="field"><label>Nom du match</label><input id="editMatchName"></div>
    <div class="field"><label>Date</label><input id="editMatchDate" type="text" inputmode="numeric" maxlength="10" placeholder="JJ/MM/AA" autocomplete="off"></div>
    <div class="field"><label>Type de match</label><select id="editMatchType"><option value="">— Aucun type —</option></select></div>
    <div class="field"><label>Sélection</label><select id="editMatchSelection"><option value="">Tout le groupe</option></select></div>
   </div>
   <div class="row" style="margin-top:10px">
    <div class="field"><label>Équipe adverse 1</label><input id="editMatchOpponent1"></div>
    <div class="field"><label>Équipe adverse 2</label><input id="editMatchOpponent2"></div>
   </div>
   <div style="margin-top:12px">
    <label>Mode de prise de notes</label>
    <div class="matchCaptureMode" id="editMatchCaptureMode">
     <button type="button" data-edit-capture-mode="live">🏟️ En direct</button>
     <button type="button" data-edit-capture-mode="video">🎥 Depuis une vidéo</button>
    </div>
   </div>
   <div class="field hidden" id="editMatchYoutubeWrap" style="margin-top:10px">
    <label>URL YouTube</label>
    <input id="editMatchYoutubeUrl" placeholder="https://www.youtube.com/watch?v=…">
   </div>
   <div class="row" style="justify-content:flex-end;margin-top:16px">
    <button class="primary" id="saveMatchMeta" type="button">Sauvegarder</button>
   </div>
  </div>
 </div>`,
  "matchAnalysisSelect": `<section class="panel hidden" id="matchAnalysisSelect">
   <div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:10px;gap:10px">
    <div>
      <h2 style="font-size:20px">Analyse groupée</h2>
      <div class="small">Sélectionne un type de match pour pré-sélectionner la compétition, puis ajuste librement les matchs inclus.</div>
    </div>
    <button class="ghost backNav" id="matchAnalysisSelectBack">← Matchs</button>
   </div>
   <div class="analysisSelectionToolbar">
    <div class="field"><label>Groupe</label><select id="groupAnalysisGroup"><option value="">Tous les groupes</option></select></div>
    <div class="field"><label>Type de match / compétition</label><select id="groupAnalysisType"><option value="">— Sélection manuelle —</option></select></div>
   </div>
   <div class="analysisSelectionActions">
    <button class="ghost" id="groupAnalysisSelectVisible">Tout sélectionner</button>
    <button class="ghost" id="groupAnalysisClear">Tout désélectionner</button>
   </div>
   <div class="small" id="groupAnalysisStatus" style="margin-bottom:8px"></div>
   <div id="groupAnalysisMatchList"></div>
   <div class="analysisSelectionFooter">
    <button class="primary" id="groupAnalysisRun" style="width:100%" disabled>Analyser la sélection</button>
   </div>
 </section>`,
  "matchReadOnly": `<section class="panel hidden" id="matchReadOnly">
   <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:12px">
    <div>
      <h2 style="font-size:20px" id="matchReadTitle">Match</h2>
      <div class="small" id="matchReadMeta"></div>
    </div>
    <button class="ghost backNav" id="matchReadBack">← Bibliothèque</button>
   </div>
   <div class="row" style="margin-bottom:12px">
    <button class="primary" id="matchReadResume">Reprendre la prise de notes</button>
    <button class="ghost" id="matchReadDelete">Supprimer</button>
   </div>
   <div class="historyItem" style="margin-bottom:12px">
     <div class="small">Joueurs du match</div>
     <div id="matchReadPlayers" style="margin-top:5px"></div>
   </div>
   <h3 style="font-size:17px;margin-bottom:8px">Retranscription</h3>
   <div class="matchReadTimeline" id="matchReadTimeline"></div>
 </section>`,
  "matchAnalysis": `<section class="panel hidden" id="matchAnalysis">
   <div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:10px;gap:10px">
    <div style="min-width:0">
      <h2 style="font-size:20px" id="matchAnalysisTitle">Analyse du match</h2>
      <div class="small" id="matchAnalysisMeta"></div>
    </div>
    <button class="ghost backNav" id="matchAnalysisBack">← Bibliothèque</button>
   </div>

   <div class="analysisScopeNote" id="matchAnalysisScope">
    Analyse calculée à partir des actions enregistrées pour ce match. Le moteur est prévu pour accepter plusieurs matchs lors de l’ajout de l’agrégation par compétition.
   </div>

   <div class="matchAnalysisTabs">
    <button class="ghost active" data-analysis-tab="summary">Résumé</button>
    <button class="ghost" data-analysis-tab="players">Joueurs</button>
    <button class="ghost" data-analysis-tab="zones">Zones & contextes</button>
   </div>

   <div id="analysisSummaryTab" class="matchAnalysisSection">
    <div class="analysisBlock">
      <h3>Cumul contre les deux adversaires</h3>
      <div id="analysisCombinedMetrics"></div>
    </div>
    <div class="analysisBlock">
      <h3>Par équipe adverse</h3>
      <div id="analysisOpponentMetrics"></div>
    </div>
    <div class="analysisBlock">
      <h3>Évolution par période</h3>
      <div class="analysisLegend"><span>Taux de point marqué</span><span class="defense">Taux d’attaque de l’adversaire</span><span class="attackFault">Taux de faute d’attaque</span></div>
      <div class="analysisPeriodChart" id="analysisPeriodChart"></div>
    </div>
    <div class="analysisBlock">
      <h3>Détail par période</h3>
      <div class="analysisTableWrap"><table class="analysisTable" id="analysisPeriodTable"></table></div>
    </div>
   </div>

   <div id="analysisPlayersTab" class="matchAnalysisSection hidden">
    <div class="analysisSubtle" style="margin-bottom:9px">
      Les actions collectives ou non attribuées restent séparées. En défense, une action attribuée à plusieurs joueurs compte comme une participation pour chacun, sans fractionnement.
    </div>
    <div class="analysisBlock">
      <div class="row" style="justify-content:space-between;align-items:end;gap:10px">
        <div>
          <h3 style="margin-bottom:4px">Référentiel offensif</h3>
          <div class="analysisSubtle">Calculé automatiquement à partir des collectes rapides et des issues attaque/défense des matchs détaillés.</div>
        </div>
        <div class="field" style="max-width:190px">
          <label>Population</label>
          <select id="analysisPopulation">
            <option value="H">Hommes</option>
            <option value="F">Femmes</option>
          </select>
        </div>
      </div>
      <div id="analysisOffensiveReference" style="margin-top:10px"></div>
    </div>
    <div id="analysisPlayersByOpponent"></div>
   </div>

   <div id="analysisZonesTab" class="matchAnalysisSection hidden">
    <div class="analysisBlock">
      <h3>Contextes de jeu · Global</h3>
      <div class="analysisContextGrid" id="analysisContexts"></div>
    </div>
    <div class="analysisBlock">
      <h3>Contextes de jeu · Par période</h3>
      <div id="analysisContextsByPeriod"></div>
    </div>
    <div class="analysisBlock">
      <h3>Zones de défense</h3>
      <div class="analysisSubtle" style="margin-bottom:7px">R et RE sont regroupés. EE regroupe également A1, P, A2 et les anciennes zones E1/E2/E3.</div>
      <div class="analysisTableWrap"><table class="analysisTable" id="analysisDefenseZonesTable"></table></div>
    </div>
    <div class="analysisBlock">
      <h3>Remise en jeu</h3>
      <div class="analysisSubtle" style="margin-bottom:7px">Lecture globale puis détail selon la position de remise en jeu.</div>
      <div class="analysisTableWrap"><table class="analysisTable" id="analysisRestartTable"></table></div>
    </div>
   </div>

 </section>`,
  "live": `<div id="live" class="hidden">

  <section class="panel matchVideoPanel hidden" id="matchVideoPanel">
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
      <div><h2 style="font-size:18px">🎥 Analyse vidéo</h2><div class="small" id="matchVideoMeta">Position enregistrée automatiquement à chaque action · sur ordinateur, fais glisser la séparation pour ajuster la largeur.</div></div>
      <button class="ghost" id="matchVideoOpenYoutube" type="button">Ouvrir sur YouTube</button>
    </div>
    <div class="matchVideoSticky">
      <div class="matchVideoWrap"><div id="matchVideoPlayer"></div></div>
      <div class="matchVideoTransport">
        <button class="ghost" id="matchVideoBack5" type="button">−5 s</button>
        <button class="ghost" id="matchVideoTogglePlay" type="button">▶ / ⏸</button>
        <button class="ghost" id="matchVideoForward5" type="button">+5 s</button>
      </div>
      <details class="matchVideoSpeed" id="matchVideoSpeedDetails" open>
        <summary>Vitesse <span aria-hidden="true">▾</span></summary>
        <div class="matchVideoSpeedRow">
          <button class="matchVideoSpeedBtn" data-speed="1" type="button">1×</button>
          <button class="matchVideoSpeedBtn" data-speed="1.25" type="button">1,25×</button>
          <button class="matchVideoSpeedBtn active" data-speed="1.5" type="button">1,5×</button>
          <button class="matchVideoSpeedBtn" data-speed="2" type="button">2×</button>
        </div>
        <div class="small" id="matchVideoSpeedStatus" style="padding:0 8px 8px"></div>
      </details>
    </div>
  </section>

  <div id="videoDesktopResizer" class="videoDesktopResizer hidden" role="separator"
       aria-orientation="vertical" aria-label="Redimensionner la zone vidéo" tabindex="0"></div>

  <details class="panel periodSettingsPanel" id="periodSettingsPanel" open>
   <summary><span>Paramètres de période</span><span class="livePlayersChevron" aria-hidden="true">⌄</span></summary>
   <div class="periodSettingsBody">
    <div class="periodSettingsSection">
     <div class="row">
      <div class="field">
       <label>Position vidéo</label>
       <input id="videoPosition" placeholder="ex. 12:43">
       <div class="small" id="videoPositionHint" style="margin-top:5px">Facultatif en mode direct.</div>
      </div>
      <div class="field">
       <label>Période</label>
       <select id="period"><option>P1</option><option>P2</option><option>P3</option><option>P4</option><option>P5</option><option>P6</option><option>P7</option><option>P8</option><option>P9</option><option>P10</option></select>
      </div>
     </div>
     <div class="note periodSettingsInlineNote" id="videoPositionNote">En mode direct, tu peux laisser la position vidéo vide et ne la renseigner que pour certaines actions utiles à retrouver.</div>
    </div>

    <details class="livePlayersDetails periodSettingsInner">
     <summary><span>Joueurs en jeu</span><span class="livePlayersChevron" aria-hidden="true">⌄</span></summary>
     <div class="livePlayersDetailsBody">
      <div class="row" style="justify-content:flex-end;margin-bottom:9px"><button class="ghost" id="editPlayers">Modifier</button></div>
      <div class="players" id="activePlayers"></div>
     </div>
    </details>

    <section class="periodSettingsSection" id="defenseRolesPanel">
     <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
      <div>
       <h2 style="font-size:18px;margin:0">Organisation défensive au centre</h2>
       <div class="small">Mémorisée pour la période sélectionnée</div>
      </div>
     </div>
     <div class="defenseRoleGrid">
      <div class="field"><label>R</label><select id="defRoleR"></select></div>
      <div class="field"><label>A1 · Ailier 1</label><select id="defRoleA1"></select></div>
      <div class="field"><label>P · Pointe</label><select id="defRoleP"></select></div>
      <div class="field"><label>A2 · Ailier 2</label><select id="defRoleA2"></select></div>
     </div>
     <div class="small defenseRoleHint" id="defenseRoleHint">Prérempli selon les postes habituels du groupe · modifiable à tout moment.</div>
    </section>
   </div>
  </details>

  <section class="panel hidden" id="playerEditor">
   <h2 style="font-size:18px;margin-bottom:9px">Joueurs en jeu</h2>
   <div class="players" id="allPlayers"></div>
   <button class="primary" style="width:100%;margin-top:9px" id="closeEditor">Terminé</button>
  </section>

  <section class="panel actionCapturePanel">
   <div class="actionCaptureHeader">
    <h2 style="font-size:18px;margin:0">Choisir l’action</h2>
    <div class="actionOpponentPicker">
     <span class="small">Adversaire</span>
     <div class="actionOpponentOptions" id="actionOpponentOptions"></div>
    </div>
   </div>

   <div class="actionColumns">
    <div class="actionColumn">
     <div class="actionColumnTitle">Attaque</div>

     <div class="small" style="margin-bottom:7px">Jeu au centre</div>
     <div class="tabs" style="grid-template-columns:1fr;margin-bottom:12px">
      <button class="entryAction" data-family="centre" data-actiontype="Attaque">ATTAQUE AU CENTRE</button>
     </div>

     <div class="small" style="margin-bottom:7px">Remise en jeu</div>
     <div class="quickRestartGrid" style="margin-bottom:12px">
      <button class="entryAction" data-family="remise" data-actiontype="Attaque" data-restart="centre">ATTAQUE<br>REMISE CENTRE</button>
      <button class="entryAction" data-family="remise" data-actiontype="Attaque" data-restart="ligne">ATTAQUE<br>REMISE LIGNE</button>
      <button class="entryAction" data-family="remise" data-actiontype="Attaque" data-restart="coin">ATTAQUE<br>REMISE COIN</button>
     </div>

     <div class="small" style="margin-bottom:7px">Gel</div>
     <div class="tabs" style="grid-template-columns:1fr;margin-bottom:12px">
      <button class="entryAction" data-family="gel" data-actiontype="Attaque">ATTAQUE GEL</button>
     </div>
    </div>

    <div class="actionColumn">
     <div class="actionColumnTitle">Défense</div>

     <div class="small" style="margin-bottom:7px">Jeu au centre</div>
     <div class="tabs" style="grid-template-columns:1fr;margin-bottom:12px">
      <button class="entryAction" data-family="centre" data-actiontype="Défense">DÉFENSE AU CENTRE</button>
     </div>
<div class="small" style="margin-bottom:7px">Remise en jeu</div>
     <div class="quickRestartGrid" style="margin-bottom:12px">
      <button class="entryAction" data-family="remise" data-actiontype="Défense" data-restart="centre">DÉFENSE<br>REMISE CENTRE</button>
      <button class="entryAction" data-family="remise" data-actiontype="Défense" data-restart="ligne">DÉFENSE<br>REMISE LIGNE</button>
      <button class="entryAction" data-family="remise" data-actiontype="Défense" data-restart="coin">DÉFENSE<br>REMISE COIN</button>
     </div>

     <div class="small" style="margin-bottom:7px">Gel</div>
     <div class="tabs" style="grid-template-columns:1fr;margin-bottom:12px">
      <button class="entryAction" data-family="gel" data-actiontype="Défense">DÉFENSE GEL</button>
     </div>
    </div>
   </div>

   <div id="quickOutcomePanel" class="quickOutcomePanel hidden">
    <div class="quickOutcomeTitle" id="quickOutcomeTitle">Issue</div>
    <div class="quickOutcomeGrid" id="quickOutcomeGrid"></div>
   </div>

<div class="actionDetailPanel hidden" id="popup">
 <div class="sheet">
   <div class="sheetTop actionDetailHeader">
    <div class="actionDetailTitle">
     <h2 id="popupTitle">Action</h2>
     <div class="meta" id="popupMeta"></div>
    </div>

   </div>

   <div class="step hidden" id="restartLocationStep">
    <h3>Position de la remise en jeu</h3>
    <div class="options" id="restartLocationOptions">
      <button data-restart="centre">CENTRE</button>
      <button data-restart="ligne">LIGNE</button>
      <button data-restart="coin">COIN</button>
    </div>
   </div>

   <div class="actionDetailZoneMoveRow">
    <div class="step hidden" id="zoneStep">
     <h3>Zone — facultatif</h3>
     <div class="options" id="zoneOptions">
       <button data-zone="">NON PRÉCISÉE</button>
       <button data-zone="RE">RE</button>
       <button data-zone="EE">EE</button>
     </div>
    </div>
    <div class="step hidden" id="moveStep">
     <h3>Déplacement — facultatif</h3>
     <div class="options" id="moveOptions">
       <button data-move="">NON DÉFINI</button>
       <button data-move="Non">SANS DÉPLACEMENT</button>
       <button data-move="Oui">AVEC DÉPLACEMENT</button>
     </div>
    </div>
    <div class="step hidden" id="whoStep">
     <h3 id="whoTitle">Attribution — facultatif</h3>
     <div class="options" id="whoOptions"></div>
    </div>
   </div>

   <div class="centerDefenseArena">
   <div class="step hidden" id="centerDefenseMapStep">
    <div class="small centerDefenseGestureHint"><span id="centerGestureHintText"></span></div>

    <div class="centerDefenseRoleEditor">
      <div class="centerDefenseRoleEditorGrid">
        <div><label>R</label><select id="popupDefRoleR"></select></div>
        <div><label>A1</label><select id="popupDefRoleA1"></select></div>
        <div><label>P</label><select id="popupDefRoleP"></select></div>
        <div><label>A2</label><select id="popupDefRoleA2"></select></div>
      </div>
    </div>

    <div class="centerDefenseMapWrap">
      <svg class="centerDefenseMap" id="centerDefenseMap" viewBox="0 0 800 500" role="img" aria-label="Schéma des zones de défense au centre">
        <polygon class="sector" data-sector="R" data-zone="R" data-roles="R" points="400,270 400,480 20,480 20,295"></polygon>
        <polygon class="sector" data-sector="RE-left" data-zone="RE" data-roles="R,A1" points="400,270 20,295 20,20 110,20"></polygon>
        <polygon class="sector" data-sector="A1" data-zone="A1" data-roles="A1" points="400,270 110,20 280,20"></polygon>
        <polygon class="sector" data-sector="EE-top" data-zone="EE" data-roles="A1,P" points="400,270 280,20 650,20"></polygon>
        <polygon class="sector" data-sector="P" data-zone="P" data-roles="P" points="400,270 650,20 780,20 780,50"></polygon>
        <polygon class="sector" data-sector="EE-right" data-zone="EE" data-roles="P,A2" points="400,270 780,50 780,350"></polygon>
        <polygon class="sector" data-sector="A2" data-zone="A2" data-roles="A2" points="400,270 780,350 780,455"></polygon>
        <polygon class="sector" data-sector="RE-bottom" data-zone="RE" data-roles="R,A2" points="400,270 780,455 780,480 400,480"></polygon>

        <circle class="ball" cx="400" cy="270" r="39"></circle>
        <text class="ballText" x="400" y="277" text-anchor="middle">Ballon</text>

        <text class="roleText" id="centerMapRoleR" x="345" y="335" text-anchor="end">R</text>
        <text class="roleText" id="centerMapRoleA1" x="305" y="155" text-anchor="middle">A1</text>
        <text class="roleText" id="centerMapRoleP" x="545" y="165" text-anchor="middle">P</text>
        <text class="roleText" id="centerMapRoleA2" x="560" y="315" text-anchor="middle">A2</text>
      </svg>
    </div>
   </div>


   <div class="step" id="resultStep">
    <h3>Issue de l’action</h3>
    <div class="options" id="resultOptions"></div>
   </div>


   </div>
   <div class="row popupActionBar actionDetailSaveBar" style="margin-top:14px">
    <div class="field popupPeriodField actionDetailPeriod">
     <label>Période</label>
     <select id="popupPeriod"><option>P1</option><option>P2</option><option>P3</option><option>P4</option><option>P5</option><option>P6</option><option>P7</option><option>P8</option><option>P9</option><option>P10</option></select>
    </div>
    <button class="primary" style="flex:1" id="savePopup">Sauvegarder</button>
   </div>
 </div>
</div>


<div class="actionDetailPanel hidden" id="faultPopup">
 <div class="sheet">
   <div class="sheetTop actionDetailHeader">
    <div class="actionDetailTitle">
     <h2>Faute</h2>
     <div class="meta" id="faultMeta"></div>
    </div>

   </div>
   <div class="step">
    <h3>Type de faute</h3>
    <div class="faultgrid" id="faultTypes">
      <button data-fault="Faute d'appellation">FAUTE D’APPELLATION</button>
      <button data-fault="Manque un contact">MANQUE UN CONTACT</button>
      <button data-fault="Pente descendante">PENTE DESCENDANTE</button>
      <button data-fault="Extérieur">EXTÉRIEUR</button>
      <button data-fault="Offensive illégale">OFFENSIVE ILLÉGALE</button>
      <button data-fault="Déplacement illégal du ballon">DÉPLACEMENT ILLÉGAL DU BALLON</button>
      <button data-fault="Faute de temps">FAUTE DE TEMPS</button>
    </div>
   </div>
   <div class="step">
    <h3>Attribution — facultatif</h3>
    <div class="options" id="faultWhoOptions"></div>
   </div>
   <div class="row actionDetailSaveBar" style="margin-top:14px">
    <div class="field popupPeriodField actionDetailPeriod">
     <label>Période</label>
     <select id="faultPeriod"><option>P1</option><option>P2</option><option>P3</option><option>P4</option><option>P5</option><option>P6</option><option>P7</option><option>P8</option><option>P9</option><option>P10</option></select>
    </div>
    <button class="primary" style="flex:1" id="saveFault">Sauvegarder</button>
   </div>
 </div>
</div>


  </section>

  <section class="panel">
   <div class="last">
    <div><div class="small">Dernière action</div><strong id="last">Aucune</strong></div>
    <div class="row">
     <button class="ghost" id="editLast">Modifier</button>
     <button class="ghost" id="undo">↶ Annuler</button>
    </div>
   </div>
  </section>

  <section class="panel">
   <h2 style="font-size:18px;margin-bottom:9px">Chronologie</h2>
   <div class="timeline" id="timeline"></div>
  </section>
 </div>`,
  "webPushSettings": `<dialog id="webPushDialog" class="webPushDialog" aria-labelledby="webPushTitle">
   <h2 id="webPushTitle">Notifications</h2>
   <p role="status" aria-live="polite"></p>
   <div class="row">
    <button type="button" class="primary" data-push-action="enable">Activer sur cet appareil</button>
    <button type="button" class="ghost" data-push-action="disable">Désactiver</button>
    <button type="button" class="ghost" data-push-action="test">Envoyer un test</button>
   </div>
   <fieldset class="webPushCategories">
    <legend>Catégories pour mon compte</legend>
    <label><input type="checkbox" name="videos"> Vidéos et annotations</label>
    <label><input type="checkbox" name="messages"> Messages</label>
    <label><input type="checkbox" name="training"> Collectes d’entraînement</label>
   </fieldset>
   <form method="dialog" class="row">
    <button type="button" class="primary" data-push-action="save">Enregistrer les catégories</button>
    <button type="submit" class="ghost">Fermer</button>
   </form>
  </dialog>`,
  "profilePopup": `<div class="popupBackdrop hidden" id="profilePopup">
 <div class="sheet">
  <div class="sheetTop">
   <div>
    <h2>Mon profil</h2>
    <div class="meta">Ce prénom est visible par les autres entraîneurs de tes groupes.</div>
   </div>
   <button class="closePopup" id="closeProfilePopup" aria-label="Fermer">×</button>
  </div>
  <div class="field"><label>Prénom</label><input id="profileFirstName" autocomplete="given-name" placeholder="ex. Tuong-Huy"></div>
  <div class="authStatus" id="profileStatus"></div>
  <button class="ghost" type="button" id="openChangePassword" style="width:100%;margin-top:12px">Changer mon mot de passe</button>
  <button class="ghost" type="button" data-open-web-push>Notifications</button>
  <div class="row" style="margin-top:14px">
   <button class="ghost" style="flex:1" id="cancelProfile">Annuler</button>
   <button class="primary" style="flex:2" id="saveProfile">Enregistrer</button>
  </div>
 </div>
</div>`,
  "signupPopup": `<div class="popupBackdrop hidden" id="signupPopup">
 <div class="sheet" style="max-width:560px">
   <div class="sheetTop">
    <div>
     <h2>Créer mon compte</h2>
     <div class="meta">Choisis l’adresse e-mail et le mot de passe de ton compte Kinball Coach.</div>
    </div>
    <button class="closePopup" id="closeSignupPopup" aria-label="Fermer">×</button>
   </div>
   <div class="field" style="margin-bottom:12px">
    <label>Prénom</label>
    <input id="signupFirstName" autocomplete="given-name" placeholder="ex. Tuong-Huy">
   </div>
   <div class="field" style="margin-bottom:12px">
    <label>Email</label>
    <input id="signupEmail" type="email" autocomplete="email" placeholder="vous@exemple.fr">
   </div>
   <div class="field">
    <label>Mot de passe</label>
    <input id="signupPassword" type="password" autocomplete="new-password" placeholder="Choisissez un mot de passe">
   </div>
   <div class="authStatus" id="signupStatus"></div>
   <div class="row" style="margin-top:14px">
    <button class="ghost" style="flex:1" id="cancelSignup">Annuler</button>
    <button class="primary" style="flex:2" id="confirmSignup">Créer mon compte</button>
   </div>
 </div>
</div>`,
  "forgotPasswordPopup": `<div class="popupBackdrop hidden" id="forgotPasswordPopup">
 <div class="sheet" style="max-width:520px">
  <div class="sheetTop">
   <div>
    <h2>Mot de passe oublié</h2>
    <div class="meta">Nous t’enverrons un lien pour choisir un nouveau mot de passe.</div>
   </div>
   <button class="closePopup" id="closeForgotPasswordPopup" aria-label="Fermer">×</button>
  </div>
  <div class="field">
   <label>Email</label>
   <input id="forgotPasswordEmail" type="email" autocomplete="email" placeholder="vous@exemple.fr">
  </div>
  <div class="authStatus" id="forgotPasswordStatus"></div>
  <div class="row" style="margin-top:14px">
   <button class="ghost" style="flex:1" id="cancelForgotPassword">Annuler</button>
   <button class="primary" style="flex:2" id="sendResetPassword">Envoyer le lien</button>
  </div>
 </div>
</div>`,
  "resetPasswordPopup": `<div class="popupBackdrop hidden" id="resetPasswordPopup">
 <div class="sheet" style="max-width:520px">
  <div class="sheetTop">
   <div>
    <h2>Nouveau mot de passe</h2>
    <div class="meta" id="resetPasswordMeta">Choisis le nouveau mot de passe de ton compte.</div>
   </div>
   <button class="closePopup" id="closeResetPasswordPopup" aria-label="Fermer">×</button>
  </div>
  <div class="field" style="margin-bottom:12px">
   <label>Nouveau mot de passe</label>
   <input id="newPassword" type="password" autocomplete="new-password" placeholder="Nouveau mot de passe">
  </div>
  <div class="field">
   <label>Confirmer le nouveau mot de passe</label>
   <input id="confirmNewPassword" type="password" autocomplete="new-password" placeholder="Confirme le mot de passe">
  </div>
  <div class="authStatus" id="resetPasswordStatus"></div>
  <div class="row" style="margin-top:14px">
   <button class="ghost" style="flex:1" id="cancelResetPassword">Annuler</button>
   <button class="primary" style="flex:2" id="saveNewPassword">Enregistrer</button>
  </div>
 </div>
</div>`,
  "playerClaimConfirmPopup": `<div class="popupBackdrop hidden" id="playerClaimConfirmPopup">
 <div class="sheet" style="max-width:560px" role="dialog" aria-modal="true" aria-labelledby="playerClaimTitle">
  <div class="sheetTop">
   <div>
    <h2 id="playerClaimTitle">Confirmer l’association</h2>
    <div class="meta">Vérifie que ce compte est bien associé au bon joueur avant de valider.</div>
   </div>
   <button class="closePopup" id="closePlayerClaimConfirm" aria-label="Fermer">×</button>
  </div>
  <div id="playerClaimSummary"></div>
  <div class="warning hidden" id="playerClaimWarning"></div>
  <div class="authStatus" id="playerClaimStatus" role="status" aria-live="polite"></div>
  <div class="row" style="margin-top:14px">
   <button class="ghost" style="flex:1" type="button" id="cancelPlayerClaim">Retour</button>
   <button class="primary" style="flex:2" type="button" id="confirmPlayerClaim">Confirmer l’association</button>
  </div>
 </div>
</div>`,
  "trainingUnsavedPopup": `<div class="popupBackdrop hidden" id="trainingUnsavedPopup">
 <div class="sheet" style="max-width:520px" role="dialog" aria-modal="true" aria-labelledby="trainingUnsavedTitle" aria-describedby="trainingUnsavedHint">
  <div class="sheetTop">
   <div>
    <h2 id="trainingUnsavedTitle">Modifications non enregistrées</h2>
     <div class="meta" id="trainingUnsavedHint">Cette séance contient des changements qui ne sont pas encore enregistrés sur le cloud. Tu peux quitter en conservant le brouillon sur cet appareil.</div>
   </div>
   <button class="closePopup" id="closeTrainingUnsaved" aria-label="Fermer">×</button>
  </div>
   <div class="row trainingUnsavedActions" style="margin-top:16px">
    <button class="primary" style="flex:1" type="button" id="trainingUnsavedStay">Rester sur la séance</button>
    <button class="ghost" style="flex:1" type="button" id="trainingUnsavedKeep">Quitter, garder le brouillon</button>
    <button class="ghost dangerAction" style="flex:1" type="button" id="trainingUnsavedDiscard">Abandonner le brouillon</button>
   </div>
 </div>
</div>`,
  "statsHelpBackdrop": `<div class="statsHelpBackdrop hidden" id="statsHelpBackdrop">
  <div class="statsHelpModal" role="dialog" aria-modal="true" aria-labelledby="statsHelpTitle">
    <div class="statsHelpModalHeader">
      <div>
        <h2 id="statsHelpTitle" style="font-size:20px">Comprendre les statistiques</h2>
        <div class="small">Définitions utilisées dans Matchs, Référentiel offensif, 1v1 et Performance offensive.</div>
      </div>
      <button class="ghost statsHelpClose" id="statsHelpClose" type="button" aria-label="Fermer">×</button>
    </div>

    <div class="statsHelpGrid">
      <div class="statsHelpItem"><strong>N / Att.</strong>Nombre d’attaques exploitables dans le calcul. Plus N est grand, plus l’indicateur est stable.</div>
      <div class="statsHelpItem"><strong>Pts</strong>Nombre de points réellement marqués sur les attaques observées.</div>
      <div class="statsHelpItem"><strong>Pts att.</strong>Nombre de points attendus d’après le référentiel empirique, compte tenu du contexte de chaque attaque.</div>
      <div class="statsHelpItem"><strong>Fautes</strong>Nombre de fautes d’attaque réellement commises.</div>
      <div class="statsHelpItem"><strong>Fautes att.</strong>Nombre de fautes attendues d’après le référentiel empirique dans les mêmes contextes.</div>
      <div class="statsHelpItem"><strong>% point</strong>Proportion d’attaques qui se terminent par un point marqué.<div class="statsHelpFormula">% point = points / attaques</div></div>
      <div class="statsHelpItem"><strong>% faute</strong>Proportion d’attaques qui se terminent par une faute d’attaque.<div class="statsHelpFormula">% faute = fautes / attaques</div></div>
      <div class="statsHelpItem"><strong>Réf.</strong>Valeur moyenne observée dans le référentiel empirique Hommes ou Femmes pour le même contexte de départ.</div>
      <div class="statsHelpItem"><strong>Δ point</strong>Écart entre notre taux de point et le taux de point de référence.<div class="statsHelpFormula">Δ point = % point observé − % point référence</div></div>
      <div class="statsHelpItem"><strong>Δ faute</strong>Écart entre notre taux de faute et le taux de faute de référence. Un Δ faute positif signifie plus de fautes que la moyenne.<div class="statsHelpFormula">Δ faute = % faute observé − % faute référence</div></div>
      <div class="statsHelpItem"><strong>μ</strong>Valeur offensive moyenne d’une attaque. Un point vaut +1, un ballon défendu 0 et une faute −1.<div class="statsHelpFormula">μ = P(point) − P(faute)</div></div>
      <div class="statsHelpItem"><strong>μ réf.</strong>Valeur offensive moyenne attendue dans le référentiel pour le même contexte.</div>
      <div class="statsHelpItem"><strong>Δ μ</strong>Écart entre la valeur offensive observée et la valeur de référence.<div class="statsHelpFormula">Δ μ = μ observé − μ référence</div></div>
      <div class="statsHelpItem"><strong>Valeur réelle</strong>Somme de la valeur de toutes les attaques : +1 par point, 0 par ballon défendu, −1 par faute.</div>
      <div class="statsHelpItem"><strong>Valeur attendue</strong>Somme des valeurs moyennes μ attendues pour chacun des contextes dans lesquels les attaques ont été réalisées.</div>
      <div class="statsHelpItem"><strong>Création /100</strong>Surplus ou déficit de points marqués par rapport au référentiel, ramené à 100 attaques.<div class="statsHelpFormula">Création /100 = 100 × (points − points attendus) / N</div></div>
      <div class="statsHelpItem"><strong>Sécurité /100</strong>Fautes évitées par rapport au référentiel, ramenées à 100 attaques. Une valeur positive signifie moins de fautes que prévu.<div class="statsHelpFormula">Sécurité /100 = 100 × (fautes attendues − fautes) / N</div></div>
      <div class="statsHelpItem"><strong>Performance offensive</strong>Somme de la création et de la sécurité offensives dans les mêmes contextes.<div class="statsHelpFormula">Performance = Création + Sécurité</div></div>
      <div class="statsHelpItem"><strong>Performance /100</strong>Score offensif global ramené à 100 attaques.<div class="statsHelpFormula">Performance /100 = Création /100 + Sécurité /100</div></div>
      <div class="statsHelpItem"><strong>Fiabilité de l’échantillon</strong>N &lt; 5 : score /100 masqué. De 5 à 15 : score affiché avec avertissement. Au-delà de 15 : affichage normal.</div>
      <div class="statsHelpItem"><strong>Jeu courant · centre</strong>Attaque réalisée en jeu courant depuis le centre.</div>
      <div class="statsHelpItem"><strong>Remise · centre / ligne / coin</strong>Le terme indique la position de départ de la remise en jeu, et non la direction de la frappe.</div>
      <div class="statsHelpItem"><strong>1v1 par pays</strong>Les attaques sont regroupées selon le pays explicitement attaqué. Les actions sans pays renseigné sont exclues de cette comparaison.</div>
      <div class="statsHelpItem"><strong>Performance offensive adverse</strong>Reconstituée à partir de nos actions défensives : ballon défendu = attaque adverse défendue ; échappé ou défensive illégale de notre part = point adverse ; faute de l’adversaire = faute d’attaque adverse.</div>
      <div class="statsHelpItem"><strong>Référentiel H / F</strong>Les moyennes Hommes et Femmes sont calculées séparément à partir de Quick Collection et des matchs détaillés exploitables.</div>
    </div>
  </div>
</div>`
 });
 for(const placeholder of document.querySelectorAll('template[data-kc-component]')){
   const name=placeholder.dataset.kcComponent;
   if(!Object.hasOwn(components,name))throw new Error('Unknown shared component: '+name);
   const template=document.createElement('template');
   template.innerHTML=components[name];
   placeholder.replaceWith(template.content);
 }
})();

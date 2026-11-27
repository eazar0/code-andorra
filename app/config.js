// Réglages de l'application. Modifier une valeur puis recharger la page.
window.CONFIG = {
  // Format de l'examen officiel (confirmé par l'auto-école le 2026-11-26).
  exam: {
    questions: 40,   // nombre de questions
    passMark: 35,    // bonnes réponses nécessaires pour être « Apte »
    minutes: 45,     // durée
  },

  // Nouvelles questions par jour par défaut, et choix proposés dans Paramètres.
  // 'auto' : réparties sur les jours restants avant l'examen. 'unlimited' : sans limite.
  newPerDay: 40,
  newPerDayChoices: [20, 40, 100, 200, 'auto', 'unlimited'],

  // Questions par série par défaut, et choix proposés. 'unlimited' : série continue.
  sessionSize: 20,
  sessionSizeChoices: [10, 20, 40, 'unlimited'],

  // Une série continue charge les questions par paquets de cette taille.
  unlimitedChunk: 20,

  // Reprise des erreurs dans la série : une question ratée revient `relearnGap` questions
  // plus loin, au plus `relearnMax` fois par série.
  relearnGap: 5,
  relearnMax: 3,

  // Répétition espacée FSRS-6 (py-fsrs 6.3.3, paramètres par défaut).
  fsrs: {
    w: [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
        1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542],
    desiredRetention: 0.9, // probabilité de se souvenir visée au moment de chaque révision
    maxInterval: 36500,    // jours
  },

  // Une question est « maîtrisée » quand sa stabilité FSRS atteint ce nombre de jours.
  masteredStability: 10,

  // Une question ratée au moins ce nombre de fois devient un « piège ».
  leechLapses: 2,

  // Le bouton « Révision finale » apparaît quand l'examen est dans ce nombre de jours ou moins.
  finalReviewDays: 2,

  // Avance automatique après une bonne réponse (si activée dans Paramètres) : délai en ms.
  autoAdvanceMs: 1500,

  // Nombre minimum de réponses avant d'afficher une estimation, et horizon sans date d'examen.
  estimateMinAnswers: 50,
  estimateHorizonDays: 7,
};

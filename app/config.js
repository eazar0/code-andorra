// Réglages de l'application. Modifier une valeur puis recharger la page.
window.CONFIG = {
  // Format de l'examen officiel (source non officielle, à confirmer auprès de l'auto-école).
  exam: {
    questions: 40,   // nombre de questions
    passMark: 35,    // bonnes réponses nécessaires pour être « Apte »
    minutes: 45,     // durée
  },

  // Nouvelles questions proposées par jour (modifiable aussi dans Paramètres).
  newPerDay: 40,

  // Nombre de questions par série.
  sessionSize: 20,

  // Répétition espacée (boîtes de Leitner) : délai en jours avant de revoir
  // une question de la boîte 1, 2, 3, 4, 5.
  intervals: [1, 3, 7, 16, 35],

  // Boîte d'arrivée d'une nouvelle question réussie du premier coup.
  newCorrectBox: 2,

  // Une question est « maîtrisée » à partir de cette boîte.
  masteredBox: 4,

  // Probabilité estimée de bien répondre selon la boîte (1 à 5),
  // utilisée pour le score estimé à l'examen.
  boxConfidence: [0.45, 0.7, 0.85, 0.93, 0.97],

  // Nombre minimum de réponses avant d'afficher une estimation.
  estimateMinAnswers: 50,
};

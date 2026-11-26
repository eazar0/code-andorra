// Logique pure de l'application (aucun accès à l'écran ni au stockage).
// Testée par tools/test_core.js.
(function (root) {
  'use strict';

  var DAY_MS = 86400000;
  var PROGRESS_VERSION = 1;

  // Jour local sous forme d'entier (change à minuit, heure du téléphone).
  function dayNumber(date) {
    var d = date || new Date();
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
  }

  function emptyProgress() {
    return {
      version: PROGRESS_VERSION,
      q: {},                               // id -> état de la question
      daily: { day: -1, newCount: 0 },     // nouvelles questions vues aujourd'hui
      streak: { lastDay: -1, count: 0 },   // jours consécutifs de révision
      firstTry: { n: 0, c: 0 },            // réussite au premier essai (pour l'estimation)
      exams: [],                           // historique des examens blancs
      settings: {},
    };
  }

  // Vérifie qu'un objet chargé (stockage ou fichier de sauvegarde) a la bonne forme.
  // Lève une erreur explicite sinon.
  function validateProgress(p) {
    function fail(msg) { throw new Error('Sauvegarde invalide : ' + msg); }
    if (!p || typeof p !== 'object') fail('contenu illisible');
    if (p.version !== PROGRESS_VERSION) fail('version ' + p.version + ' non reconnue');
    if (!p.q || typeof p.q !== 'object') fail('questions manquantes');
    Object.keys(p.q).forEach(function (id) {
      var s = p.q[id];
      if (!s || typeof s.b !== 'number' || typeof s.due !== 'number') fail('question ' + id + ' mal formée');
    });
    if (!p.daily || !p.streak || !p.firstTry || !Array.isArray(p.exams)) fail('structure incomplète');
    if (!p.settings || typeof p.settings !== 'object') p.settings = {};
    return p;
  }

  // Reporte la progression des questions fusionnées (doublons) sur la question conservée.
  // aliases : { numéro retiré: numéro conservé }. Si les deux ont été révisées, l'état
  // le plus récent l'emporte (à égalité : le plus pratiqué). Renvoie le nombre de reports.
  function applyAliases(progress, aliases) {
    var moved = 0;
    Object.keys(progress.q).forEach(function (oldId) {
      var newId = aliases && aliases[oldId];
      if (!newId) return;
      var from = progress.q[oldId], to = progress.q[newId];
      if (!to || from.lastDay > to.lastDay || (from.lastDay === to.lastDay && from.seen > to.seen)) {
        progress.q[newId] = from;
      }
      delete progress.q[oldId];
      moved += 1;
    });
    return moved;
  }

  // Enregistre une réponse et applique la répétition espacée (boîtes de Leitner).
  // opts.exam : réponse donnée en examen blanc, ne consomme pas le quota de nouvelles questions du jour.
  function recordAnswer(progress, qid, correct, today, cfg, opts) {
    var s = progress.q[qid];
    var isNew = !s;
    if (isNew) {
      s = progress.q[qid] = { b: 0, due: today, seen: 0, ok: 0, last: null, lastDay: today };
      progress.firstTry.n += 1;
      if (correct) progress.firstTry.c += 1;
      if (!(opts && opts.exam)) {
        if (progress.daily.day !== today) progress.daily = { day: today, newCount: 0 };
        progress.daily.newCount += 1;
      }
    }
    s.seen += 1;
    if (correct) s.ok += 1;
    s.last = !!correct;
    s.lastDay = today;
    var maxBox = cfg.intervals.length;
    if (correct) s.b = isNew ? Math.min(cfg.newCorrectBox, maxBox) : Math.min(s.b + 1, maxBox);
    else s.b = 1;
    s.due = today + cfg.intervals[s.b - 1];

    var st = progress.streak;
    if (st.lastDay !== today) {
      st.count = st.lastDay === today - 1 ? st.count + 1 : 1;
      st.lastDay = today;
    }
    return s;
  }

  function newSeenToday(progress, today) {
    return progress.daily.day === today ? progress.daily.newCount : 0;
  }

  function newPerDay(progress, cfg) {
    var v = progress.settings && progress.settings.newPerDay;
    return typeof v === 'number' && v >= 0 ? v : cfg.newPerDay;
  }

  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // Questions à revoir aujourd'hui (les plus en retard et les plus fragiles d'abord).
  function dueQuestions(questions, progress, today, bloc) {
    return questions
      .filter(function (q) {
        var s = progress.q[q.id];
        return s && s.due <= today && (!bloc || q.bloc === bloc);
      })
      .sort(function (x, y) {
        var a = progress.q[x.id], b = progress.q[y.id];
        return a.due - b.due || a.b - b.b;
      });
  }

  function unseenQuestions(questions, progress, bloc) {
    return questions.filter(function (q) { return !progress.q[q.id] && (!bloc || q.bloc === bloc); });
  }

  // File de la session du jour : révisions dues puis nouvelles questions dans la limite du jour.
  // extraNew relève la limite du jour quand l'utilisateur veut continuer après l'objectif.
  function dailyPlan(questions, progress, today, cfg, rng, extraNew) {
    var due = dueQuestions(questions, progress, today);
    var remainingNew = Math.max(0, newPerDay(progress, cfg) + (extraNew || 0) - newSeenToday(progress, today));
    var fresh = shuffle(unseenQuestions(questions, progress), rng).slice(0, remainingNew);
    return { due: due, fresh: fresh };
  }

  // Une série : au plus `size` questions, révisions d'abord, ordre mélangé dans la série.
  function nextBatch(plan, size, rng) {
    var picked = plan.due.slice(0, size);
    picked = picked.concat(plan.fresh.slice(0, size - picked.length));
    return shuffle(picked, rng);
  }

  // Entraînement libre au-delà de l'objectif du jour : questions jamais vues d'abord
  // (chaque question inconnue est un risque à l'examen), puis les plus fragiles
  // (boîte la plus basse, vues il y a le plus longtemps). Jamais vide.
  function extraBatch(questions, progress, size, rng) {
    var unseen = unseenQuestions(questions, progress);
    if (unseen.length) return shuffle(unseen, rng).slice(0, size);
    var weakest = questions.slice().sort(function (x, y) {
      var a = progress.q[x.id], b = progress.q[y.id];
      return a.b - b.b || a.lastDay - b.lastDay;
    });
    return shuffle(weakest.slice(0, size), rng);
  }

  // Série pour un bloc : révisions dues du bloc, puis questions jamais vues du bloc.
  function blocBatch(questions, progress, today, bloc, size, rng) {
    var due = dueQuestions(questions, progress, today, bloc);
    var fresh = shuffle(unseenQuestions(questions, progress, bloc), rng);
    return nextBatch({ due: due, fresh: fresh }, size, rng);
  }

  // Questions dont la dernière réponse était fausse, les plus récentes d'abord.
  function errorQuestions(questions, progress) {
    return questions
      .filter(function (q) { var s = progress.q[q.id]; return s && s.last === false; })
      .sort(function (x, y) { return progress.q[y.id].lastDay - progress.q[x.id].lastDay; });
  }

  // Ordre d'affichage des réponses : mélangé, sauf si les réponses se citent entre elles.
  function optionOrder(question, rng) {
    var idx = question.o.map(function (_, i) { return i; });
    return question.fixed ? idx : shuffle(idx, rng);
  }

  function pickExam(questions, size, rng) {
    return shuffle(questions, rng).slice(0, Math.min(size, questions.length));
  }

  // answers : tableau d'indices de réponse d'origine (ou null) aligné sur `examQuestions`.
  function gradeExam(examQuestions, answers, passMark) {
    var score = 0;
    examQuestions.forEach(function (q, i) { if (answers[i] === q.a) score += 1; });
    return { score: score, total: examQuestions.length, passed: score >= passMark };
  }

  function blocStats(questions, progress, cfg) {
    var by = {};
    questions.forEach(function (q) {
      var b = by[q.bloc] || (by[q.bloc] = { bloc: q.bloc, total: 0, seen: 0, mastered: 0 });
      var s = progress.q[q.id];
      b.total += 1;
      if (s) b.seen += 1;
      if (s && s.b >= cfg.masteredBox) b.mastered += 1;
    });
    return Object.keys(by).sort().map(function (k) { return by[k]; });
  }

  function globalStats(questions, progress, today, cfg) {
    var seen = 0, mastered = 0, due = 0;
    questions.forEach(function (q) {
      var s = progress.q[q.id];
      if (!s) return;
      seen += 1;
      if (s.b >= cfg.masteredBox) mastered += 1;
      if (s.due <= today) due += 1;
    });
    var st = progress.streak;
    var streak = st.lastDay >= today - 1 ? st.count : 0;
    return { total: questions.length, seen: seen, mastered: mastered, due: due, streak: streak };
  }

  // P(X >= k) pour X ~ Binomiale(n, p).
  function binomialAtLeast(n, p, k) {
    if (k <= 0) return 1;
    if (k > n) return 0;
    var total = 0;
    for (var i = k; i <= n; i++) {
      var logC = 0;
      for (var j = 1; j <= i; j++) logC += Math.log(n - i + j) - Math.log(j);
      total += Math.exp(logC + i * Math.log(p) + (n - i) * Math.log(1 - p));
    }
    return Math.min(1, Math.max(0, total));
  }

  // Score estimé à l'examen : probabilité moyenne de bien répondre à une question tirée au hasard.
  // Questions vues : selon leur boîte. Jamais vues : taux de réussite au premier essai (lissé).
  function estimate(questions, progress, cfg) {
    var answered = Object.keys(progress.q).length;
    if (answered < cfg.estimateMinAnswers) return { ready: false, answered: answered, needed: cfg.estimateMinAnswers };
    var prior = 10;
    var ft = progress.firstTry;
    var pUnseen = (ft.c + 0.5 * prior) / (ft.n + prior);
    var sum = 0;
    questions.forEach(function (q) {
      var s = progress.q[q.id];
      sum += s ? cfg.boxConfidence[Math.max(1, s.b) - 1] : pUnseen;
    });
    var p = Math.min(0.999, Math.max(0.001, sum / questions.length));
    var n = cfg.exam.questions;
    return {
      ready: true,
      p: p,
      expectedScore: p * n,
      passProbability: binomialAtLeast(n, p, cfg.exam.passMark),
    };
  }

  var api = {
    dayNumber: dayNumber,
    emptyProgress: emptyProgress,
    validateProgress: validateProgress,
    applyAliases: applyAliases,
    recordAnswer: recordAnswer,
    newSeenToday: newSeenToday,
    newPerDay: newPerDay,
    shuffle: shuffle,
    dueQuestions: dueQuestions,
    dailyPlan: dailyPlan,
    nextBatch: nextBatch,
    extraBatch: extraBatch,
    blocBatch: blocBatch,
    errorQuestions: errorQuestions,
    optionOrder: optionOrder,
    pickExam: pickExam,
    gradeExam: gradeExam,
    blocStats: blocStats,
    globalStats: globalStats,
    binomialAtLeast: binomialAtLeast,
    estimate: estimate,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(this);

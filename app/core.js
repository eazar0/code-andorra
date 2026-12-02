// Logique pure de l'application (aucun accès à l'écran ni au stockage).
// Testée par tools/test_core.js.
(function (root) {
  'use strict';

  var DAY_MS = 86400000;
  var PROGRESS_VERSION = 2; // 1 : boîtes de Leitner ; 2 : FSRS

  // Jour local sous forme d'entier (change à minuit, heure du téléphone).
  function dayNumber(date) {
    var d = date || new Date();
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
  }

  // « 2026-12-02 » -> numéro de jour, ou null si la date est absente ou invalide.
  function dayFromISO(iso) {
    var m = typeof iso === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    // Années hors plage : saisie incomplète (« 0002 » deviendrait 1902) ou faute de frappe.
    if (!m || +m[1] < 2000 || +m[1] > 2100) return null;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    if (d.getMonth() !== +m[2] - 1) return null;
    return dayNumber(d);
  }

  // ---------- FSRS-6 (algorithme d'Anki) ----------
  // Port des formules de py-fsrs 6.3.3 (open-spaced-repetition), sans les étapes en minutes :
  // les révisions sont comptées en jours, la reprise des erreurs le jour même se fait dans la
  // série (formule « même jour » de FSRS). Notes : 1 = à revoir (faux), 3 = bien (juste).

  var AGAIN = 1, GOOD = 3;

  function fsrsConst(f) {
    var decay = -f.w[20];
    return { w: f.w, decay: decay, factor: Math.pow(0.9, 1 / decay) - 1 };
  }
  function clampS(s) { return Math.max(s, 0.001); }
  function clampD(d) { return Math.min(Math.max(d, 1), 10); }

  // Probabilité de se souvenir après `elapsed` jours, pour une stabilité S.
  function retrievability(elapsed, s, f) {
    var k = fsrsConst(f);
    return Math.pow(1 + k.factor * Math.max(0, elapsed) / s, k.decay);
  }

  // Délai (jours entiers, au moins 1) pour que la mémorisation retombe à la rétention visée.
  function nextInterval(s, f) {
    var k = fsrsConst(f);
    var ivl = Math.round((s / k.factor) * (Math.pow(f.desiredRetention, 1 / k.decay) - 1));
    return Math.min(Math.max(ivl, 1), f.maxInterval);
  }

  function initDifficulty(g, w) { return w[4] - Math.exp(w[5] * (g - 1)) + 1; }

  function nextDifficulty(d, g, w) {
    var delta = -w[6] * (g - 3);
    var damped = d + (10 - d) * delta / 9;
    return clampD(w[7] * initDifficulty(4, w) + (1 - w[7]) * damped);
  }

  function shortTermStability(s, g, w) {
    var inc = Math.exp(w[17] * (g - 3 + w[18])) * Math.pow(s, -w[19]);
    if (g >= 2) inc = Math.max(inc, 1);
    return clampS(s * inc);
  }

  function longTermStability(d, s, r, g, w) {
    if (g === AGAIN) {
      var lapse = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]);
      return clampS(Math.min(lapse, s / Math.exp(w[17] * w[18])));
    }
    var hard = g === 2 ? w[15] : 1, easy = g === 4 ? w[16] : 1;
    return clampS(s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * hard * easy));
  }

  // Nouvel état mémoire { s, d } après une note g, `elapsed` jours après la révision précédente.
  // memo null : première révision.
  function fsrsNext(memo, g, elapsed, f) {
    var w = f.w;
    if (!memo) return { s: clampS(w[g - 1]), d: clampD(initDifficulty(g, w)) };
    var s = elapsed < 1
      ? shortTermStability(memo.s, g, w)
      : longTermStability(memo.d, memo.s, retrievability(elapsed, memo.s, f), g, w);
    return { s: s, d: nextDifficulty(memo.d, g, w) };
  }

  // ---------- Progression ----------

  function emptyProgress() {
    return {
      version: PROGRESS_VERSION,
      q: {},                               // id -> état de la question
      daily: { day: -1, newCount: 0, reviewCount: 0 }, // nouvelles questions et révisions du jour
      streak: { lastDay: -1, count: 0 },   // jours consécutifs de révision
      firstTry: { n: 0, c: 0 },            // réussite au premier essai (pour l'estimation)
      exams: [],                           // historique des examens blancs
      settings: {},
    };
  }

  // Version 1 (boîtes de Leitner) -> version 2 (FSRS). La stabilité reprend l'intervalle
  // qui était programmé, la difficulté dépend de la dernière réponse, la date due est conservée.
  function migrateV1(p, cfg) {
    var w = cfg.fsrs.w;
    Object.keys(p.q).forEach(function (id) {
      var o = p.q[id];
      p.q[id] = {
        s: Math.max(1, o.due - o.lastDay),
        d: clampD(initDifficulty(o.last === false ? AGAIN : GOOD, w)),
        due: o.due,
        lastDay: o.lastDay,
        seen: o.seen,
        ok: o.ok,
        last: o.last,
        lapses: Math.max(0, o.seen - o.ok),
      };
    });
    p.version = PROGRESS_VERSION;
    return p;
  }

  // Vérifie qu'un objet chargé (stockage ou fichier de sauvegarde) a la bonne forme,
  // et convertit une ancienne version. Lève une erreur explicite sinon.
  function validateProgress(p, cfg) {
    function fail(msg) { throw new Error('Sauvegarde invalide : ' + msg); }
    if (!p || typeof p !== 'object') fail('contenu illisible');
    if (p.version !== 1 && p.version !== PROGRESS_VERSION) fail('version ' + p.version + ' non reconnue');
    if (!p.q || typeof p.q !== 'object') fail('questions manquantes');
    if (!p.daily || !p.streak || !p.firstTry || !Array.isArray(p.exams)) fail('structure incomplète');
    if (!p.settings || typeof p.settings !== 'object') p.settings = {};
    Object.keys(p.q).forEach(function (id) {
      var s = p.q[id];
      var ok = s && typeof s.due === 'number' && typeof s.lastDay === 'number'
        && (p.version === 1 ? typeof s.b === 'number' : typeof s.s === 'number' && s.s > 0 && typeof s.d === 'number');
      if (!ok) fail('question ' + id + ' mal formée');
    });
    if (p.version === 1) migrateV1(p, cfg);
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

  // Compteurs du jour (nouvelles questions, révisions), remis à zéro au changement de jour.
  function todayCounters(progress, today) {
    if (progress.daily.day !== today) progress.daily = { day: today, newCount: 0, reviewCount: 0 };
    return progress.daily;
  }

  // Enregistre une réponse et programme la prochaine révision (FSRS).
  // Chaque réponse compte, y compris les reprises de la même journée.
  // opts.exam : réponse donnée en examen blanc, ne consomme pas le quota de nouvelles questions du jour.
  // opts.relearn : reprise après une erreur dans la même série. FSRS est mis à jour, mais la
  // dernière réponse (« Mes erreurs ») et le compte d'erreurs (« Pièges ») restent ceux du premier essai.
  function recordAnswer(progress, qid, correct, today, cfg, opts) {
    var s = progress.q[qid];
    var g = correct ? GOOD : AGAIN;
    var relearn = !!(opts && opts.relearn);
    var memo;
    if (!s) {
      memo = fsrsNext(null, g, 0, cfg.fsrs);
      s = progress.q[qid] = { s: 0, d: 0, due: today, lastDay: today, seen: 0, ok: 0, last: null, lapses: correct ? 0 : 1 };
      progress.firstTry.n += 1;
      if (correct) progress.firstTry.c += 1;
      if (!(opts && opts.exam)) todayCounters(progress, today).newCount += 1;
    } else {
      memo = fsrsNext({ s: s.s, d: s.d }, g, today - s.lastDay, cfg.fsrs);
      if (!correct && !relearn) s.lapses += 1;
      // Révision : compte pour le plafond du jour (pas les reprises ni les examens blancs).
      if (!relearn && !(opts && opts.exam)) {
        var c = todayCounters(progress, today);
        c.reviewCount = (c.reviewCount || 0) + 1;
      }
    }
    s.s = memo.s;
    s.d = memo.d;
    s.seen += 1;
    if (correct) s.ok += 1;
    if (!relearn) s.last = !!correct;
    s.lastDay = today;
    s.due = today + nextInterval(s.s, cfg.fsrs);

    var st = progress.streak;
    if (st.lastDay !== today) {
      st.count = st.lastDay === today - 1 ? st.count + 1 : 1;
      st.lastDay = today;
    }
    return s;
  }

  // Probabilité de se souvenir de la question au jour `day`.
  function recall(state, day, cfg) {
    return retrievability(day - state.lastDay, state.s, cfg.fsrs);
  }

  function isMastered(state, cfg) { return !!state && state.s >= cfg.masteredStability; }

  // ---------- Réglages ----------

  function examDay(progress) { return dayFromISO(progress.settings && progress.settings.examDate); }

  // Jours restants avant l'examen (0 le jour même), ou null sans date.
  function daysLeft(progress, today) {
    var d = examDay(progress);
    return d === null ? null : d - today;
  }

  function newSeenToday(progress, today) {
    return progress.daily.day === today ? progress.daily.newCount : 0;
  }

  // Révisions faites aujourd'hui (réponses à des questions déjà vues, hors reprises et examens blancs).
  function reviewsDoneToday(progress, today) {
    return progress.daily.day === today ? (progress.daily.reviewCount || 0) : 0;
  }

  // Sprint avant l'examen : les cfg.sprintDays derniers jours, s'il reste des questions jamais vues,
  // la révision du jour les propose avant les révisions, pour avoir tout vu le jour J même si
  // le temps manque. Les révisions restent dans l'objectif du jour, après.
  function sprintMode(questions, progress, today, cfg) {
    var left = daysLeft(progress, today);
    return left !== null && left >= 0 && left <= cfg.sprintDays
      && questions.some(function (q) { return !progress.q[q.id]; });
  }

  // Nouvelles questions permises aujourd'hui (Infinity = illimité).
  // « auto » : répartit les questions jamais vues sur les jours qui restent avant l'examen.
  function dailyNewQuota(questions, progress, today, cfg) {
    var v = progress.settings && progress.settings.newPerDay;
    if (v === 'unlimited') return Infinity;
    if (v === 'auto') {
      var left = daysLeft(progress, today);
      if (left === null) return cfg.newPerDay;
      if (left <= 0) return Infinity;
      var unseen = questions.filter(function (q) { return !progress.q[q.id]; }).length;
      return Math.ceil((unseen + newSeenToday(progress, today)) / left);
    }
    return typeof v === 'number' && v >= 0 ? v : cfg.newPerDay;
  }

  // Révisions permises par jour (Infinity = illimité), d'après Paramètres ou config.js.
  function dailyReviewCap(progress, cfg) {
    var v = progress.settings && progress.settings.maxReviewsPerDay;
    if (v === 'unlimited') return Infinity;
    return typeof v === 'number' && v >= 0 ? v : cfg.maxReviewsPerDay;
  }

  // Questions par série (Infinity = série continue).
  function sessionSize(progress, cfg) {
    var v = progress.settings && progress.settings.sessionSize;
    if (v === 'unlimited') return Infinity;
    return typeof v === 'number' && v > 0 ? v : cfg.sessionSize;
  }

  // ---------- Choix des questions ----------

  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // Questions vues, de la moins bien retenue à la mieux retenue au jour `day`.
  function byWeakness(questions, progress, day, cfg) {
    return questions
      .filter(function (q) { return progress.q[q.id]; })
      .map(function (q) { return { q: q, r: recall(progress.q[q.id], day, cfg) }; })
      .sort(function (x, y) { return x.r - y.r; })
      .map(function (x) { return x.q; });
  }

  // Questions à revoir aujourd'hui, les plus oubliées d'abord.
  function dueQuestions(questions, progress, today, cfg, bloc) {
    var due = questions.filter(function (q) {
      var s = progress.q[q.id];
      return s && s.due <= today && (!bloc || q.bloc === bloc);
    });
    return byWeakness(due, progress, today, cfg);
  }

  function unseenQuestions(questions, progress) {
    return questions.filter(function (q) { return !progress.q[q.id]; });
  }

  // File de la session du jour : les révisions dues (FSRS), les plus oubliées d'abord, dans la
  // limite de révisions du jour, et les questions jamais vues dans la limite de nouvelles du jour.
  // Révisions d'abord, sauf en sprint (voir sprintMode et nextBatch).
  // extraNew relève la limite de nouvelles questions pour continuer après l'objectif.
  function dailyPlan(questions, progress, today, cfg, rng, extraNew) {
    var sprint = sprintMode(questions, progress, today, cfg);
    var reviewRoom = Math.max(0, dailyReviewCap(progress, cfg) - reviewsDoneToday(progress, today));
    var due = dueQuestions(questions, progress, today, cfg).slice(0, reviewRoom);
    var remainingNew = Math.max(0, dailyNewQuota(questions, progress, today, cfg) + (extraNew || 0) - newSeenToday(progress, today));
    var fresh = shuffle(unseenQuestions(questions, progress), rng).slice(0, remainingNew);
    return { due: due, fresh: fresh, sprint: sprint };
  }

  // Une série : au plus `size` questions, révisions d'abord (nouvelles d'abord en sprint),
  // ordre mélangé dans la série.
  function nextBatch(plan, size, rng) {
    var first = plan.sprint ? plan.fresh : plan.due, then = plan.sprint ? plan.due : plan.fresh;
    var picked = first.slice(0, size);
    picked = picked.concat(then.slice(0, Math.max(0, size - picked.length)));
    return shuffle(picked, rng);
  }

  // Entraînement libre au-delà de l'objectif du jour : questions jamais vues d'abord
  // (chaque question inconnue est un risque à l'examen), puis les moins bien retenues.
  function extraBatch(questions, progress, today, cfg, size, rng) {
    var unseen = unseenQuestions(questions, progress);
    if (unseen.length) return shuffle(unseen, rng).slice(0, size);
    return shuffle(byWeakness(questions, progress, today, cfg).slice(0, size), rng);
  }

  // Série sur un sous-ensemble (bloc, thème, fiche) : révisions dues, puis jamais vues,
  // puis les moins bien retenues. Jamais vide si le sous-ensemble ne l'est pas.
  function subsetBatch(subset, progress, today, cfg, size, rng) {
    var due = dueQuestions(subset, progress, today, cfg);
    var fresh = shuffle(unseenQuestions(subset, progress), rng);
    var batch = nextBatch({ due: due, fresh: fresh }, size, rng);
    if (batch.length) return batch;
    return shuffle(byWeakness(subset, progress, today, cfg).slice(0, size), rng);
  }

  function blocBatch(questions, progress, today, cfg, bloc, size, rng) {
    return subsetBatch(questions.filter(function (q) { return q.bloc === bloc; }), progress, today, cfg, size, rng);
  }

  // Révision finale : questions vues les moins bien retenues pour le jour de l'examen,
  // sauf celles déjà revues aujourd'hui.
  function finalBatch(questions, progress, today, cfg, size, rng) {
    var day = examDay(progress);
    if (day === null || day < today) day = today;
    var pool = questions.filter(function (q) { var s = progress.q[q.id]; return s && s.lastDay !== today; });
    return shuffle(byWeakness(pool, progress, day, cfg).slice(0, size), rng);
  }

  // Questions dont la dernière réponse était fausse, les plus récentes d'abord.
  function errorQuestions(questions, progress) {
    return questions
      .filter(function (q) { var s = progress.q[q.id]; return s && s.last === false; })
      .sort(function (x, y) { return progress.q[y.id].lastDay - progress.q[x.id].lastDay; });
  }

  // Pièges : questions ratées au moins cfg.leechLapses fois, les plus ratées d'abord.
  function leechQuestions(questions, progress, cfg) {
    return questions
      .filter(function (q) { var s = progress.q[q.id]; return s && s.lapses >= cfg.leechLapses; })
      .sort(function (x, y) { return progress.q[y.id].lapses - progress.q[x.id].lapses; });
  }

  // Questions dont la bonne réponse contient un chiffre (vitesses, distances, âges…).
  function numberQuestions(questions) {
    return questions.filter(function (q) { return /\d/.test(q.o[q.a]); });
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

  // ---------- Statistiques ----------

  // Regroupe les questions par clé (bloc, thème) : total, vues, maîtrisées, réponses justes.
  function groupStats(questions, progress, cfg, keyOf) {
    var by = {};
    questions.forEach(function (q) {
      var k = keyOf(q);
      if (!k) return;
      var b = by[k] || (by[k] = { key: k, total: 0, seen: 0, mastered: 0, answers: 0, correct: 0 });
      var s = progress.q[q.id];
      b.total += 1;
      if (!s) return;
      b.seen += 1;
      b.answers += s.seen;
      b.correct += s.ok;
      if (isMastered(s, cfg)) b.mastered += 1;
    });
    return Object.keys(by).sort().map(function (k) { return by[k]; });
  }

  function blocStats(questions, progress, cfg) {
    return groupStats(questions, progress, cfg, function (q) { return q.bloc; })
      .map(function (b) { b.bloc = b.key; return b; });
  }

  function globalStats(questions, progress, today, cfg) {
    var seen = 0, mastered = 0, due = 0;
    questions.forEach(function (q) {
      var s = progress.q[q.id];
      if (!s) return;
      seen += 1;
      if (isMastered(s, cfg)) mastered += 1;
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

  // Score estimé à l'examen, sans révision supplémentaire : probabilité moyenne de bien répondre
  // à une question tirée au hasard, au jour de l'examen (ou dans cfg.estimateHorizonDays jours).
  // Question vue : mémorisation prévue par FSRS, et une chance sur trois si elle est oubliée.
  // Jamais vue : taux de réussite au premier essai (lissé).
  function estimate(questions, progress, today, cfg) {
    var answered = Object.keys(progress.q).length;
    if (answered < cfg.estimateMinAnswers) return { ready: false, answered: answered, needed: cfg.estimateMinAnswers };
    var ex = examDay(progress);
    var horizon = ex !== null && ex >= today ? ex : today + cfg.estimateHorizonDays;
    var prior = 10;
    var ft = progress.firstTry;
    var pUnseen = (ft.c + 0.5 * prior) / (ft.n + prior);
    var sum = 0;
    questions.forEach(function (q) {
      var s = progress.q[q.id];
      if (!s) { sum += pUnseen; return; }
      var r = recall(s, horizon, cfg);
      sum += r + (1 - r) / q.o.length;
    });
    var p = Math.min(0.999, Math.max(0.001, sum / questions.length));
    var n = cfg.exam.questions;
    return {
      ready: true,
      horizon: ex !== null && ex >= today ? 'exam' : 'week',
      p: p,
      expectedScore: p * n,
      passProbability: binomialAtLeast(n, p, cfg.exam.passMark),
    };
  }

  var api = {
    dayNumber: dayNumber,
    dayFromISO: dayFromISO,
    retrievability: retrievability,
    nextInterval: nextInterval,
    fsrsNext: fsrsNext,
    emptyProgress: emptyProgress,
    validateProgress: validateProgress,
    applyAliases: applyAliases,
    recordAnswer: recordAnswer,
    recall: recall,
    isMastered: isMastered,
    examDay: examDay,
    daysLeft: daysLeft,
    newSeenToday: newSeenToday,
    reviewsDoneToday: reviewsDoneToday,
    dailyReviewCap: dailyReviewCap,
    sprintMode: sprintMode,
    dailyNewQuota: dailyNewQuota,
    sessionSize: sessionSize,
    shuffle: shuffle,
    dueQuestions: dueQuestions,
    dailyPlan: dailyPlan,
    nextBatch: nextBatch,
    extraBatch: extraBatch,
    subsetBatch: subsetBatch,
    blocBatch: blocBatch,
    finalBatch: finalBatch,
    errorQuestions: errorQuestions,
    leechQuestions: leechQuestions,
    numberQuestions: numberQuestions,
    optionOrder: optionOrder,
    pickExam: pickExam,
    gradeExam: gradeExam,
    groupStats: groupStats,
    blocStats: blocStats,
    globalStats: globalStats,
    binomialAtLeast: binomialAtLeast,
    estimate: estimate,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(this);

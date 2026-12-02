// Interface de l'application. La logique de révision est dans core.js.
(function () {
  'use strict';

  const STORE_KEY = 'permis-andorra-v1';
  const EXAM_KEY = 'permis-andorra-exam-v1';
  const LETTERS = 'ABCD';
  const SECONDS_PER_QUESTION = 15; // pour afficher une durée indicative

  const $ = (id) => document.getElementById(id);
  const view = $('view');

  // ---------- Erreurs : jamais d'écran blanc ----------

  function showBanner(message, actions) {
    const b = $('banner');
    b.textContent = '';
    b.appendChild(el('span', { text: message }));
    (actions || []).forEach((a) => b.appendChild(el('button', { class: 'link', type: 'button', onclick: a.run, text: a.label })));
    b.appendChild(el('button', { class: 'link', type: 'button', 'aria-label': 'Fermer', onclick: () => { b.hidden = true; }, text: '✕' }));
    b.hidden = false;
  }

  window.addEventListener('error', (e) => {
    console.error('Erreur inattendue', e.error || e.message);
    showBanner('Un problème inattendu est survenu. Recharge la page ; ta progression est conservée.');
  });
  window.addEventListener('unhandledrejection', (e) => {
    console.error('Erreur inattendue (promesse)', e.reason);
  });

  if (!window.CONFIG || !window.QUESTIONS || !window.Core) {
    console.error('Fichiers manquants', { config: !!window.CONFIG, data: !!window.QUESTIONS, core: !!window.Core });
    view.textContent = 'Impossible de charger les questions. Vérifie que le dossier de l’application est complet, puis recharge la page.';
    return;
  }

  const CFG = window.CONFIG;
  const QUESTIONS = window.QUESTIONS;
  const ALIASES = window.QUESTION_ALIASES || {};
  const Core = window.Core;
  const byId = new Map(QUESTIONS.map((q) => [q.id, q]));
  const BLOCS = Core.blocStats(QUESTIONS, Core.emptyProgress(), CFG).map((b) => b.bloc);

  // Explications (facultatives : l'app fonctionne sans, question par question).
  const EXPL = window.EXPLANATIONS || {};
  const THEME_LABELS = window.EXPLANATION_THEMES || {};
  if (!window.EXPLANATIONS) console.warn('explanations.js absent : questions affichées sans explication');
  const themeOf = (q) => (EXPL[q.id] && EXPL[q.id].t) || null;
  const HAS_THEMES = QUESTIONS.some((q) => themeOf(q) && THEME_LABELS[themeOf(q)]);
  const NUMBER_QS = Core.numberQuestions(QUESTIONS);

  // Libellés des réglages « auto » et « illimité » (valeurs spéciales de config.js).
  const choiceLabel = (v) => (v === 'auto' ? 'Auto' : v === 'unlimited' ? '∞' : String(v));

  // ---------- Petit utilitaire DOM (textContent partout : aucun risque d'injection) ----------

  function el(tag, props, ...children) {
    const n = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'style') n.setAttribute('style', v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    children.flat().forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return n;
  }

  function bar(fraction, cls) {
    const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    return el('div', { class: 'bar ' + (cls || ''), role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
      el('div', { class: 'bar-fill', style: 'width:' + pct + '%' }));
  }

  function toast(message) {
    const t = $('toast');
    t.textContent = message;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function plural(n, one, many) { return n + ' ' + (n > 1 ? many : one); }
  function fmtPct(x) { return Math.round(x * 100) + ' %'; }
  function today() { return Core.dayNumber(new Date()); }
  function minutesFor(n) { return Math.max(1, Math.round((n * SECONDS_PER_QUESTION) / 60)); }
  function examDateLabel() {
    const day = Core.examDay(progress);
    return day === null ? '' : new Date(day * 86400000).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  }

  // ---------- Stockage ----------

  let storageWorks = true;

  function loadProgress() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
    } catch (e) {
      storageWorks = false;
      console.error('Stockage indisponible', e);
      showBanner('Ce navigateur bloque l’enregistrement : ta progression ne sera pas conservée (navigation privée ?).');
      return Core.emptyProgress();
    }
    if (!raw) return Core.emptyProgress();
    try {
      const parsed = JSON.parse(raw);
      const oldVersion = parsed && parsed.version;
      const p = Core.validateProgress(parsed, CFG);
      const moved = Core.applyAliases(p, ALIASES);
      if (moved) console.info('Progression reportée depuis ' + moved + ' doublon(s) fusionné(s)');
      if (oldVersion !== p.version) {
        console.info('Progression convertie de la version ' + oldVersion + ' à ' + p.version + ' (FSRS)');
        // Copie intacte de l'ancienne version, au cas où.
        try { localStorage.setItem(STORE_KEY + '-v' + oldVersion, raw); } catch (e) { console.error('Copie de l’ancienne progression non enregistrée', e); }
      }
      if (moved || oldVersion !== p.version) {
        try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch (e) { console.error('Progression convertie non enregistrée', e); }
      }
      return p;
    } catch (e) {
      console.error('Progression enregistrée illisible', e);
      // On garde une copie intacte pour ne rien perdre.
      try { localStorage.setItem(STORE_KEY + '-illisible-' + Date.now(), raw); } catch (e2) { console.error(e2); }
      showBanner('Ta progression enregistrée est illisible. Tu peux restaurer une sauvegarde.', [
        { label: 'Restaurer', run: () => { $('banner').hidden = true; showSettings(); } },
      ]);
      return Core.emptyProgress();
    }
  }

  function saveProgress() {
    if (!storageWorks) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(progress));
    } catch (e) {
      storageWorks = false;
      console.error('Échec de l’enregistrement', e);
      showBanner('Impossible d’enregistrer ta progression sur cet appareil. Pense à faire une sauvegarde depuis Paramètres.');
    }
  }

  function loadExam() {
    try {
      const raw = localStorage.getItem(EXAM_KEY);
      if (!raw) return null;
      const ex = JSON.parse(raw);
      if (!Array.isArray(ex.ids) || !ex.ids.every((id) => byId.has(id)) || typeof ex.startedAt !== 'number') {
        throw new Error('structure inattendue');
      }
      return ex;
    } catch (e) {
      console.error('Examen en cours illisible, abandonné', e);
      clearExam();
      return null;
    }
  }
  function saveExam(ex) {
    try { localStorage.setItem(EXAM_KEY, JSON.stringify(ex)); } catch (e) { console.error('Examen non enregistré', e); }
  }
  function clearExam() {
    try { localStorage.removeItem(EXAM_KEY); } catch (e) { console.error(e); }
  }

  let progress = loadProgress();

  // ---------- Navigation ----------

  let cleanup = null;   // fonction à appeler en quittant l'écran courant (minuteur…)
  let keyHandler = null;

  function screen(title, opts, ...children) {
    if (cleanup) { cleanup(); cleanup = null; }
    keyHandler = null;
    const isHome = !!(opts && opts.home);
    $('title').textContent = title;
    $('back').hidden = isHome;
    $('topright').textContent = '';
    if (!isHome && !(history.state && history.state.inApp)) history.pushState({ inApp: true }, '');
    view.textContent = '';
    children.forEach((c) => c && view.appendChild(c));
    window.scrollTo(0, 0);
    document.body.dataset.screen = (opts && opts.name) || '';
  }

  function goHome() {
    if (history.state && history.state.inApp) history.back(); // popstate affichera l'accueil
    else showHome();
  }
  $('back').addEventListener('click', goHome);
  window.addEventListener('popstate', () => showHome());

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!$('zoom').hidden) { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { closeZoom(); e.preventDefault(); } return; }
    if (keyHandler && keyHandler(e)) e.preventDefault();
  });

  // ---------- Zoom image ----------

  function openZoom(src) {
    const z = $('zoom');
    z.querySelector('img').src = src;
    z.hidden = false;
  }
  function closeZoom() { $('zoom').hidden = true; }
  $('zoom').addEventListener('click', closeZoom);

  function questionImage(q) {
    if (!q.img) return null;
    const src = 'img/' + q.img;
    const box = el('button', { class: 'qimg', type: 'button', 'aria-label': 'Agrandir l’image', onclick: () => openZoom(src) });
    box.appendChild(el('img', { src: src, alt: '', decoding: 'async', onerror: () => {
      console.warn('Image indisponible', src);
      box.replaceWith(el('p', { class: 'noimg', text: 'Image indisponible hors connexion. Elle s’affichera une fois reconnecté.' }));
    } }));
    return box;
  }
  function preloadImage(q) { if (q && q.img) { const i = new Image(); i.src = 'img/' + q.img; } }

  // ---------- Accueil ----------

  function showHome() {
    const t = today();
    const g = Core.globalStats(QUESTIONS, progress, t, CFG);
    const plan = Core.dailyPlan(QUESTIONS, progress, t, CFG, Math.random);
    const todo = plan.due.length + plan.fresh.length;
    const est = Core.estimate(QUESTIONS, progress, t, CFG);
    const errors = Core.errorQuestions(QUESTIONS, progress).length;
    const leeches = Core.leechQuestions(QUESTIONS, progress, CFG).length;
    const pendingExam = loadExam();
    const lastExam = progress.exams[progress.exams.length - 1];
    const left = Core.daysLeft(progress, t);
    const examDate = examDateLabel();

    // Compte à rebours et rythme nécessaire pour avoir tout vu avant l'examen.
    let countdown;
    if (left === null || left < 0) {
      countdown = el('button', { class: 'card resume', type: 'button', onclick: showSettings },
        el('span', { text: left === null ? 'Indique la date de ton examen pour un planning sur mesure' : 'Ton examen est passé ? Mets à jour sa date' }),
        el('span', { text: '→' }));
    } else {
      const unseen = g.total - g.seen;
      const perDay = left > 0 ? Math.ceil((unseen + Core.newSeenToday(progress, t)) / left) : unseen;
      countdown = el('section', { class: 'card countdown' },
        el('p', { class: 'eyebrow', text: 'Examen · ' + examDate }),
        el('h2', { text: left === 0 ? 'C’est aujourd’hui, bonne chance !' : left === 1 ? 'Demain' : 'Dans ' + left + ' jours' }),
        unseen
          ? el('p', { class: 'muted', text: left > 0
            ? 'Pour tout voir à temps : environ ' + plural(perDay, 'nouvelle question', 'nouvelles questions') + ' par jour (' + plural(unseen, 'jamais vue', 'jamais vues') + ').'
            : plural(unseen, 'question jamais vue', 'questions jamais vues') + '. Concentre-toi sur la révision finale.' })
          : el('p', { class: 'muted', text: 'Tu as vu toutes les questions. Consolide tes points faibles.' }),
        left <= CFG.finalReviewDays
          ? el('button', { class: 'btn secondary', type: 'button', onclick: startFinal, text: 'Révision finale : mes questions les plus fragiles' })
          : null);
    }

    const hero = todo > 0
      ? el('section', { class: 'card hero' },
          el('p', { class: 'eyebrow', text: 'Révision du jour' }),
          el('h2', { text: plural(todo, 'question', 'questions') }),
          el('p', { class: 'muted' },
            [plan.due.length ? plural(plan.due.length, 'révision', 'révisions') : null,
              plan.fresh.length ? plural(plan.fresh.length, 'nouvelle', 'nouvelles') : null,
              'environ ' + minutesFor(todo) + ' min'].filter(Boolean).join(' · ')),
          plan.sprint && plan.due.length && plan.fresh.length
            ? el('p', { class: 'small muted', text: 'Sprint avant l’examen : les nouvelles questions d’abord, pour tout voir à temps, puis les révisions.' })
            : null,
          el('button', { class: 'btn primary big', type: 'button', onclick: startDaily, text: 'Commencer' }))
      : el('section', { class: 'card hero done' },
          el('p', { class: 'eyebrow', text: 'Révision du jour' }),
          el('h2', { text: 'Objectif atteint ✓' }),
          el('p', { class: 'muted', text: g.seen < g.total
            ? 'Tu peux continuer autant que tu veux avec de nouvelles questions.'
            : 'Tu as vu toutes les questions. Continue sur tes points faibles autant que tu veux.' }),
          el('button', { class: 'btn primary big', type: 'button', onclick: startDaily, text: 'Continuer à m’entraîner' }));

    const examBanner = pendingExam
      ? el('button', { class: 'card resume', type: 'button', onclick: () => resumeExam(pendingExam) },
          el('strong', { text: 'Examen blanc en cours' }), el('span', { text: 'Reprendre →' }))
      : null;

    let readiness;
    if (!est.ready) {
      readiness = el('section', { class: 'card' },
        el('p', { class: 'eyebrow', text: 'Score estimé à l’examen' }),
        el('p', { class: 'muted', text: 'Réponds encore à ' + plural(est.needed - est.answered, 'question', 'questions') + ' pour voir ton estimation.' }),
        bar(est.answered / est.needed));
    } else {
      const level = est.passProbability >= 0.8 ? 'good' : est.passProbability >= 0.5 ? 'mid' : 'low';
      readiness = el('section', { class: 'card' },
        el('p', { class: 'eyebrow', text: 'Score estimé à l’examen' }),
        el('div', { class: 'score-line' },
          el('span', { class: 'score ' + level, text: '≈ ' + Math.round(est.expectedScore) + '/' + CFG.exam.questions }),
          el('span', { class: 'muted', text: 'Chances de réussite : ' + fmtPct(est.passProbability) })),
        bar(est.passProbability, level),
        el('p', { class: 'small muted', text: 'Il faut ' + CFG.exam.passMark + '/' + CFG.exam.questions + '. Estimation '
          + (est.horizon === 'exam' ? 'pour le jour de l’examen' : 'à une semaine')
          + ' si tu t’arrêtais maintenant, d’après ce que tu as retenu ; les examens blancs la confirment.' }));
    }

    const stats = el('section', { class: 'card' },
      el('div', { class: 'stats' },
        el('div', {}, el('strong', { text: fmtPct(g.mastered / g.total) }), el('span', { text: 'maîtrisé' })),
        el('div', {}, el('strong', { text: g.seen + '/' + g.total }), el('span', { text: 'vues' })),
        el('div', {}, el('strong', { text: (g.streak ? '🔥 ' : '') + g.streak }), el('span', { text: g.streak > 1 ? 'jours d’affilée' : 'jour d’affilée' }))),
      bar(g.mastered / g.total, 'good'));

    const tile = (icon, label, sub, onclick, badge) =>
      el('button', { class: 'tile', type: 'button', onclick: onclick },
        el('span', { class: 'tile-icon', 'aria-hidden': 'true', text: icon }),
        el('span', { class: 'tile-label', text: label }),
        sub ? el('span', { class: 'tile-sub', text: sub }) : null,
        badge ? el('span', { class: 'badge', text: String(badge) }) : null);

    const tiles = el('section', { class: 'tiles' },
      tile('📝', 'Examen blanc', lastExam ? 'Dernier : ' + lastExam.score + '/' + lastExam.total + (lastExam.passed ? ' ✓' : '') : CFG.exam.questions + ' questions · ' + CFG.exam.minutes + ' min', showExamIntro),
      tile('🎯', 'Mes erreurs', errors ? plural(errors, 'à reprendre', 'à reprendre') : 'Aucune', startErrors, errors),
      tile('🪤', 'Pièges', leeches ? plural(leeches, 'question ratée', 'questions ratées') + ' ' + CFG.leechLapses + '× ou plus' : 'Aucun pour l’instant', startLeeches, leeches),
      HAS_THEMES ? tile('🧭', 'Par thème', 'Repère tes points faibles', showThemes) : null,
      tile('📚', 'Par bloc', BLOCS.length + ' blocs', showBlocs),
      tile('🗒️', 'Fiches', 'Chiffres à retenir' + (HAS_THEMES ? ', lexique' : ''), showSheets),
      tile('⚙️', 'Paramètres', 'Date d’examen, rythme', showSettings));

    screen('Code Andorra', { home: true, name: 'home' }, examBanner, hero, countdown, readiness, stats, tiles);
    keyHandler = (e) => {
      if (e.key === 'Enter') { startDaily(); return true; }
      return false;
    };
  }

  // ---------- Séries de questions (jour, bloc, thème, erreurs…) ----------

  // Taille d'un paquet de questions : la taille de série choisie, ou un paquet de la série continue.
  function chunkSize() {
    const n = Core.sessionSize(progress, CFG);
    return Number.isFinite(n) ? n : CFG.unlimitedChunk;
  }

  // run() renvoie les ids de la prochaine série ; [] s'il n'y a plus rien.
  // opts.daily : en fin de série, signaler l'objectif du jour. opts.empty : écran si rien à réviser.
  function startSession(title, run, opts) {
    const ids = run();
    if (!ids.length) { if (opts && opts.empty) opts.empty(); else showHome(); return; }
    renderQuestion({
      title: title,
      items: ids.slice(),
      index: 0,
      done: new Set(),      // ids déjà notés dans cette série (le bilan ne compte que le 1er essai)
      results: [],
      source: run,
      daily: !!(opts && opts.daily),
      unlimited: !(opts && opts.fixed) && !Number.isFinite(Core.sessionSize(progress, CFG)),
      opts: opts || {},
    });
  }

  // Série fixe (erreurs d'un examen blanc) : pas de série suivante.
  function startFixedSession(title, ids) {
    let given = false;
    startSession(title, () => (given ? [] : (given = true, ids.slice())), { fixed: true });
  }

  function emptyScreen(title, icon, heading, text) {
    return () => screen(title, { name: 'empty' },
      el('section', { class: 'card empty' },
        el('p', { class: 'empty-icon', text: icon }),
        el('h2', { text: heading }),
        el('p', { class: 'muted', text: text }),
        el('button', { class: 'btn secondary', type: 'button', onclick: goHome, text: 'Retour à l’accueil' })));
  }

  // Révisions dues et nouvelles questions du jour ; une fois l'objectif atteint,
  // l'entraînement continue sans limite (Core.extraBatch).
  function startDaily() {
    startSession('Révision du jour', () => {
      const t = today();
      const batch = Core.nextBatch(Core.dailyPlan(QUESTIONS, progress, t, CFG, Math.random), chunkSize(), Math.random);
      return (batch.length ? batch : Core.extraBatch(QUESTIONS, progress, t, CFG, chunkSize(), Math.random)).map((q) => q.id);
    }, { daily: true });
  }

  function startSubset(title, subset) {
    startSession(title, () => Core.subsetBatch(subset, progress, today(), CFG, chunkSize(), Math.random).map((q) => q.id));
  }

  function startBloc(bloc) { startSubset('Bloc ' + bloc, QUESTIONS.filter((q) => q.bloc === bloc)); }

  function startErrors() {
    startSession('Mes erreurs', () => Core.errorQuestions(QUESTIONS, progress).slice(0, chunkSize()).map((q) => q.id), {
      empty: emptyScreen('Mes erreurs', '🎉', 'Aucune erreur à reprendre', 'Les questions ratées apparaîtront ici jusqu’à ce que tu les réussisses.'),
    });
  }

  function startLeeches() {
    // Sans celles déjà réussies aujourd'hui (sinon « Série suivante » reposerait les mêmes).
    const pending = () => {
      const t = today();
      return Core.leechQuestions(QUESTIONS, progress, CFG).filter((q) => { const s = progress.q[q.id]; return s.lastDay !== t || !s.last; });
    };
    startSession('Pièges', () => pending().slice(0, chunkSize()).map((q) => q.id), {
      empty: emptyScreen('Pièges', '🪤', 'Aucun piège pour l’instant', 'Les questions ratées au moins ' + CFG.leechLapses + ' fois apparaîtront ici : ce sont celles à travailler en priorité.'),
    });
  }

  function startFinal() {
    startSession('Révision finale', () => Core.finalBatch(QUESTIONS, progress, today(), CFG, chunkSize(), Math.random).map((q) => q.id), {
      empty: emptyScreen('Révision finale', '✅', 'Tout est revu pour aujourd’hui', 'Fais un examen blanc pour te mettre en conditions.'),
    });
  }

  // Explication sous chaque réponse et encadré « À retenir » (si l'explication existe).
  function showExplanation(q, order, buttons, after) {
    const ex = EXPL[q.id];
    if (!ex) return;
    buttons.forEach((b, i) => {
      const orig = order[i];
      const why = orig === q.a ? ex.c : ex.w && ex.w[orig];
      if (why) b.querySelector('.otext').appendChild(el('span', { class: 'oexpl', text: why }));
    });
    const terms = (ex.k || []).map((t) => t[0] + ' = ' + t[1]).join(' · ');
    if (!ex.r && !terms && !ex.v) return;
    after.appendChild(el('section', { class: 'card memo' },
      ex.r ? el('p', {}, el('strong', { text: '💡 À retenir : ' }), ex.r) : null,
      terms ? el('p', { class: 'small' }, el('strong', { text: 'Catalan : ' }), terms) : null,
      ex.v ? el('p', { class: 'small muted', text: '⚠️ Explication à vérifier : en cas de doute, la bonne réponse officielle fait foi.' }) : null));
  }

  function renderQuestion(s) {
    const q = byId.get(s.items[s.index]);
    const state = progress.q[q.id];
    const order = Core.optionOrder(q, Math.random);
    let answered = false;
    let autoTimer = null;

    const total = s.items.length;
    const head = el('div', { class: 'qhead' },
      el('span', { text: 'Question ' + (s.index + 1) + (s.unlimited ? '' : ' / ' + total) }),
      !state ? el('span', { class: 'pill', text: 'Nouvelle' }) : null,
      s.done.has(q.id) ? el('span', { class: 'pill warn', text: 'Nouvel essai' }) : null,
      state && !s.done.has(q.id) && state.lapses >= CFG.leechLapses ? el('span', { class: 'pill warn', text: 'Piège · ratée ' + state.lapses + '×' }) : null,
      el('button', { class: 'link', type: 'button', onclick: () => finish(), text: 'Terminer' }));

    const feedback = el('div', { class: 'feedback', 'aria-live': 'polite' });
    const nextBtn = el('button', { class: 'btn primary big', type: 'button', onclick: () => next(), text: 'Continuer' });
    const actionBar = el('div', { class: 'actionbar', hidden: true }, el('div', { class: 'stack' }, feedback, nextBtn));
    const after = el('div', { class: 'after' });
    const qtext = el('h2', { class: 'qtext', text: q.q });

    const buttons = order.map((orig, pos) =>
      el('button', { class: 'option', type: 'button', onclick: () => choose(pos) },
        el('span', { class: 'letter', text: LETTERS[pos] }),
        el('span', { class: 'otext' }, el('span', { text: q.o[orig] }))));

    function choose(pos) {
      if (answered) return;
      answered = true;
      const chosen = order[pos];
      const correct = chosen === q.a;
      buttons.forEach((b, i) => {
        b.disabled = true;
        if (order[i] === q.a) b.classList.add('correct');
        else if (i === pos) b.classList.add('wrong');
        else b.classList.add('dim');
      });
      const firstTry = !s.done.has(q.id);
      // Une reprise dans la même série met FSRS à jour, mais ne retire pas la question de « Mes erreurs ».
      Core.recordAnswer(progress, q.id, correct, today(), CFG, { relearn: !firstTry });
      saveProgress();
      if (firstTry) {
        s.done.add(q.id);
        s.results.push({ id: q.id, correct: correct });
      }
      // Erreur au premier essai : la question est reposée une fois, en fin de série.
      let requeued = false;
      if (!correct && firstTry) {
        // Série continue : la dernière question du paquet serait reposée tout de suite ;
        // on charge d'abord le paquet suivant pour la reposer à la fin de celui-ci.
        if (s.unlimited && s.index + 1 >= s.items.length) {
          s.items.push(...s.source().filter((id) => !s.done.has(id) && !s.items.includes(id)));
        }
        // Juste après la correction, la reprise ne servirait à rien : elle reste dans « Mes erreurs ».
        if (s.index + 1 < s.items.length) {
          s.items.push(q.id);
          requeued = true;
        }
      }
      const correctPos = order.indexOf(q.a);
      feedback.textContent = '';
      feedback.className = 'feedback ' + (correct ? 'ok' : 'ko');
      feedback.appendChild(el('strong', { text: correct ? '✓ Bonne réponse' : '✗ La bonne réponse est ' + LETTERS[correctPos] }));
      if (requeued) feedback.appendChild(el('span', { text: 'Tu la reverras à la fin de la série.' }));
      showExplanation(q, order, buttons, after);
      // Les explications s'affichent sous les réponses : on remonte l'énoncé en haut de l'écran
      // (l'image n'est plus utile) pour garder question, réponses et explications visibles.
      if (EXPL[q.id]) qtext.scrollIntoView({ block: 'start', behavior: 'smooth' });

      if (correct && progress.settings.autoAdvance) {
        const stay = el('button', { class: 'link', type: 'button', text: 'Rester sur cette question',
          onclick: () => { clearTimeout(autoTimer); countdown.remove(); stay.remove(); } });
        const countdown = el('div', { class: 'bar thin auto' }, el('div', { class: 'bar-fill', style: 'animation-duration:' + CFG.autoAdvanceMs + 'ms' }));
        feedback.append(countdown, stay);
        autoTimer = setTimeout(next, CFG.autoAdvanceMs);
        cleanup = () => clearTimeout(autoTimer);
      }
      actionBar.hidden = false;
      nextBtn.focus({ preventScroll: true });
      preloadImage(byId.get(s.items[s.index + 1]));
    }

    function next() {
      clearTimeout(autoTimer);
      s.index += 1;
      if (s.index >= s.items.length && s.unlimited) {
        // Série continue : paquet suivant, sans les questions déjà vues dans cette série.
        const more = s.source().filter((id) => !s.done.has(id));
        s.items.push(...more);
      }
      if (s.index < s.items.length) renderQuestion(s);
      else renderSessionEnd(s);
    }

    function finish() {
      clearTimeout(autoTimer);
      if (s.results.length) renderSessionEnd(s); else goHome();
    }

    screen(s.title, { name: 'quiz' },
      el('div', { class: 'quiz' },
        bar(s.unlimited ? 0 : s.index / total, 'thin'),
        head,
        el('article', { class: 'card qcard' },
          questionImage(q),
          qtext),
        el('div', { class: 'options' }, buttons),
        after),
      actionBar);
    preloadImage(byId.get(s.items[s.index + 1]));

    keyHandler = (e) => {
      // Entrée/Espace sur un autre bouton (Terminer, Rester, image) : action normale de ce bouton.
      if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLButtonElement && e.target !== nextBtn) return false;
      const k = e.key.toLowerCase();
      const pos = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 }[k];
      if (!answered && pos !== undefined && pos < buttons.length) { choose(pos); return true; }
      if (answered && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight')) { next(); return true; }
      return false;
    };
  }

  function dailyGoalReached() {
    const plan = Core.dailyPlan(QUESTIONS, progress, today(), CFG, Math.random);
    return plan.due.length + plan.fresh.length === 0;
  }

  function renderSessionEnd(s) {
    const firstTry = s.results;
    const ok = firstTry.filter((r) => r.correct).length;
    const wrong = firstTry.filter((r) => !r.correct).map((r) => byId.get(r.id));
    const nextIds = s.source().filter((id) => byId.has(id));
    const again = () => startSession(s.title, s.source, s.opts);

    const list = wrong.length
      ? el('section', { class: 'card' },
          el('h3', { text: 'À retenir' }),
          el('ul', { class: 'review' }, wrong.map((q) => el('li', {},
            q.img ? el('img', { class: 'thumb', src: 'img/' + q.img, alt: '', loading: 'lazy' }) : null,
            el('div', {},
              el('p', { class: 'rq', text: q.q }),
              el('p', { class: 'ra ok', text: '✓ ' + q.o[q.a] }),
              EXPL[q.id] && EXPL[q.id].r ? el('p', { class: 'ra small', text: '💡 ' + EXPL[q.id].r }) : null)))),
          el('p', { class: 'small muted', text: 'Elles restent dans « Mes erreurs » jusqu’à ce que tu les réussisses, et la révision du jour te les reposera à partir de demain.' }))
      : null;

    screen(s.title, { name: 'end' },
      el('section', { class: 'card hero' },
        el('p', { class: 'eyebrow', text: s.daily && dailyGoalReached() ? 'Objectif du jour atteint ✓' : 'Série terminée' }),
        el('h2', { text: ok + ' / ' + firstTry.length + ' du premier coup' }),
        bar(firstTry.length ? ok / firstTry.length : 0, ok === firstTry.length ? 'good' : 'mid'),
        el('div', { class: 'row' },
          nextIds.length
            ? el('button', { class: 'btn primary big', type: 'button', onclick: again, text: 'Série suivante' })
            : null,
          el('button', { class: 'btn secondary big', type: 'button', onclick: goHome, text: 'Accueil' }))),
      list);
    keyHandler = (e) => {
      if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) return false; // bouton choisi au clavier
      if (e.key === 'Enter') {
        if (nextIds.length) again(); else goHome();
        return true;
      }
      return false;
    };
  }

  // ---------- Par bloc ----------

  function showBlocs() {
    const t = today();
    const stats = Core.blocStats(QUESTIONS, progress, CFG);
    screen('Par bloc', { name: 'blocs' },
      el('p', { class: 'muted intro', text: 'Choisis un bloc pour travailler ses questions en priorité.' }),
      el('section', { class: 'list' }, stats.map((b) => {
        const due = Core.dueQuestions(QUESTIONS, progress, t, CFG, b.bloc).length;
        return el('button', { class: 'card listitem', type: 'button', onclick: () => startBloc(b.bloc) },
          el('div', { class: 'li-head' },
            el('strong', { text: 'Bloc ' + b.bloc }),
            el('span', { class: 'muted', text: b.mastered + '/' + b.total + ' maîtrisées' })),
          bar(b.mastered / b.total, 'good'),
          el('span', { class: 'small muted', text: [b.total - b.seen ? plural(b.total - b.seen, 'jamais vue', 'jamais vues') : 'Tout vu', due ? plural(due, 'à revoir', 'à revoir') : null].filter(Boolean).join(' · ') }));
      })));
  }

  // ---------- Par thème ----------

  function showThemes() {
    const stats = Core.groupStats(QUESTIONS, progress, CFG, themeOf).filter((b) => THEME_LABELS[b.key]);
    // Les plus faibles d'abord : taux de réussite sur les questions vues, les thèmes jamais travaillés à la fin.
    const rate = (b) => (b.answers ? b.correct / b.answers : 2);
    stats.sort((x, y) => rate(x) - rate(y) || y.total - x.total);
    const untagged = QUESTIONS.filter((q) => !THEME_LABELS[themeOf(q)]).length;
    screen('Par thème', { name: 'themes' },
      el('p', { class: 'muted intro', text: 'Tes points faibles en premier : le pourcentage est ton taux de bonnes réponses dans le thème.' }),
      el('section', { class: 'list' }, stats.map((b) => {
        const r = b.answers ? b.correct / b.answers : null;
        const level = r === null ? '' : r >= 0.9 ? 'good' : r >= 0.75 ? 'mid' : 'low';
        return el('button', { class: 'card listitem', type: 'button', onclick: () => startSubset(THEME_LABELS[b.key], QUESTIONS.filter((q) => themeOf(q) === b.key)) },
          el('div', { class: 'li-head' },
            el('strong', { text: THEME_LABELS[b.key] }),
            el('span', { class: 'muted', text: r === null ? 'pas encore travaillé' : fmtPct(r) + ' de réussite' })),
          bar(b.seen / b.total, level || 'thin'),
          el('span', { class: 'small muted', text: b.seen + '/' + b.total + ' vues · ' + b.mastered + ' maîtrisées' }));
      })),
      untagged ? el('p', { class: 'small muted intro', text: plural(untagged, 'question n’a', 'questions n’ont') + ' pas encore de thème.' }) : null);
  }

  // ---------- Fiches : chiffres à retenir et lexique ----------

  function showSheets() {
    const groups = new Map();
    NUMBER_QS.forEach((q) => {
      const k = THEME_LABELS[themeOf(q)] || 'Autres';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(q);
    });
    const keys = [...groups.keys()].sort((a, b) => (a === 'Autres') - (b === 'Autres') || a.localeCompare(b, 'fr'));

    const lexicon = new Map();
    QUESTIONS.forEach((q) => ((EXPL[q.id] && EXPL[q.id].k) || []).forEach(([ca, fr]) => {
      const key = ca.toLowerCase();
      if (!lexicon.has(key)) lexicon.set(key, [ca, fr]);
    }));
    const words = [...lexicon.values()].sort((a, b) => a[0].localeCompare(b[0], 'ca'));

    screen('Fiches', { name: 'sheets' },
      el('section', { class: 'card' },
        el('h3', { text: 'Fiche « par cœur »' }),
        el('p', { class: 'small muted', text: 'Tout ce qui ne se devine pas, par thème : chiffres, panneaux, pièges, lexique. Avec un mode pour cacher les valeurs et les réciter.' }),
        // Page à part (fiche.html) : ses styles ne se mélangent pas à ceux de l'application.
        el('a', { class: 'btn primary', href: 'fiche.html', text: 'Ouvrir la fiche' })),
      el('section', { class: 'card' },
        el('h3', { text: 'Chiffres à retenir' }),
        el('p', { class: 'small muted', text: plural(NUMBER_QS.length, 'question dont', 'questions dont') + ' la bonne réponse contient un chiffre (vitesses, distances, âges, durées…). Tirées des réponses officielles.' }),
        el('button', { class: 'btn secondary', type: 'button', onclick: () => startSubset('Chiffres à retenir', NUMBER_QS), text: 'M’entraîner sur ces questions' }),
        keys.map((k) => el('details', { class: 'sheet' },
          el('summary', { text: k + ' (' + groups.get(k).length + ')' }),
          el('ul', { class: 'facts' }, groups.get(k).map((q) => el('li', {},
            el('p', { class: 'rq', text: q.q }),
            el('p', { class: 'ra ok', text: '✓ ' + q.o[q.a] }))))))),
      words.length
        ? el('section', { class: 'card' },
            el('h3', { text: 'Lexique catalan' }),
            el('p', { class: 'small muted', text: 'Les mots des questions à reconnaître le jour de l’examen.' }),
            el('dl', { class: 'lexicon' }, words.flatMap(([ca, fr]) => [el('dt', { text: ca }), el('dd', { text: fr })])))
        : null);
  }

  // ---------- Examen blanc ----------

  function showExamIntro() {
    const pending = loadExam();
    const recent = progress.exams.slice(-10).reverse();
    const passedCount = progress.exams.filter((e) => e.passed).length;
    screen('Examen blanc', { name: 'exam-intro' },
      el('section', { class: 'card hero' },
        el('p', { class: 'eyebrow', text: 'Conditions réelles' }),
        el('h2', { text: CFG.exam.questions + ' questions · ' + CFG.exam.minutes + ' min' }),
        el('p', { class: 'muted', text: 'Il faut ' + CFG.exam.passMark + ' bonnes réponses pour réussir. Pas de correction pendant l’épreuve ; tu peux revenir sur tes réponses.' }),
        pending
          ? el('button', { class: 'btn primary big', type: 'button', onclick: () => resumeExam(pending), text: 'Reprendre l’examen en cours' })
          : el('button', { class: 'btn primary big', type: 'button', onclick: startExam, text: 'Commencer l’examen' })),
      recent.length
        ? el('section', { class: 'card' },
            el('h3', { text: 'Historique' }),
            el('p', { class: 'small muted', text: passedCount + ' réussi' + (passedCount > 1 ? 's' : '') + ' sur ' + progress.exams.length }),
            el('ul', { class: 'history' }, recent.map((e) => el('li', {},
              el('span', { text: new Date(e.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) }),
              el('span', { class: 'hist-bar' }, bar(e.score / e.total, e.passed ? 'good' : 'low')),
              el('strong', { class: e.passed ? 'okc' : 'koc', text: e.score + '/' + e.total })))))
        : null);
  }

  function startExam() {
    const qs = Core.pickExam(QUESTIONS, CFG.exam.questions, Math.random);
    const ex = {
      ids: qs.map((q) => q.id),
      orders: qs.map((q) => Core.optionOrder(q, Math.random)),
      answers: qs.map(() => null),
      index: 0,
      startedAt: Date.now(),
      durationMs: CFG.exam.minutes * 60000,
    };
    saveExam(ex);
    renderExam(ex);
  }

  function resumeExam(ex) {
    if (Date.now() - ex.startedAt >= ex.durationMs) finishExam(ex, true);
    else renderExam(ex);
  }

  function fmtTime(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }

  function renderExam(ex) {
    const n = ex.ids.length;
    const q = byId.get(ex.ids[ex.index]);
    const order = ex.orders[ex.index];

    const timer = el('span', { class: 'timer' });
    const tick = () => {
      const left = ex.durationMs - (Date.now() - ex.startedAt);
      timer.textContent = '⏱ ' + fmtTime(left);
      timer.classList.toggle('urgent', left < 5 * 60000);
      if (left <= 0) { finishExam(ex, true); return false; }
      return true;
    };

    const buttons = order.map((orig, pos) =>
      el('button', { class: 'option' + (ex.answers[ex.index] === orig ? ' selected' : ''), type: 'button', onclick: () => pick(pos) },
        el('span', { class: 'letter', text: LETTERS[pos] }),
        el('span', { class: 'otext', text: q.o[orig] })));

    function pick(pos) {
      ex.answers[ex.index] = order[pos];
      buttons.forEach((b, i) => b.classList.toggle('selected', i === pos));
      saveExam(ex);
      updateGrid();
    }
    function go(i) {
      if (i < 0 || i >= n) return;
      ex.index = i;
      saveExam(ex);
      renderExam(ex);
    }
    function askFinish() {
      const missing = ex.answers.filter((a) => a === null).length;
      const msg = missing
        ? 'Il reste ' + plural(missing, 'question', 'questions') + ' sans réponse (comptées fausses). Terminer quand même ?'
        : 'Terminer l’examen et voir le résultat ?';
      if (window.confirm(msg)) finishExam(ex, false);
    }

    const grid = el('div', { class: 'grid', hidden: true });
    function updateGrid() {
      grid.textContent = '';
      ex.ids.forEach((_, i) => grid.appendChild(el('button', {
        class: 'cell' + (ex.answers[i] !== null ? ' filled' : '') + (i === ex.index ? ' current' : ''),
        type: 'button', onclick: () => go(i), text: String(i + 1),
      })));
    }
    updateGrid();
    const answeredCount = ex.answers.filter((a) => a !== null).length;

    screen('Examen blanc', { name: 'exam' },
      el('div', { class: 'quiz' },
        bar((ex.index + 1) / n, 'thin'),
        el('div', { class: 'qhead' },
          el('span', { text: 'Question ' + (ex.index + 1) + ' / ' + n }),
          el('button', { class: 'link', type: 'button', onclick: () => { grid.hidden = !grid.hidden; }, text: answeredCount + '/' + n + ' répondues ▾' })),
        grid,
        el('article', { class: 'card qcard' }, questionImage(q), el('h2', { class: 'qtext', text: q.q })),
        el('div', { class: 'options' }, buttons)),
      el('div', { class: 'actionbar' },
        el('div', { class: 'row' },
          el('button', { class: 'btn secondary', type: 'button', disabled: ex.index === 0, onclick: () => go(ex.index - 1), text: '←' }),
          ex.index < n - 1
            ? el('button', { class: 'btn primary grow', type: 'button', onclick: () => go(ex.index + 1), text: 'Suivante' })
            : el('button', { class: 'btn primary grow', type: 'button', onclick: askFinish, text: 'Terminer' }),
          ex.index < n - 1 ? el('button', { class: 'btn secondary', type: 'button', onclick: askFinish, text: 'Terminer' }) : null)));

    $('topright').appendChild(timer);
    if (tick()) {
      const iv = setInterval(() => { if (!tick()) clearInterval(iv); }, 1000);
      cleanup = () => clearInterval(iv);
    }
    preloadImage(byId.get(ex.ids[ex.index + 1]));

    keyHandler = (e) => {
      const k = e.key.toLowerCase();
      const pos = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 }[k];
      if (pos !== undefined && pos < buttons.length) { pick(pos); return true; }
      if (e.key === 'ArrowRight' || e.key === 'Enter') { if (ex.index < n - 1) go(ex.index + 1); else askFinish(); return true; }
      if (e.key === 'ArrowLeft') { go(ex.index - 1); return true; }
      return false;
    };
  }

  function finishExam(ex, timeUp) {
    const qs = ex.ids.map((id) => byId.get(id));
    const res = Core.gradeExam(qs, ex.answers, CFG.exam.passMark);
    const t = today();
    qs.forEach((q, i) => Core.recordAnswer(progress, q.id, ex.answers[i] === q.a, t, CFG, { exam: true }));
    const seconds = Math.min(ex.durationMs, Date.now() - ex.startedAt) / 1000;
    progress.exams.push({ date: new Date().toISOString(), score: res.score, total: res.total, passed: res.passed, seconds: Math.round(seconds) });
    if (progress.exams.length > 100) progress.exams = progress.exams.slice(-100);
    saveProgress();
    clearExam();

    const mistakes = qs.map((q, i) => ({ q: q, given: ex.answers[i] })).filter((m) => m.given !== m.q.a);
    screen('Résultat', { name: 'exam-result' },
      el('section', { class: 'card hero result ' + (res.passed ? 'pass' : 'fail') },
        el('p', { class: 'eyebrow', text: timeUp ? 'Temps écoulé' : 'Examen terminé' }),
        el('p', { class: 'verdict', text: res.passed ? 'Réussi ✓' : 'Non réussi' }),
        el('h2', { text: res.score + ' / ' + res.total }),
        el('p', { class: 'muted', text: 'Il fallait ' + CFG.exam.passMark + '. Durée : ' + fmtTime(seconds * 1000) + '.' }),
        el('div', { class: 'row' },
          mistakes.length
            ? el('button', { class: 'btn primary big', type: 'button', onclick: () => startFixedSession('Erreurs de l’examen', mistakes.map((m) => m.q.id)), text: 'Revoir mes erreurs' })
            : null,
          el('button', { class: 'btn secondary big', type: 'button', onclick: goHome, text: 'Accueil' }))),
      mistakes.length
        ? el('section', { class: 'card' },
            el('h3', { text: plural(mistakes.length, 'erreur', 'erreurs') }),
            el('ul', { class: 'review' }, mistakes.map((m) => el('li', {},
              m.q.img ? el('img', { class: 'thumb', src: 'img/' + m.q.img, alt: '', loading: 'lazy' }) : null,
              el('div', {},
                el('p', { class: 'rq', text: m.q.q }),
                el('p', { class: 'ra ko', text: m.given === null ? '✗ Sans réponse' : '✗ ' + m.q.o[m.given] }),
                el('p', { class: 'ra ok', text: '✓ ' + m.q.o[m.q.a] }))))))
        : null);
  }

  // ---------- Hors connexion : toutes les images d'avance ----------
  // Les images vont dans le cache du service worker (sw.js), qui les sert ensuite sans réseau.
  // Les fichiers de l'application (questions, explications…) y sont déjà dès la première visite.

  const IMAGE_CACHE = 'images-v1'; // même nom que dans sw.js
  const IMAGE_FILES = [...new Set(QUESTIONS.map((q) => q.img).filter(Boolean))];
  const OFFLINE_PARALLEL = 6;      // téléchargements simultanés
  const imageUrl = (name) => new URL('img/' + name, location.href).href;
  // cached : images déjà en cache (null : pas encore compté). error : message du dernier essai.
  const offline = { running: false, done: 0, cached: null, error: '' };

  function offlineSupported() { return 'caches' in window && location.protocol.startsWith('http'); }

  async function cachedImageUrls(cache) {
    return new Set((await cache.keys()).map((r) => r.url));
  }

  async function countCachedImages() {
    const have = await cachedImageUrls(await caches.open(IMAGE_CACHE));
    return IMAGE_FILES.filter((n) => have.has(imageUrl(n))).length;
  }

  // Met à jour la carte « Hors connexion » si Paramètres est affiché.
  function renderOfflineStatus() {
    const status = $('offline-status'), btn = $('offline-btn');
    if (!status || !btn) return;
    const total = IMAGE_FILES.length;
    btn.hidden = false;
    btn.disabled = false;
    btn.textContent = 'Télécharger toutes les images';
    if (!offlineSupported()) {
      status.textContent = 'Indisponible dans ce navigateur.';
      btn.hidden = true;
    } else if (offline.running) {
      status.textContent = 'Téléchargement : ' + offline.done + ' / ' + total + ' images. Tu peux continuer à utiliser l’app.';
      btn.disabled = true;
      btn.textContent = 'Téléchargement en cours…';
    } else if (offline.cached === null) {
      status.textContent = 'Vérification des images déjà disponibles…';
      btn.disabled = true;
    } else if (offline.cached >= total) {
      status.textContent = '✓ Les ' + total + ' images sont disponibles hors connexion.';
      btn.hidden = true;
    } else {
      status.textContent = offline.cached + ' / ' + total + ' images déjà disponibles hors connexion.';
    }
    if (offline.error && !offline.running) status.textContent += ' ' + offline.error;
  }

  function refreshOfflineCount() {
    if (!offlineSupported() || offline.running) { renderOfflineStatus(); return; }
    countCachedImages()
      .then((n) => { offline.cached = n; renderOfflineStatus(); })
      .catch((e) => {
        console.error('Cache des images illisible', e);
        offline.cached = 0;
        offline.error = 'Impossible de vérifier les images déjà téléchargées.';
        renderOfflineStatus();
      });
  }

  async function downloadAllImages() {
    if (offline.running || !offlineSupported()) return;
    offline.running = true;
    offline.error = '';
    let failed = 0, full = false;
    renderOfflineStatus();
    try {
      // Demande au navigateur de ne pas effacer ces données quand l'espace manque (sans garantie).
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch((e) => console.warn('Stockage persistant refusé', e));
      }
      const cache = await caches.open(IMAGE_CACHE);
      const have = await cachedImageUrls(cache);
      const todo = IMAGE_FILES.map(imageUrl).filter((u) => !have.has(u));
      offline.done = IMAGE_FILES.length - todo.length;
      let next = 0;
      const worker = async () => {
        while (next < todo.length && !full) {
          const url = todo[next++];
          try {
            await cache.add(url); // télécharge et enregistre ; échoue si la réponse est une erreur
            offline.done += 1;
          } catch (e) {
            if (e && e.name === 'QuotaExceededError') full = true;
            failed += 1;
            console.warn('Image non téléchargée', url, e);
          }
          renderOfflineStatus();
        }
      };
      await Promise.all(Array.from({ length: OFFLINE_PARALLEL }, worker));
      if (full) offline.error = 'Plus assez d’espace sur l’appareil : libère de la place puis réessaie.';
      else if (failed) offline.error = plural(failed, 'image n’a pas pu être téléchargée', 'images n’ont pas pu être téléchargées') + ' (connexion ?). Réessaie : seules les manquantes seront téléchargées.';
      else toast('Toutes les images sont disponibles hors connexion');
    } catch (e) {
      console.error('Téléchargement des images impossible', e);
      offline.error = 'Le téléchargement a échoué. Réessaie avec une bonne connexion.';
    } finally {
      offline.running = false;
      offline.cached = offline.done;
      renderOfflineStatus();
    }
  }

  // ---------- Paramètres ----------

  function downloadBackup() {
    const blob = new Blob([JSON.stringify(progress)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: 'permis-progression-' + new Date().toISOString().slice(0, 10) + '.json' });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('Sauvegarde téléchargée');
  }

  function restoreBackup(file) {
    const reader = new FileReader();
    reader.onerror = () => {
      console.error('Lecture du fichier impossible', reader.error);
      window.alert('Impossible de lire ce fichier.');
    };
    reader.onload = () => {
      let data;
      try {
        data = Core.validateProgress(JSON.parse(reader.result), CFG);
        Core.applyAliases(data, ALIASES);
      } catch (e) {
        console.error('Sauvegarde refusée', e);
        window.alert('Ce fichier n’est pas une sauvegarde valide.\n\n' + e.message);
        return;
      }
      const n = Object.keys(data.q).length;
      if (!window.confirm('Remplacer ta progression actuelle par cette sauvegarde (' + plural(n, 'question vue', 'questions vues') + ') ?')) return;
      progress = data;
      saveProgress();
      toast('Progression restaurée');
      showSettings();
    };
    reader.readAsText(file);
  }

  function resetAll() {
    if (!window.confirm('Effacer toute ta progression ? Cette action est définitive.\n\nConseil : fais d’abord une sauvegarde.')) return;
    progress = Core.emptyProgress();
    saveProgress();
    clearExam();
    toast('Progression effacée');
    showSettings();
  }

  // Choix exclusif (boutons segmentés) enregistré dans progress.settings[key].
  function segmented(key, choices, current, disabled) {
    return el('div', { class: 'segmented', role: 'radiogroup', style: 'grid-template-columns:repeat(' + choices.length + ',1fr)' }, choices.map((v) =>
      el('button', { type: 'button', role: 'radio', 'aria-checked': String(v === current), class: v === current ? 'on' : '',
        disabled: disabled && disabled(v), onclick: () => { progress.settings[key] = v; saveProgress(); showSettings(); }, text: choiceLabel(v) })));
  }

  function showSettings() {
    const t = today();
    const s = progress.settings;
    const currentNew = s.newPerDay === undefined ? CFG.newPerDay : s.newPerDay;
    const currentSize = s.sessionSize === undefined ? CFG.sessionSize : s.sessionSize;
    const currentReviews = s.maxReviewsPerDay === undefined ? CFG.maxReviewsPerDay : s.maxReviewsPerDay;
    const quota = Core.dailyNewQuota(QUESTIONS, progress, t, CFG);
    const unseen = QUESTIONS.length - Object.keys(progress.q).length;
    const left = Core.daysLeft(progress, t);
    const fileInput = el('input', { type: 'file', accept: 'application/json,.json', hidden: true,
      onchange: (e) => { const f = e.target.files[0]; if (f) restoreBackup(f); e.target.value = ''; } });

    const dateInput = el('input', { type: 'date', class: 'date', value: s.examDate || '', 'aria-label': 'Date de l’examen',
      onchange: (e) => {
        const v = e.target.value;
        // Saisie au clavier en cours (année incomplète, ex. 0202) : on attend une date complète.
        if (v && Core.dayFromISO(v) === null) return;
        if (v) {
          const firstTime = !s.examDate;
          s.examDate = v;
          // Premier réglage de la date : rythme calculé automatiquement (modifiable ensuite).
          if (firstTime && s.newPerDay !== 'unlimited') { s.newPerDay = 'auto'; toast('Rythme réglé automatiquement sur ta date d’examen'); }
        } else {
          delete s.examDate;
          if (s.newPerDay === 'auto') delete s.newPerDay;
        }
        saveProgress();
        showSettings();
      } });

    let rhythm;
    if (!unseen) rhythm = 'Tu as vu toutes les questions.';
    else if (!Number.isFinite(quota)) rhythm = 'Sans limite : la révision du jour continue tant qu’il reste des questions jamais vues.';
    else if (quota === 0) rhythm = 'Aucune nouvelle question : seulement les révisions.';
    else rhythm = (currentNew === 'auto' ? quota + ' par jour en ce moment. ' : '') + 'À ce rythme, tu auras vu toutes les questions dans environ '
      + plural(Math.ceil(unseen / quota), 'jour', 'jours') + ' (plus les révisions).';

    screen('Paramètres', { name: 'settings' },
      el('section', { class: 'card' },
        el('h3', { text: 'Date de l’examen' }),
        dateInput,
        el('p', { class: 'small muted', text: left === null
          ? 'Sert au compte à rebours, au rythme automatique et à l’estimation du score le jour J.'
          : left >= 0 ? 'Dans ' + plural(left, 'jour', 'jours') + '.' : 'Date passée.' })),
      el('section', { class: 'card' },
        el('h3', { text: 'Nouvelles questions par jour' }),
        segmented('newPerDay', CFG.newPerDayChoices, currentNew, (v) => v === 'auto' && left === null),
        el('p', { class: 'small muted', text: 'Auto : réparties sur les jours qui restent avant l’examen. ∞ : sans limite.' }),
        el('p', { class: 'small muted', text: rhythm })),
      el('section', { class: 'card' },
        el('h3', { text: 'Révisions par jour (au maximum)' }),
        segmented('maxReviewsPerDay', CFG.maxReviewsPerDayChoices, currentReviews),
        el('p', { class: 'small muted', text: 'Les questions déjà vues reviennent juste avant que tu risques de les oublier (répétition espacée), les plus fragiles d’abord. Au-delà de la limite, elles attendent le lendemain. ∞ : sans limite.' })),
      el('section', { class: 'card' },
        el('h3', { text: 'Questions par série' }),
        segmented('sessionSize', CFG.sessionSizeChoices, currentSize),
        el('p', { class: 'small muted', text: '∞ : série continue, tu t’arrêtes quand tu veux avec « Terminer ».' })),
      el('section', { class: 'card' },
        el('label', { class: 'switch' },
          el('input', { type: 'checkbox', checked: !!s.autoAdvance, onchange: (e) => { s.autoAdvance = e.target.checked; saveProgress(); } }),
          el('span', {},
            el('strong', { text: 'Avancer tout seul après une bonne réponse' }),
            el('span', { class: 'small muted', text: 'Passe à la question suivante au bout de ' + (CFG.autoAdvanceMs / 1000).toLocaleString('fr-FR') + ' s. Après une erreur, l’app attend toujours que tu aies lu l’explication.' })))),
      el('section', { class: 'card' },
        el('h3', { text: 'Hors connexion' }),
        el('p', { class: 'small muted', text: 'Sans réseau, l’app fonctionne, mais seules les images déjà vues s’affichent. Télécharge-les toutes d’avance : environ 100 Mo, de préférence en Wi-Fi. Sur iPhone, fais-le depuis l’app ajoutée à l’écran d’accueil.' }),
        el('p', { class: 'small', id: 'offline-status' }),
        el('button', { class: 'btn secondary', id: 'offline-btn', type: 'button', onclick: downloadAllImages, text: 'Télécharger toutes les images' })),
      el('section', { class: 'card' },
        el('h3', { text: 'Sauvegarde' }),
        el('p', { class: 'small muted', text: 'Ta progression est enregistrée automatiquement sur cet appareil. Une sauvegarde te protège si le navigateur est réinitialisé, et permet de passer d’un appareil à l’autre.' }),
        el('div', { class: 'stack' },
          el('button', { class: 'btn secondary', type: 'button', onclick: downloadBackup, text: 'Sauvegarder ma progression' }),
          el('button', { class: 'btn secondary', type: 'button', onclick: () => fileInput.click(), text: 'Restaurer une sauvegarde' }),
          fileInput)),
      el('section', { class: 'card' },
        el('h3', { text: 'Recommencer à zéro' }),
        el('button', { class: 'btn danger', type: 'button', onclick: resetAll, text: 'Effacer ma progression' })),
      el('section', { class: 'card about' },
        el('h3', { text: 'À propos' }),
        el('p', { class: 'small muted', text: QUESTIONS.length + ' questions officielles (blocs ' + BLOCS.join(', ') + '), extraites des PDF du Govern d’Andorra.' }),
        el('p', { class: 'small muted', text: 'Format d’examen : ' + CFG.exam.questions + ' questions, ' + CFG.exam.passMark + ' bonnes réponses pour réussir, ' + CFG.exam.minutes + ' min.' }),
        el('p', { class: 'small muted', text: 'Répétition espacée : FSRS, l’algorithme d’Anki.' }),
        Object.keys(EXPL).length
          ? el('p', { class: 'small muted', text: 'Explications rédigées par IA à partir du Codi de la circulació (Llei 12/2021) et relues par une seconde IA, pour ' + Object.keys(EXPL).length + ' questions. La bonne réponse officielle fait toujours foi.' })
          : null,
        el('p', { class: 'small muted', text: 'Raccourcis clavier : A, B, C (ou 1, 2, 3) pour répondre, Entrée pour continuer.' })));
    refreshOfflineCount();
  }

  // ---------- Démarrage ----------

  history.replaceState(null, '');
  showHome();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Mode hors-ligne indisponible', e));
  }
})();

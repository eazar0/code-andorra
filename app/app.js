// Interface de l'application. La logique de révision est dans core.js.
(function () {
  'use strict';

  const STORE_KEY = 'permis-andorra-v1';
  const EXAM_KEY = 'permis-andorra-exam-v1';
  const LETTERS = 'ABCD';
  const SECONDS_PER_QUESTION = 15; // pour afficher une durée indicative
  const NEW_PER_DAY_CHOICES = [20, 40, 60, 100];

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
      const p = Core.validateProgress(JSON.parse(raw));
      const moved = Core.applyAliases(p, ALIASES);
      if (moved) {
        console.info('Progression reportée depuis ' + moved + ' doublon(s) fusionné(s)');
        try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch (e) { console.error('Report des doublons non enregistré', e); }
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
    const est = Core.estimate(QUESTIONS, progress, CFG);
    const errors = Core.errorQuestions(QUESTIONS, progress).length;
    const pendingExam = loadExam();
    const lastExam = progress.exams[progress.exams.length - 1];

    const hero = todo > 0
      ? el('section', { class: 'card hero' },
          el('p', { class: 'eyebrow', text: 'Révision du jour' }),
          el('h2', { text: plural(todo, 'question', 'questions') }),
          el('p', { class: 'muted' },
            [plan.due.length ? plural(plan.due.length, 'à revoir', 'à revoir') : null,
             plan.fresh.length ? plural(plan.fresh.length, 'nouvelle', 'nouvelles') : null].filter(Boolean).join(' · '),
            ' · environ ' + minutesFor(todo) + ' min'),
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
        el('p', { class: 'small muted', text: 'Il faut ' + CFG.exam.passMark + '/' + CFG.exam.questions + '. Estimation d’après tes réponses ; les examens blancs la confirment.' }));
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
      tile('📚', 'Par bloc', BLOCS.length + ' blocs', showBlocs),
      tile('⚙️', 'Paramètres', 'Sauvegarde, rythme', showSettings));

    screen('Code Andorra', { home: true, name: 'home' }, examBanner, hero, readiness, stats, tiles);
    keyHandler = (e) => {
      if (e.key === 'Enter') { startDaily(); return true; }
      return false;
    };
  }

  // ---------- Séries de questions (jour, bloc, erreurs) ----------

  // source() renvoie les ids de la prochaine série ; null/[] s'il n'y a plus rien.
  // daily : en fin de série, proposer de continuer au-delà de l'objectif du jour.
  function startSession(title, ids, source, daily) {
    if (!ids.length) { showHome(); return; }
    const s = {
      title: title,
      items: ids.slice(),
      index: 0,
      done: new Set(),      // ids déjà notés dans cette série (seul le 1er essai compte)
      requeued: new Set(),
      results: [],
      source: source,
      daily: !!daily,
    };
    renderQuestion(s);
  }

  // Révisions dues et nouvelles questions du jour ; une fois l'objectif atteint,
  // l'entraînement continue sans limite (Core.extraBatch).
  function startDaily() {
    const run = () => {
      const plan = Core.dailyPlan(QUESTIONS, progress, today(), CFG, Math.random);
      const batch = Core.nextBatch(plan, CFG.sessionSize, Math.random);
      return (batch.length ? batch : Core.extraBatch(QUESTIONS, progress, CFG.sessionSize, Math.random)).map((q) => q.id);
    };
    startSession('Révision du jour', run(), run, true);
  }

  function startBloc(bloc) {
    const run = () => Core.blocBatch(QUESTIONS, progress, today(), bloc, CFG.sessionSize, Math.random).map((q) => q.id);
    const ids = run();
    if (!ids.length) {
      // Tout le bloc est vu et rien n'est dû : révision libre d'une série au hasard.
      const all = Core.shuffle(QUESTIONS.filter((q) => q.bloc === bloc), Math.random).slice(0, CFG.sessionSize).map((q) => q.id);
      startSession('Bloc ' + bloc, all, null);
      return;
    }
    startSession('Bloc ' + bloc, ids, run);
  }

  function startErrors() {
    const run = () => Core.errorQuestions(QUESTIONS, progress).slice(0, CFG.sessionSize).map((q) => q.id);
    const ids = run();
    if (!ids.length) {
      screen('Mes erreurs', { name: 'errors' },
        el('section', { class: 'card empty' },
          el('p', { class: 'empty-icon', text: '🎉' }),
          el('h2', { text: 'Aucune erreur à reprendre' }),
          el('p', { class: 'muted', text: 'Les questions ratées apparaîtront ici jusqu’à ce que tu les réussisses.' }),
          el('button', { class: 'btn secondary', type: 'button', onclick: goHome, text: 'Retour à l’accueil' })));
      return;
    }
    startSession('Mes erreurs', ids, run);
  }

  function renderQuestion(s) {
    const q = byId.get(s.items[s.index]);
    const isNew = !progress.q[q.id];
    const order = Core.optionOrder(q, Math.random);
    let answered = false;

    const total = s.items.length;
    const head = el('div', { class: 'qhead' },
      el('span', { text: 'Question ' + (s.index + 1) + ' / ' + total }),
      isNew ? el('span', { class: 'pill', text: 'Nouvelle' }) : null,
      s.requeued.has(q.id) && s.done.has(q.id) ? el('span', { class: 'pill warn', text: 'Deuxième essai' }) : null);

    const feedback = el('div', { class: 'feedback', 'aria-live': 'polite' });
    const nextBtn = el('button', { class: 'btn primary big', type: 'button', onclick: () => next(), text: 'Continuer' });
    const actionBar = el('div', { class: 'actionbar', hidden: true }, el('div', { class: 'stack' }, feedback, nextBtn));

    const buttons = order.map((orig, pos) =>
      el('button', { class: 'option', type: 'button', onclick: () => choose(pos) },
        el('span', { class: 'letter', text: LETTERS[pos] }),
        el('span', { class: 'otext', text: q.o[orig] })));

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
      if (!s.done.has(q.id)) {
        s.done.add(q.id);
        Core.recordAnswer(progress, q.id, correct, today(), CFG);
        saveProgress();
        s.results.push({ id: q.id, correct: correct });
        if (!correct && !s.requeued.has(q.id)) {
          s.requeued.add(q.id);
          s.items.push(q.id); // on la repose en fin de série
        }
      }
      const correctPos = order.indexOf(q.a);
      feedback.textContent = '';
      feedback.className = 'feedback ' + (correct ? 'ok' : 'ko');
      feedback.appendChild(el('strong', { text: correct ? '✓ Bonne réponse' : '✗ La bonne réponse est ' + LETTERS[correctPos] }));
      if (!correct && s.requeued.has(q.id) && s.items.lastIndexOf(q.id) > s.index) {
        feedback.appendChild(el('span', { text: 'Tu la reverras à la fin de la série.' }));
      }
      actionBar.hidden = false;
      nextBtn.focus({ preventScroll: true });
      preloadImage(byId.get(s.items[s.index + 1]));
    }

    function next() {
      s.index += 1;
      if (s.index < s.items.length) renderQuestion(s);
      else renderSessionEnd(s);
    }

    screen(s.title, { name: 'quiz' },
      el('div', { class: 'quiz' },
        bar(s.index / total, 'thin'),
        head,
        el('article', { class: 'card qcard' },
          questionImage(q),
          el('h2', { class: 'qtext', text: q.q })),
        el('div', { class: 'options' }, buttons)),
      actionBar);
    preloadImage(byId.get(s.items[s.index + 1]));

    keyHandler = (e) => {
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
    const nextIds = s.source ? s.source() : [];

    const list = wrong.length
      ? el('section', { class: 'card' },
          el('h3', { text: 'À retenir' }),
          el('ul', { class: 'review' }, wrong.map((q) => el('li', {},
            q.img ? el('img', { class: 'thumb', src: 'img/' + q.img, alt: '', loading: 'lazy' }) : null,
            el('div', {},
              el('p', { class: 'rq', text: q.q }),
              el('p', { class: 'ra ok', text: '✓ ' + q.o[q.a] }))))),
          el('p', { class: 'small muted', text: 'Ces questions reviendront demain.' }))
      : null;

    screen(s.title, { name: 'end' },
      el('section', { class: 'card hero' },
        el('p', { class: 'eyebrow', text: s.daily && dailyGoalReached() ? 'Objectif du jour atteint ✓' : 'Série terminée' }),
        el('h2', { text: ok + ' / ' + firstTry.length + ' du premier coup' }),
        bar(firstTry.length ? ok / firstTry.length : 0, ok === firstTry.length ? 'good' : 'mid'),
        el('div', { class: 'row' },
          nextIds && nextIds.length
            ? el('button', { class: 'btn primary big', type: 'button', onclick: () => startSession(s.title, nextIds, s.source, s.daily), text: 'Série suivante' })
            : null,
          el('button', { class: 'btn secondary big', type: 'button', onclick: goHome, text: 'Accueil' }))),
      list);
    keyHandler = (e) => {
      if (e.key === 'Enter') {
        if (nextIds && nextIds.length) startSession(s.title, nextIds, s.source, s.daily); else goHome();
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
        const due = Core.dueQuestions(QUESTIONS, progress, t, b.bloc).length;
        return el('button', { class: 'card listitem', type: 'button', onclick: () => startBloc(b.bloc) },
          el('div', { class: 'li-head' },
            el('strong', { text: 'Bloc ' + b.bloc }),
            el('span', { class: 'muted', text: b.mastered + '/' + b.total + ' maîtrisées' })),
          bar(b.mastered / b.total, 'good'),
          el('span', { class: 'small muted', text: [b.total - b.seen ? plural(b.total - b.seen, 'jamais vue', 'jamais vues') : 'Tout vu', due ? plural(due, 'à revoir', 'à revoir') : null].filter(Boolean).join(' · ') }));
      })));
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
            ? el('button', { class: 'btn primary big', type: 'button', onclick: () => startSession('Erreurs de l’examen', mistakes.map((m) => m.q.id), null), text: 'Revoir mes erreurs' })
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
        data = Core.validateProgress(JSON.parse(reader.result));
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

  function showSettings() {
    const current = Core.newPerDay(progress, CFG);
    const unseen = QUESTIONS.length - Object.keys(progress.q).length;
    const fileInput = el('input', { type: 'file', accept: 'application/json,.json', hidden: true,
      onchange: (e) => { const f = e.target.files[0]; if (f) restoreBackup(f); e.target.value = ''; } });

    screen('Paramètres', { name: 'settings' },
      el('section', { class: 'card' },
        el('h3', { text: 'Nouvelles questions par jour' }),
        el('div', { class: 'segmented', role: 'radiogroup' }, NEW_PER_DAY_CHOICES.map((v) =>
          el('button', { type: 'button', role: 'radio', 'aria-checked': String(v === current), class: v === current ? 'on' : '',
            onclick: () => { progress.settings.newPerDay = v; saveProgress(); showSettings(); }, text: String(v) }))),
        el('p', { class: 'small muted', text: unseen
          ? 'À ce rythme, tu auras vu toutes les questions dans environ ' + plural(Math.ceil(unseen / current), 'jour', 'jours') + ' (plus les révisions).'
          : 'Tu as vu toutes les questions.' })),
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
        el('p', { class: 'small muted', text: 'Format d’examen utilisé : ' + CFG.exam.questions + ' questions, ' + CFG.exam.passMark + ' bonnes réponses pour réussir, ' + CFG.exam.minutes + ' min. À confirmer auprès de ton auto-école.' }),
        el('p', { class: 'small muted', text: 'Raccourcis clavier : A, B, C (ou 1, 2, 3) pour répondre, Entrée pour continuer.' })));
  }

  // ---------- Démarrage ----------

  history.replaceState(null, '');
  showHome();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Mode hors-ligne indisponible', e));
  }
})();

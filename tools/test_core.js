// Tests de la logique de révision. Lancer : node --test tools/test_core.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Core = require(path.join(__dirname, '..', 'app', 'core.js'));

// Charge config.js et data.js (qui écrivent dans window.*).
global.window = {};
require(path.join(__dirname, '..', 'app', 'config.js'));
require(path.join(__dirname, '..', 'app', 'data.js'));
const CFG = window.CONFIG;
const QUESTIONS = window.QUESTIONS;
const ALIASES = window.QUESTION_ALIASES;

// Questions sans image dans les PDF (mise en page pleine largeur). Audit du 2026-11-26.
const NO_IMAGE_IDS = new Set(['1302', '1385', '1394', '1629', '1726', '1735', '1982', '2007', '2104', '2105', '2173',
  '2243', '2527', '2594', '2595', '2597', '2600', '2601', '2602', '2669', '2686', '3915']);

function seeded(seed) { // mulberry32
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const Q = (id, bloc, extra) => Object.assign({ id: id, bloc: bloc || 'C', q: 'q' + id, o: ['a', 'b', 'c'], a: 0, img: null, fixed: false }, extra);

test('data.js : toutes les questions sont bien formées', () => {
  assert.ok(QUESTIONS.length > 2000);
  const ids = new Set();
  for (const q of QUESTIONS) {
    assert.ok(!ids.has(q.id), 'id en double ' + q.id);
    ids.add(q.id);
    assert.ok(q.q.length > 3, 'énoncé ' + q.id);
    assert.ok(q.o.length === 2 || q.o.length === 3, 'options ' + q.id);
    assert.ok(q.o.every((o) => o.length > 0), 'option vide ' + q.id);
    assert.ok(Number.isInteger(q.a) && q.a >= 0 && q.a < q.o.length, 'réponse ' + q.id);
    if (NO_IMAGE_IDS.has(q.id)) assert.equal(q.img, null, 'image inattendue ' + q.id);
    else assert.match(q.img, /^[0-9a-f]{12}\.jpg$/, 'image ' + q.id);
  }
});

test('data.js : aucun doublon (même énoncé, mêmes options, même bonne réponse)', () => {
  const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const seen = new Map();
  for (const q of QUESTIONS) {
    const key = [norm(q.q), q.o.map(norm).sort().join('|'), norm(q.o[q.a])].join('#');
    assert.ok(!seen.has(key), 'doublon ' + seen.get(key) + ' / ' + q.id);
    seen.set(key, q.id);
  }
});

test('data.js : chaque doublon fusionné renvoie vers une question existante', () => {
  const ids = new Set(QUESTIONS.map((q) => q.id));
  assert.ok(Object.keys(ALIASES).length > 0);
  for (const [oldId, newId] of Object.entries(ALIASES)) {
    assert.ok(!ids.has(oldId), 'question retirée encore présente ' + oldId);
    assert.ok(ids.has(newId), 'cible absente ' + newId);
  }
});

test('data.js : chaque image référencée existe', () => {
  const fs = require('node:fs');
  for (const q of QUESTIONS.filter((x) => x.img)) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'app', 'img', q.img)), 'image manquante ' + q.img);
  }
});

test('dayNumber change à minuit local', () => {
  const a = Core.dayNumber(new Date(2026, 0, 10, 23, 59));
  const b = Core.dayNumber(new Date(2026, 0, 11, 0, 1));
  assert.equal(b - a, 1);
});

// Vecteurs de py-fsrs 6.3.3 (tests/test_basic.py), paramètres par défaut.
test('FSRS : test_memo_state de py-fsrs (S et D après 6 révisions)', () => {
  let m = null;
  for (const [g, days] of [[1, 0], [3, 0], [3, 1], [3, 3], [3, 8], [3, 21]]) m = Core.fsrsNext(m, g, days, CFG.fsrs);
  assert.ok(Math.abs(m.s - 53.62691) < 1e-4, 'S ' + m.s);
  assert.ok(Math.abs(m.d - 6.3574867) < 1e-4, 'D ' + m.d);
});

test('FSRS : test_repeated_correct_reviews de py-fsrs (difficulté plancher)', () => {
  let m = null;
  for (let i = 0; i < 10; i++) m = Core.fsrsNext(m, 4, 0, CFG.fsrs);
  assert.equal(m.d, 1);
});

test('FSRS : une bonne réponse le même jour ne fait pas baisser la stabilité', () => {
  const m = Core.fsrsNext(null, 3, 0, CFG.fsrs);
  assert.ok(Core.fsrsNext(m, 2, 0, CFG.fsrs).s >= m.s);
  assert.ok(Core.fsrsNext(m, 3, 0, CFG.fsrs).s >= m.s);
});

test('FSRS : intervalles croissants si juste, retour rapide si faux', () => {
  const p = Core.emptyProgress();
  let s = Core.recordAnswer(p, '1', true, 100, CFG);
  assert.equal(s.due, 102);                                  // py-fsrs : 2 jours
  s = Core.recordAnswer(p, '1', true, 102, CFG);
  assert.equal(s.due, 113);                                  // puis 11
  s = Core.recordAnswer(p, '1', true, 113, CFG);
  assert.equal(s.due, 159);                                  // puis 46
  s = Core.recordAnswer(p, '1', false, 159, CFG);
  assert.ok(s.due - 159 <= 3, 'revue vite après une erreur');
  assert.equal(s.last, false);
  assert.equal(s.lapses, 1);
  assert.equal(s.seen, 4);
  assert.equal(s.ok, 3);
});

test('FSRS : ratée puis réussie dans la même série -> revue le lendemain', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', false, 10, CFG);
  const s = Core.recordAnswer(p, '1', true, 10, CFG);
  assert.equal(s.due, 11);
  assert.equal(s.lapses, 1, 'l’erreur du premier coup compte pour les pièges');
  assert.equal(Core.newSeenToday(p, 10), 1);
});

test('mémorisation : 1 juste après la révision, décroît ensuite', () => {
  const p = Core.emptyProgress();
  const s = Core.recordAnswer(p, '1', true, 0, CFG);
  assert.equal(Core.recall(s, 0, CFG), 1);
  assert.ok(Math.abs(Core.recall(s, 0 + Math.round(s.s), CFG) - CFG.fsrs.desiredRetention) < 0.03);
  assert.ok(Core.recall(s, 30, CFG) < Core.recall(s, 5, CFG));
});

test('nouvelle ratée -> marquée fausse et compte dans les nouvelles du jour', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', false, 50, CFG);
  Core.recordAnswer(p, '2', true, 50, CFG);
  Core.recordAnswer(p, '2', true, 50, CFG); // déjà vue : ne compte pas
  assert.equal(p.q['1'].last, false);
  assert.equal(Core.newSeenToday(p, 50), 2);
  assert.equal(Core.newSeenToday(p, 51), 0);
  assert.deepEqual(p.firstTry, { n: 2, c: 1 });
});

test('examen blanc : ne consomme pas le quota de nouvelles questions', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', true, 7, CFG, { exam: true });
  assert.equal(Core.newSeenToday(p, 7), 0);
  assert.equal(p.q['1'].due, 9);
});

test('série de jours consécutifs', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', true, 10, CFG);
  Core.recordAnswer(p, '2', true, 10, CFG);
  Core.recordAnswer(p, '3', true, 11, CFG);
  assert.equal(p.streak.count, 2);
  Core.recordAnswer(p, '4', true, 14, CFG);
  assert.equal(p.streak.count, 1);
  const qs = [Q('1'), Q('2')];
  assert.equal(Core.globalStats(qs, p, 15, CFG).streak, 1);
  assert.equal(Core.globalStats(qs, p, 16, CFG).streak, 0);
});

test('plan du jour : révisions dues puis jamais vues, limitées par les réglages', () => {
  const qs = Array.from({ length: 100 }, (_, i) => Q(String(i + 1)));
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', false, 9, CFG);  // due le 10
  Core.recordAnswer(p, '2', true, 9, CFG);   // due plus tard
  assert.ok(p.q['2'].due > 10);
  const plan = Core.dailyPlan(qs, p, 10, CFG, seeded(1));
  assert.deepEqual(plan.due.map((q) => q.id), ['1'], 'seules les révisions dues');
  assert.equal(plan.sprint, false);
  assert.equal(plan.fresh.length, CFG.newPerDay);
  assert.ok(plan.fresh.every((q) => !p.q[q.id]), 'nouvelles : aucune question déjà vue');

  p.settings.newPerDay = 5;
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1)).fresh.length, 5);
  for (let i = 10; i < 15; i++) Core.recordAnswer(p, String(i), true, 10, CFG);
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1)).fresh.length, 0, 'objectif atteint');
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1), 20).fresh.length, 20, 'continuer au-delà');
  p.settings.newPerDay = 'unlimited';
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1)).fresh.length, 100 - 7, 'illimité : toutes les jamais vues');

  Core.recordAnswer(p, '1', true, 10, CFG);
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1)).due.length, 0, 'révision faite : plus due aujourd’hui');
});

test('plafond de révisions par jour : les plus fragiles d’abord, compteur du jour', () => {
  const qs = Array.from({ length: 10 }, (_, i) => Q(String(i)));
  const p = Core.emptyProgress();
  qs.forEach((q, i) => Core.recordAnswer(p, q.id, i !== 0, 0, CFG)); // '0' ratée : la plus fragile
  p.settings.maxReviewsPerDay = 3;
  assert.equal(Core.dailyReviewCap(p, CFG), 3);
  const day = 30; // tout est dû
  const plan = Core.dailyPlan(qs, p, day, CFG, seeded(1));
  assert.equal(plan.due.length, 3);
  assert.equal(plan.due[0].id, '0', 'la plus oubliée en premier');

  Core.recordAnswer(p, '0', false, day, CFG);
  Core.recordAnswer(p, '0', true, day, CFG, { relearn: true }); // reprise : ne compte pas
  Core.recordAnswer(p, '1', true, day, CFG, { exam: true });   // examen blanc : ne compte pas
  assert.equal(Core.reviewsDoneToday(p, day), 1);
  assert.equal(Core.dailyPlan(qs, p, day, CFG, seeded(1)).due.length, 2, 'reste 2 révisions sur 3');
  Core.recordAnswer(p, '2', true, day, CFG);
  Core.recordAnswer(p, '3', true, day, CFG);
  assert.equal(Core.dailyPlan(qs, p, day, CFG, seeded(1)).due.length, 0, 'plafond atteint');
  assert.equal(Core.reviewsDoneToday(p, day + 1), 0, 'compteur remis à zéro le lendemain');
  assert.ok(Core.dailyPlan(qs, p, day + 1, CFG, seeded(1)).due.length > 0);

  p.settings.maxReviewsPerDay = 'unlimited';
  assert.equal(Core.dailyReviewCap(p, CFG), Infinity);
  delete p.settings.maxReviewsPerDay;
  assert.equal(Core.dailyReviewCap(p, CFG), CFG.maxReviewsPerDay, 'valeur de config.js par défaut');
});

test('sprint avant l’examen : nouvelles d’abord tant qu’il en reste, révisions ensuite', () => {
  const qs = Array.from({ length: 40 }, (_, i) => Q(String(i)));
  const p = Core.emptyProgress();
  const day = Core.dayFromISO('2027-03-10');
  for (let i = 0; i < 10; i++) Core.recordAnswer(p, String(i), false, day - 5, CFG);
  assert.equal(Core.sprintMode(qs, p, day, CFG), false, 'sans date d’examen');
  p.settings.examDate = new Date((day + CFG.sprintDays) * 86400000).toISOString().slice(0, 10);
  assert.equal(Core.daysLeft(p, day), CFG.sprintDays);
  assert.equal(Core.sprintMode(qs, p, day - 1, CFG), false, 'trop tôt');
  const plan = Core.dailyPlan(qs, p, day, CFG, seeded(1));
  assert.equal(plan.sprint, true);
  assert.equal(plan.due.length, 10, 'les révisions restent dans l’objectif du jour');
  const batch = Core.nextBatch(plan, 30, seeded(2));
  assert.equal(batch.length, 30);
  assert.equal(batch.filter((q) => !p.q[q.id]).length, 30, 'série remplie de nouvelles d’abord');
  for (let i = 10; i < 40; i++) Core.recordAnswer(p, String(i), true, day, CFG);
  assert.equal(Core.sprintMode(qs, p, day, CFG), false, 'tout est vu : plus de sprint');
});

test('rythme automatique : jamais vues réparties jusqu’à l’examen', () => {
  const qs = Array.from({ length: 100 }, (_, i) => Q(String(i + 1)));
  const p = Core.emptyProgress();
  const today = Core.dayFromISO('2026-11-27');
  p.settings.newPerDay = 'auto';
  assert.equal(Core.dailyNewQuota(qs, p, today, CFG), CFG.newPerDay, 'sans date : valeur par défaut');
  p.settings.examDate = '2026-12-02';
  assert.equal(Core.daysLeft(p, today), 5);
  assert.equal(Core.dailyNewQuota(qs, p, today, CFG), 20);
  for (let i = 1; i <= 20; i++) Core.recordAnswer(p, String(i), true, today, CFG);
  assert.equal(Core.dailyNewQuota(qs, p, today, CFG), 20, 'stable dans la journée');
  assert.equal(Core.dailyPlan(qs, p, today, CFG, seeded(1)).fresh.length, 0);
  assert.equal(Core.dailyNewQuota(qs, p, today + 1, CFG), 20, 'lendemain : 80 sur 4 jours');
  assert.equal(Core.dailyNewQuota(qs, p, today + 5, CFG), Infinity, 'le jour J : sans limite');
});

test('taille de série et date d’examen', () => {
  const p = Core.emptyProgress();
  assert.equal(Core.sessionSize(p, CFG), CFG.sessionSize);
  p.settings.sessionSize = 40;
  assert.equal(Core.sessionSize(p, CFG), 40);
  p.settings.sessionSize = 'unlimited';
  assert.equal(Core.sessionSize(p, CFG), Infinity);
  assert.equal(Core.dayFromISO('2026-02-30'), null);
  assert.equal(Core.dayFromISO('bonjour'), null);
  assert.equal(Core.dayFromISO('0002-12-02'), null, 'année en cours de saisie');
  assert.equal(Core.dayFromISO('2026-12-02') - Core.dayFromISO('2026-11-27'), 5);
  assert.equal(Core.daysLeft(p, 0), null);
});

test('reprise dans la série : FSRS mis à jour, la question reste dans « Mes erreurs »', () => {
  const qs = [Q('1')];
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', true, 0, CFG);
  Core.recordAnswer(p, '1', false, 5, CFG);
  const before = p.q['1'].s;
  const s = Core.recordAnswer(p, '1', true, 5, CFG, { relearn: true });
  assert.ok(s.s >= before, 'stabilité mise à jour');
  assert.equal(s.last, false);
  assert.equal(s.lapses, 1);
  assert.deepEqual(Core.errorQuestions(qs, p).map((q) => q.id), ['1']);
  Core.recordAnswer(p, '1', false, 5, CFG, { relearn: true });
  assert.equal(p.q['1'].lapses, 1, 'une seule erreur comptée par série');
  Core.recordAnswer(p, '1', true, 6, CFG);
  assert.equal(Core.errorQuestions(qs, p).length, 0, 'réussie le lendemain : sortie des erreurs');
});

test('pièges : ratées au moins N fois, les plus ratées d’abord', () => {
  const qs = [Q('1'), Q('2'), Q('3')];
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', false, 0, CFG);
  Core.recordAnswer(p, '1', false, 1, CFG);
  for (let d = 0; d < 3; d++) Core.recordAnswer(p, '2', false, d, CFG);
  Core.recordAnswer(p, '3', false, 0, CFG);
  assert.deepEqual(Core.leechQuestions(qs, p, CFG).map((q) => q.id), ['2', '1']);
});

test('révision finale : les moins bien retenues pour le jour J, hors celles vues aujourd’hui', () => {
  const qs = [Q('1'), Q('2'), Q('3')];
  const p = Core.emptyProgress();
  p.settings.examDate = '2026-12-02';
  const exam = Core.dayFromISO('2026-12-02');
  Core.recordAnswer(p, '1', false, exam - 3, CFG);
  Core.recordAnswer(p, '2', true, exam - 3, CFG);
  Core.recordAnswer(p, '3', false, exam - 1, CFG);
  const ids = Core.finalBatch(qs, p, exam - 1, CFG, 1, seeded(1)).map((q) => q.id);
  assert.deepEqual(ids, ['1']);
});

test('questions à chiffres : bonne réponse contenant un chiffre', () => {
  const qs = [Q('1', 'C', { o: ['50 m', 'b', 'c'], a: 0 }), Q('2', 'C', { o: ['a', '90 km/h', 'c'], a: 0 })];
  assert.deepEqual(Core.numberQuestions(qs).map((q) => q.id), ['1']);
  assert.ok(Core.numberQuestions(QUESTIONS).length > 100);
});

test('série : au plus N questions, révisions prioritaires', () => {
  const plan = { due: [Q('1'), Q('2')], fresh: Array.from({ length: 30 }, (_, i) => Q('n' + i)) };
  const batch = Core.nextBatch(plan, 20, seeded(2));
  assert.equal(batch.length, 20);
  assert.ok(batch.some((q) => q.id === '1') && batch.some((q) => q.id === '2'));
});

test('entraînement libre : nouvelles d’abord, puis les plus fragiles, jamais vide', () => {
  const qs = Array.from({ length: 30 }, (_, i) => Q(String(i)));
  const p = Core.emptyProgress();
  for (let i = 0; i < 25; i++) Core.recordAnswer(p, String(i), true, 0, CFG);
  const first = Core.extraBatch(qs, p, 0, CFG, 20, seeded(5));
  assert.deepEqual(first.map((q) => q.id).sort(), ['25', '26', '27', '28', '29']);
  for (let i = 25; i < 30; i++) Core.recordAnswer(p, String(i), true, 0, CFG);
  Core.recordAnswer(p, '7', false, 1, CFG);
  Core.recordAnswer(p, '8', true, 1, CFG); // mieux retenue
  const weak = Core.extraBatch(qs, p, 20, CFG, 3, seeded(6)).map((q) => q.id);
  assert.equal(weak.length, 3);
  assert.ok(weak.includes('7'), 'la question ratée est prioritaire');
  assert.ok(!weak.includes('8'), 'la question la mieux sue passe après');
});

test('série par bloc : uniquement le bloc demandé', () => {
  const qs = [Q('1', 'C'), Q('2', 'D'), Q('3', 'C')];
  const p = Core.emptyProgress();
  const batch = Core.blocBatch(qs, p, 0, CFG, 'C', 20, seeded(3));
  assert.deepEqual(batch.map((q) => q.id).sort(), ['1', '3']);
  ['1', '2', '3'].forEach((id) => Core.recordAnswer(p, id, true, 0, CFG));
  assert.deepEqual(Core.blocBatch(qs, p, 0, CFG, 'C', 20, seeded(3)).map((q) => q.id).sort(), ['1', '3'], 'tout vu : jamais vide');
});

test('mes erreurs : dernière réponse fausse, la plus récente d’abord', () => {
  const qs = [Q('1'), Q('2'), Q('3')];
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', false, 1, CFG);
  Core.recordAnswer(p, '2', false, 5, CFG);
  Core.recordAnswer(p, '3', false, 3, CFG);
  Core.recordAnswer(p, '3', true, 4, CFG);
  assert.deepEqual(Core.errorQuestions(qs, p).map((q) => q.id), ['2', '1']);
});

test('ordre des réponses : mélangé sauf questions à ordre fixe', () => {
  const fixed = Q('1', 'C', { fixed: true });
  for (let s = 0; s < 20; s++) assert.deepEqual(Core.optionOrder(fixed, seeded(s)), [0, 1, 2]);
  const orders = new Set();
  for (let s = 0; s < 50; s++) {
    const o = Core.optionOrder(Q('2'), seeded(s));
    assert.deepEqual([...o].sort(), [0, 1, 2]);
    orders.add(o.join());
  }
  assert.ok(orders.size > 1);
  assert.deepEqual([...Core.optionOrder(Q('3', 'C', { o: ['x', 'y'] }), seeded(1))].sort(), [0, 1]);
});

test('examen : tirage sans doublon et correction', () => {
  const exam = Core.pickExam(QUESTIONS, CFG.exam.questions, seeded(4));
  assert.equal(exam.length, CFG.exam.questions);
  assert.equal(new Set(exam.map((q) => q.id)).size, exam.length);
  const allRight = exam.map((q) => q.a);
  assert.deepEqual(Core.gradeExam(exam, allRight, CFG.exam.passMark), { score: exam.length, total: exam.length, passed: true });
  const fiveWrong = allRight.map((a, i) => (i < 5 ? null : a));
  assert.equal(Core.gradeExam(exam, fiveWrong, CFG.exam.passMark).passed, exam.length - 5 >= CFG.exam.passMark);
  const sixWrong = allRight.map((a, i) => (i < 6 ? (a + 1) % exam[i].o.length : a));
  assert.equal(Core.gradeExam(exam, sixWrong, CFG.exam.passMark).score, exam.length - 6);
});

test('loi binomiale', () => {
  assert.equal(Core.binomialAtLeast(40, 0.5, 0), 1);
  assert.equal(Core.binomialAtLeast(40, 0.5, 41), 0);
  assert.ok(Math.abs(Core.binomialAtLeast(40, 0.5, 20) - 0.5627) < 1e-3);
  assert.ok(Math.abs(Core.binomialAtLeast(40, 0.9, 35) - 0.7937) < 1e-3);
});

test('estimation : masquée avant le seuil, croissante avec la maîtrise', () => {
  const qs = Array.from({ length: 200 }, (_, i) => Q(String(i)));
  const p = Core.emptyProgress();
  assert.equal(Core.estimate(qs, p, 0, CFG).ready, false);
  for (let i = 0; i < CFG.estimateMinAnswers; i++) Core.recordAnswer(p, String(i), i % 2 === 0, 0, CFG);
  const e1 = Core.estimate(qs, p, 0, CFG);
  assert.equal(e1.ready, true);
  assert.equal(e1.horizon, 'week');
  for (let i = 0; i < 200; i++) for (const d of [1, 3, 14, 60]) Core.recordAnswer(p, String(i), true, d, CFG);
  const e2 = Core.estimate(qs, p, 60, CFG);
  assert.ok(e2.expectedScore > e1.expectedScore);
  assert.ok(e2.passProbability > 0.9);
  p.settings.examDate = '2026-12-02';
  assert.equal(Core.estimate(qs, p, Core.dayFromISO('2026-11-30'), CFG).horizon, 'exam');
});

test('validation des sauvegardes', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', true, 0, CFG);
  assert.doesNotThrow(() => Core.validateProgress(JSON.parse(JSON.stringify(p)), CFG));
  assert.throws(() => Core.validateProgress(null, CFG), /illisible/);
  assert.throws(() => Core.validateProgress({ version: 99 }, CFG), /version/);
  assert.throws(() => Core.validateProgress(Object.assign(Core.emptyProgress(), { q: { 1: { s: 'x', d: 5, due: 1, lastDay: 0 } } }), CFG), /mal formée/);
});

test('ancienne progression (boîtes de Leitner) convertie pour FSRS', () => {
  const v1 = {
    version: 1,
    q: {
      a: { b: 3, due: 117, seen: 3, ok: 3, last: true, lastDay: 110 },
      b: { b: 1, due: 111, seen: 2, ok: 1, last: false, lastDay: 110 },
    },
    daily: { day: 110, newCount: 2 }, streak: { lastDay: 110, count: 4 }, firstTry: { n: 2, c: 1 }, exams: [], settings: { newPerDay: 60 },
  };
  assert.throws(() => Core.validateProgress(Object.assign({}, v1, { q: { x: { b: 'x', due: 1, lastDay: 0 } } }), CFG), /mal formée/);
  const p = Core.validateProgress(JSON.parse(JSON.stringify(v1)), CFG);
  assert.equal(p.version, 2);
  assert.equal(p.q.a.s, 7, 'stabilité = intervalle programmé');
  assert.equal(p.q.a.due, 117, 'date due conservée');
  assert.equal(p.q.b.lapses, 1);
  assert.ok(p.q.b.d > p.q.a.d, 'ratée en dernier : plus difficile');
  assert.equal(p.settings.newPerDay, 60);
  assert.equal(p.streak.count, 4);
  const s = Core.recordAnswer(p, 'a', true, 117, CFG);
  assert.ok(s.due > 117 + 7, 'continue normalement avec FSRS');
});

test('explanations.js : chaque explication correspond à une question et à ses réponses', () => {
  require(path.join(__dirname, '..', 'app', 'explanations.js'));
  const EX = window.EXPLANATIONS, THEMES = window.EXPLANATION_THEMES;
  const byId = new Map(QUESTIONS.map((q) => [q.id, q]));
  assert.ok(Object.keys(EX).length > 0);
  for (const [id, e] of Object.entries(EX)) {
    const q = byId.get(id);
    assert.ok(q, 'question inconnue ' + id);
    assert.ok(e.c.length > 10, 'explication vide ' + id);
    assert.ok(THEMES[e.t], 'thème inconnu ' + id);
    const wrong = q.o.map((_, i) => i).filter((i) => i !== q.a);
    assert.deepEqual(Object.keys(e.w).map(Number).sort(), wrong, 'mauvaises réponses ' + id);
  }
});

test('doublons fusionnés : la progression est reportée sur la question conservée', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, 'old1', true, 5, CFG);           // seule révisée -> déplacée
  Core.recordAnswer(p, 'old2', false, 9, CFG);          // plus récente que keep2 -> l'emporte
  Core.recordAnswer(p, 'keep2', true, 3, CFG);
  Core.recordAnswer(p, 'old3', true, 1, CFG);           // plus ancienne que keep3 -> écartée
  Core.recordAnswer(p, 'keep3', false, 4, CFG);
  Core.recordAnswer(p, 'other', true, 2, CFG);          // sans alias -> intacte
  const other = p.q.other;
  const moved = Core.applyAliases(p, { old1: 'keep1', old2: 'keep2', old3: 'keep3', unknown: 'x' });
  assert.equal(moved, 3);
  assert.deepEqual(Object.keys(p.q).sort(), ['keep1', 'keep2', 'keep3', 'other']);
  assert.equal(p.q.keep1.lastDay, 5);
  assert.equal(p.q.keep2.lastDay, 9);
  assert.equal(p.q.keep2.last, false);
  assert.equal(p.q.keep3.lastDay, 4);
  assert.equal(p.q.other, other);
  assert.equal(Core.applyAliases(p, { old1: 'keep1' }), 0);
  assert.equal(Core.applyAliases(p, undefined), 0);
});

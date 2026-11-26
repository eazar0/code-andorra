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

test('Leitner : nouvelle réussie -> boîte 2, puis monte, erreur -> boîte 1', () => {
  const p = Core.emptyProgress();
  let s = Core.recordAnswer(p, '1', true, 100, CFG);
  assert.equal(s.b, CFG.newCorrectBox);
  assert.equal(s.due, 100 + CFG.intervals[CFG.newCorrectBox - 1]);
  s = Core.recordAnswer(p, '1', true, 103, CFG);
  assert.equal(s.b, 3);
  assert.equal(s.due, 103 + CFG.intervals[2]);
  s = Core.recordAnswer(p, '1', false, 110, CFG);
  assert.equal(s.b, 1);
  assert.equal(s.due, 111);
  assert.equal(s.last, false);
});

test('Leitner : la boîte ne dépasse pas la dernière', () => {
  const p = Core.emptyProgress();
  for (let d = 0; d < 10; d++) Core.recordAnswer(p, '1', true, d, CFG);
  assert.equal(p.q['1'].b, CFG.intervals.length);
});

test('nouvelle ratée -> boîte 1 et compte dans les nouvelles du jour', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', false, 50, CFG);
  Core.recordAnswer(p, '2', true, 50, CFG);
  Core.recordAnswer(p, '2', true, 50, CFG); // déjà vue : ne compte pas
  assert.equal(p.q['1'].b, 1);
  assert.equal(Core.newSeenToday(p, 50), 2);
  assert.equal(Core.newSeenToday(p, 51), 0);
  assert.deepEqual(p.firstTry, { n: 2, c: 1 });
});

test('examen blanc : ne consomme pas le quota de nouvelles questions', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', true, 7, CFG, { exam: true });
  assert.equal(Core.newSeenToday(p, 7), 0);
  assert.equal(p.q['1'].b, CFG.newCorrectBox);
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

test('plan du jour : révisions dues d’abord, nouvelles limitées par le réglage', () => {
  const qs = Array.from({ length: 100 }, (_, i) => Q(String(i + 1)));
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', false, 9, CFG);  // due le 10
  Core.recordAnswer(p, '2', true, 9, CFG);   // due le 12
  const plan = Core.dailyPlan(qs, p, 10, CFG, seeded(1));
  assert.deepEqual(plan.due.map((q) => q.id), ['1']);
  assert.equal(plan.fresh.length, CFG.newPerDay);
  assert.ok(plan.fresh.every((q) => !p.q[q.id]));

  p.settings.newPerDay = 5;
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1)).fresh.length, 5);
  for (let i = 10; i < 15; i++) Core.recordAnswer(p, String(i), true, 10, CFG);
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1)).fresh.length, 0, 'objectif atteint');
  assert.equal(Core.dailyPlan(qs, p, 10, CFG, seeded(1), 20).fresh.length, 20, 'continuer au-delà');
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
  const first = Core.extraBatch(qs, p, 20, seeded(5));
  assert.deepEqual(first.map((q) => q.id).sort(), ['25', '26', '27', '28', '29']);
  for (let i = 25; i < 30; i++) Core.recordAnswer(p, String(i), true, 0, CFG);
  Core.recordAnswer(p, '7', false, 1, CFG);
  Core.recordAnswer(p, '8', true, 1, CFG); // monte en boîte 3
  const weak = Core.extraBatch(qs, p, 3, seeded(6)).map((q) => q.id);
  assert.equal(weak.length, 3);
  assert.ok(weak.includes('7'), 'la question ratée est prioritaire');
  assert.ok(!weak.includes('8'), 'la question la mieux sue passe après');
});

test('série par bloc : uniquement le bloc demandé', () => {
  const qs = [Q('1', 'C'), Q('2', 'D'), Q('3', 'C')];
  const batch = Core.blocBatch(qs, Core.emptyProgress(), 0, 'C', 20, seeded(3));
  assert.deepEqual(batch.map((q) => q.id).sort(), ['1', '3']);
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
  assert.equal(Core.estimate(qs, p, CFG).ready, false);
  for (let i = 0; i < CFG.estimateMinAnswers; i++) Core.recordAnswer(p, String(i), i % 2 === 0, 0, CFG);
  const e1 = Core.estimate(qs, p, CFG);
  assert.equal(e1.ready, true);
  for (let i = 0; i < 200; i++) for (let d = 1; d < 6; d++) Core.recordAnswer(p, String(i), true, d, CFG);
  const e2 = Core.estimate(qs, p, CFG);
  assert.ok(e2.expectedScore > e1.expectedScore);
  assert.ok(e2.passProbability > 0.9);
});

test('validation des sauvegardes', () => {
  const p = Core.emptyProgress();
  Core.recordAnswer(p, '1', true, 0, CFG);
  assert.doesNotThrow(() => Core.validateProgress(JSON.parse(JSON.stringify(p))));
  assert.throws(() => Core.validateProgress(null), /illisible/);
  assert.throws(() => Core.validateProgress({ version: 99 }), /version/);
  assert.throws(() => Core.validateProgress(Object.assign(Core.emptyProgress(), { q: { 1: { b: 'x' } } })), /mal formée/);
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

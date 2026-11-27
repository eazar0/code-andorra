// Assemble les explications vérifiées (tools/explanations/*.json) dans app/explanations.js.
// Lancer : node tools/build_explanations.js
// Chaque fichier JSON est une liste d'explications relues :
//   { id, verdict: 'ok'|'fixed'|'doubtful', correct, wrong: [{option, why}], rule, theme, terms: [{ca, fr}] }
// Échoue bruyamment (sans rien écrire) si une explication est incohérente avec les questions.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(__dirname, 'explanations');
const OUT = path.join(ROOT, 'app', 'explanations.js');

// Thèmes : clé -> libellé affiché.
const THEMES = {
  signalisation: 'Panneaux',
  marquage: 'Marquage au sol',
  'feux-agents': 'Feux et agents',
  priorite: 'Priorités et intersections',
  vitesse: 'Vitesse',
  depassement: 'Dépassement',
  manoeuvres: 'Manœuvres',
  'arret-stationnement': 'Arrêt et stationnement',
  eclairage: 'Éclairage et signaux du véhicule',
  'autoroute-tunnel': 'Voies rapides et tunnels',
  'montagne-meteo': 'Montagne, neige et météo',
  'usagers-vulnerables': 'Piétons, cyclistes, deux-roues',
  securite: 'Sécurité (ceinture, distances…)',
  conducteur: 'Le conducteur (alcool, fatigue…)',
  vehicule: 'Véhicule, entretien, chargement',
  documents: 'Permis et documents',
  accidents: 'Accidents et premiers secours',
};

function main() {
  global.window = {};
  require(path.join(ROOT, 'app', 'data.js'));
  const byId = new Map(window.QUESTIONS.map((q) => [q.id, q]));

  const files = fs.existsSync(SRC) ? fs.readdirSync(SRC).filter((f) => f.endsWith('.json')).sort() : [];
  const out = {};
  const errors = [];
  for (const f of files) {
    let items;
    try {
      items = JSON.parse(fs.readFileSync(path.join(SRC, f), 'utf8'));
    } catch (e) {
      errors.push(f + ' : JSON illisible (' + e.message + ')');
      continue;
    }
    if (!Array.isArray(items)) { errors.push(f + ' : une liste est attendue'); continue; }
    for (const it of items) {
      const where = f + ' / ' + (it && it.id);
      const q = it && byId.get(String(it.id));
      if (!q) { errors.push(where + ' : question inconnue'); continue; }
      if (out[q.id]) { errors.push(where + ' : explication en double'); continue; }
      if (!['ok', 'fixed', 'doubtful'].includes(it.verdict)) errors.push(where + ' : verdict inconnu ' + it.verdict);
      if (!it.correct || typeof it.correct !== 'string') errors.push(where + ' : explication de la bonne réponse manquante');
      if (!THEMES[it.theme]) errors.push(where + ' : thème inconnu ' + it.theme);
      const w = {};
      for (const x of it.wrong || []) {
        if (!Number.isInteger(x.option) || x.option < 0 || x.option >= q.o.length || x.option === q.a) {
          errors.push(where + ' : mauvaise réponse invalide ' + x.option);
        } else if (x.why) {
          w[x.option] = x.why;
        }
      }
      const missing = q.o.map((_, i) => i).filter((i) => i !== q.a && !w[i]);
      if (missing.length) errors.push(where + ' : pas d’explication pour la réponse ' + missing.join(', '));
      // Les réponses sont mélangées à l'écran : aucune lettre ne doit être citée.
      const texts = [it.correct, it.rule || ''].concat(Object.values(w));
      if (texts.some((t) => /\b(r[ée]ponse|option|lettre)\s+[ABC]\b|\b[ABC]\)/.test(t))) errors.push(where + ' : cite une lettre de réponse');
      const entry = { c: it.correct, w: w, t: it.theme };
      if (it.rule) entry.r = it.rule;
      const k = (it.terms || []).filter((t) => t && t.ca && t.fr).map((t) => [t.ca, t.fr]);
      if (k.length) entry.k = k;
      if (it.verdict === 'doubtful') entry.v = 1;
      out[q.id] = entry;
    }
  }
  if (errors.length) {
    console.error(errors.length + ' erreur(s), app/explanations.js non modifié :\n- ' + errors.join('\n- '));
    process.exit(1);
  }
  const body = '// Généré automatiquement par tools/build_explanations.js — ne pas modifier à la main.\n'
    + '// Explications rédigées par IA à partir du Codi de la circulació, relues par une seconde IA.\n'
    + 'window.EXPLANATION_THEMES = ' + JSON.stringify(THEMES) + ';\n'
    + 'window.EXPLANATIONS = ' + JSON.stringify(out) + ';\n';
  fs.writeFileSync(OUT, body);
  const doubtful = Object.values(out).filter((e) => e.v).length;
  console.log(Object.keys(out).length + ' explications sur ' + byId.size + ' questions (' + doubtful + ' à vérifier), depuis ' + files.length + ' fichier(s).');
}

main();

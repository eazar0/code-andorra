# Plan — Application de révision du code andorran

Statut : **validé (ordinateur + téléphone) et implémenté.** Voir README.md pour l’utilisation.

## 1. Ce que contiennent les PDF (analysé)

| Fichier | Pages | Questions (approx.) |
|---|---|---|
| Bloc A+B | 149 | ~948 |
| Bloc C | 79 | ~475 |
| Bloc D | 79 | ~476 |
| Bloc E | 81 | ~489 |
| Bloc F | 81 | ~486 |
| **Total** | | **~2 870** (quelques doublons entre blocs, à dédoublonner) |

- Chaque question : un numéro (ex. `3001`), un énoncé en catalan, 3 réponses A/B/C, **une image** (photo ou panneau).
- La bonne réponse est marquée par **un rond orange dessiné** (pas du texte). J'ai validé un prototype qui la détecte en lisant la couleur des pixels : 4/4 corrects sur l'échantillon.
- ~47 réponses font référence aux autres (« totes les anteriors », « A i B ») → l'ordre des réponses de ces questions ne doit jamais être mélangé.
- **Aucune explication** n'accompagne les réponses dans les PDF.

## 2. Architecture (deux parties, séparées)

```
permis/
├── pdf/                  (existant, jamais modifié)
├── tools/extract.py      (1) Extraction — lancé une seule fois, par moi
└── app/                  (2) L'application — le seul dossier que tu utilises
    ├── index.html        point d'entrée (double-clic)
    ├── style.css
    ├── app.js            toute la logique
    ├── config.js         réglages modifiables (voir §5)
    ├── data.js           les questions (généré par l'extraction)
    └── img/              les images (générées, compressées)
```

**Zéro dépendance ajoutée.** L'extraction utilise Python standard + `poppler` (déjà installé sur ton Mac) + `sips` (intégré à macOS) pour compresser les images. L'application est en HTML/CSS/JavaScript pur : pas de framework, pas de compilation, pas de serveur, pas de compte.

*Pourquoi :* c'est la combinaison avec le moins de pièces mobiles possible. Rien à installer, rien à mettre à jour, rien qui casse dans 6 mois.

## 3. Étape 1 — Extraction des questions (`tools/extract.py`)

1. Lire la mise en page de chaque PDF (`pdftohtml -xml`) : position de chaque texte et de chaque image.
2. Rendre chaque page en image (`pdftoppm`) et détecter le rond orange à côté de A, B ou C.
3. Associer chaque image à sa question (même bloc vertical).
4. Compresser les images (~600 px de large) et dédoublonner les identiques.
5. Écrire `app/data.js`.
6. **Rapport de contrôle** : toute question sans exactement 1 bonne réponse, sans 3 options ou sans image est listée. L'extraction échoue bruyamment plutôt que de produire des données fausses en silence.
7. Je vérifie à la main un échantillon aléatoire (~30 questions) contre les PDF.

## 4. Étape 2 — L'application

### 4.1 Méthode d'apprentissage (le cœur de l'efficacité)

**Répétition espacée (système de boîtes de Leitner)** — chaque question vit dans une boîte de 0 à 5 :
- bonne réponse → boîte suivante, revue plus tard (1 j, 3 j, 7 j, 16 j, 35 j) ;
- mauvaise réponse → retour en boîte 1, revue le lendemain ;
- une question est **maîtrisée** à partir de la boîte 4.

*Pourquoi :* on ne revoit pas ce qu'on sait déjà et on insiste sur ce qu'on rate. C'est la méthode la plus efficace par heure d'étude. J'ai choisi Leitner plutôt qu'un algorithme plus sophistiqué (type Anki), parce qu'il est simple à comprendre, prévisible et sans risque de bug subtil.

### 4.2 Écrans

1. **Accueil** — un seul gros bouton « Réviser (N questions aujourd'hui) », puis :
   - progression globale (% maîtrisé) et par bloc ;
   - **score estimé à l'examen** (probabilité de réussite calculée sur tes résultats récents) ;
   - série de jours consécutifs ;
   - accès aux autres modes.
2. **Session du jour** — révisions dues + 20 nouvelles questions (réglable), par séries courtes de 20.
   - Image en grand, 3 gros boutons de réponse.
   - Retour immédiat : vert = bonne réponse, rouge = ta réponse si elle est fausse, puis « Suivante ».
   - Sur ordinateur, raccourcis clavier : `A`/`B`/`C` ou `1`/`2`/`3`, puis `Entrée`.
   - Ordre des réponses mélangé (sauf les ~47 questions concernées), pour apprendre le contenu et non « c'est la C ».
3. **Examen blanc** — 40 questions au hasard, chrono 45 min, aucun retour pendant l'épreuve. Résultat « Apte / Non apte » (seuil 35/40), puis correction des erreurs. Historique des examens blancs.
4. **Mes erreurs** — reprendre uniquement les questions ratées récemment.
5. **Par bloc** — réviser un bloc précis (A+B, C, D, E, F).
6. **Paramètres** — nouvelles questions par jour, sauvegarde/restauration de la progression, remise à zéro (avec confirmation).

### 4.3 Ergonomie

- Interface en français, questions en catalan (langue de l'examen).
- Très gros éléments tactiles, lisible sur téléphone comme sur ordinateur, mode sombre automatique.
- Aucune configuration nécessaire au premier lancement.

### 4.4 Robustesse

- Progression enregistrée automatiquement dans le navigateur (`localStorage`) après chaque réponse.
- Bouton **« Sauvegarder ma progression »** (télécharge un petit fichier) et **« Restaurer »** : protège contre un nettoyage du navigateur.
- Si les données enregistrées sont illisibles : message clair et proposition de restauration, jamais d'écran blanc.
- Erreurs inattendues : message compréhensible à l'écran + détail dans la console.

## 5. Réglages (`config.js`)

Nombre de questions et seuil de l'examen, durée, nouvelles questions par jour, intervalles de révision. Tu n'auras normalement jamais à y toucher.

## 6. Hypothèses à confirmer

1. **Format de l'examen : 40 questions, 35 bonnes réponses pour réussir, 45 min.** Source non officielle ([AutoviaTest](https://autoviatest.com/es-ES/driving-test-faq/andorra)) : je n'ai pas trouvé le règlement officiel. À vérifier auprès de ton auto-école ou de Mobilitat. Ces valeurs sont modifiables en une ligne.
2. **Tu passes l'examen en catalan** (ce sont les PDF fournis). Je ne prévois pas de traduction.
3. **Pas d'explications** pour les réponses (absentes des PDF). Les générer par IA est possible plus tard, mais risque d'introduire des erreurs : hors périmètre.
4. **Où utiliser l'application : point à trancher (voir §7).**

## 7. Décision à prendre : ordinateur seul, ou aussi téléphone ?

| | Ordinateur seul | Ordinateur + téléphone (recommandé) |
|---|---|---|
| Ouverture | Double-clic sur `app/index.html` | Lien web à ajouter à l'écran d'accueil du téléphone |
| Hébergement | Aucun | GitHub Pages, gratuit (compte GitHub requis, je t'accompagne) |
| Hors connexion | Oui | Oui, une fois les images vues (cache) |
| Travail supplémentaire | — | Petit fichier de cache hors-ligne + mise en ligne |

*Pourquoi je recommande le téléphone :* réviser 10 minutes dans les temps morts est ce qui fait le plus progresser avec la répétition espacée.
*Limite :* la progression est stockée **par appareil** et n'est pas synchronisée. Il faut utiliser un appareil principal, ou transférer avec Sauvegarder/Restaurer.
*Contrepartie de GitHub Pages :* le site est public (les questions le sont déjà ; ta progression reste sur ton appareil).

## 8. Vérification

1. Rapport d'extraction sans anomalie non expliquée, avec l'échantillon contrôlé à la main.
2. Test de l'application dans le navigateur intégré : parcours complet de chaque mode, version téléphone et ordinateur, sauvegarde/restauration, examen blanc chronométré.
3. Fonctions sensibles (calcul des boîtes, tirage de l'examen, score) vérifiées par un petit script de test sans dépendance.

## 9. Hors périmètre (v1)

Traduction, explications, synchronisation entre appareils, comptes utilisateurs, statistiques avancées.

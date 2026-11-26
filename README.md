# Code Andorra — révision du code de la route

Application pour réviser les 2 781 questions officielles de l'examen théorique andorran (blocs A+B, C, D, E, F). Les questions posées plusieurs fois sous des numéros différents ne sont comptées qu'une fois.

## Utilisation

- **Révision du jour** : le bouton principal. L'application choisit les questions à revoir et en ajoute de nouvelles. Une série dure environ 5 minutes.
- **Examen blanc** : 40 questions en 45 minutes, sans correction pendant l'épreuve. Il faut 35 bonnes réponses.
- **Mes erreurs** : reprendre uniquement les questions ratées.
- **Par bloc** : travailler un bloc précis.
- **Paramètres** : rythme (nouvelles questions par jour), sauvegarde et restauration.

Conseil : une ou deux séries par jour, tous les jours, valent mieux qu'une longue séance par semaine. Quand le score estimé dépasse 35/40 et que les examens blancs sont réussis, tu es prêt.

## Installer sur le téléphone

1. Ouvrir le lien de l'application dans Safari (iPhone) ou Chrome (Android).
2. iPhone : bouton Partager → « Sur l'écran d'accueil ». Android : menu ⋮ → « Ajouter à l'écran d'accueil ».
3. L'application s'ouvre alors comme une vraie app et fonctionne hors connexion pour les questions déjà vues.

## Ta progression

Elle est enregistrée automatiquement **sur chaque appareil, séparément**. Pour passer d'un appareil à l'autre, ou pour te protéger d'un nettoyage du navigateur : Paramètres → « Sauvegarder ma progression », puis « Restaurer une sauvegarde » sur l'autre appareil.

---

## Partie technique (tu n'as pas à y toucher)

| Élément | Rôle |
|---|---|
| `app/` | L'application publiée : HTML/CSS/JS sans dépendance. |
| `app/config.js` | Réglages : format de l'examen, rythme, intervalles de révision. |
| `app/data.js`, `app/img/` | Questions et images, générées par l'extraction. Ne pas modifier à la main. |
| `tools/extract.py` | Extraction des PDF (`pdf/`, non publiés) : `python3 -I tools/extract.py`. Nécessite poppler. Fusionne les doublons et produit `tools/extract_report.txt`. |
| `tools/test_core.js` | Tests : `node --test tools/test_core.js`. Lancés aussi avant chaque publication. |
| `.github/workflows/pages.yml` | Publie `app/` sur GitHub Pages à chaque envoi sur `main`. |

Pour tester en local : `cd app && python3 -m http.server 8765`, puis ouvrir http://localhost:8765.

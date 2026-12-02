# Code Andorra — révision du code de la route

Application pour réviser les 2 781 questions officielles de l'examen théorique andorran (blocs A+B, C, D, E, F). Les questions posées plusieurs fois sous des numéros différents ne sont comptées qu'une fois.

## Utilisation

- **Révision du jour** : le bouton principal. D'abord les **révisions** : les questions déjà vues reviennent juste avant que tu risques de les oublier, grâce à la répétition espacée FSRS (l'algorithme d'Anki). Les plus fragiles passent en premier, dans la limite de 150 par jour (réglable). Ensuite les **nouvelles questions**, dans la limite du jour. Une question ratée est reposée une fois à la fin de la série, puis reste dans « Mes erreurs » jusqu'à ce qu'elle y soit réussie.
- **Sprint** : les 5 derniers jours avant l'examen, s'il reste des questions jamais vues, elles passent avant les révisions, pour tout voir à temps même si tu manques de temps.
- **Explications** : après chaque réponse, une phrase sous chaque réponse explique pourquoi elle est juste ou fausse, avec la règle à retenir et les mots catalans utiles.
- **Date d'examen** (Paramètres) : compte à rebours, nombre de nouvelles questions par jour calculé pour tout voir à temps, et « Révision finale » sur les questions les plus fragiles les deux derniers jours.
- **Examen blanc** : 40 questions en 45 minutes, sans correction pendant l'épreuve. Il faut 35 bonnes réponses.
- **Mes erreurs** : les questions dont la dernière réponse était fausse. **Pièges** : celles ratées au moins 2 fois.
- **Par thème** / **Par bloc** : travailler un thème (priorités, panneaux, vitesse…) ou un bloc précis ; les thèmes les plus faibles sont en tête.
- **Fiches** : tous les chiffres à retenir (tirés des réponses officielles) et le lexique catalan.
- **Paramètres** : date d'examen, nouvelles questions par jour (dont « Auto » et « ∞ »), révisions par jour au maximum, questions par série (dont « ∞ », série continue), avance automatique, téléchargement des images pour le hors connexion, sauvegarde et restauration.

Conseil : indique la date de ton examen dès le début, l'app calcule alors le rythme. Quand le score estimé dépasse 35/40 et que les examens blancs sont réussis, tu es prêt.

## Installer sur le téléphone

1. Ouvrir le lien de l'application dans Safari (iPhone) ou Chrome (Android).
2. iPhone : bouton Partager → « Sur l'écran d'accueil ». Android : menu ⋮ → « Ajouter à l'écran d'accueil ».
3. L'application s'ouvre alors comme une vraie app. Elle fonctionne hors connexion, mais n'affiche que les images déjà vues. Pour les avoir toutes (environ 100 Mo, en Wi-Fi), va dans Paramètres → « Télécharger toutes les images », depuis l'app installée.

## Ta progression

Elle est enregistrée automatiquement **sur chaque appareil, séparément**. Pour passer d'un appareil à l'autre, ou pour te protéger d'un nettoyage du navigateur : Paramètres → « Sauvegarder ma progression », puis « Restaurer une sauvegarde » sur l'autre appareil.

---

## Partie technique (tu n'as pas à y toucher)

| Élément | Rôle |
|---|---|
| `app/` | L'application publiée : HTML/CSS/JS sans dépendance. |
| `app/config.js` | Réglages : format de l'examen, rythme, choix proposés, paramètres FSRS. |
| `app/data.js`, `app/img/` | Questions et images, générées par l'extraction. Ne pas modifier à la main. |
| `app/explanations.js` | Explications, générées par `node tools/build_explanations.js` à partir de `tools/explanations/*.json` (rédigées par IA d'après le Codi de la circulació, relues par une seconde IA). Ne pas modifier à la main. |
| `tools/extract.py` | Extraction des PDF (`pdf/`, non publiés) : `python3 -I tools/extract.py`. Nécessite poppler. Fusionne les doublons et produit `tools/extract_report.txt`. |
| `tools/test_core.js` | Tests : `node --test tools/test_core.js`. Lancés aussi avant chaque publication. |
| `.github/workflows/pages.yml` | Publie `app/` sur GitHub Pages à chaque envoi sur `main`. |

Pour tester en local : `cd app && python3 -m http.server 8765`, puis ouvrir http://localhost:8765.

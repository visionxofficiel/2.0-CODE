# Confidentialité — 2.0 CODE

2.0 CODE est conçu pour fonctionner **sans serveur central** et **sans télémétrie obligatoire**.
Ce document décrit précisément ce qui est stocké localement et ce qui peut sortir de votre machine.

## Données stockées localement

Sauf si vous configurez un autre emplacement via `TWOCODE_HOME`, les données résident dans
`~/.2code` (Windows : `%USERPROFILE%\.2code`) :

- **Sessions et messages** : base SQLite (`sessions`, `messages`, pièces jointes images, plan de
  tâches, usage de tokens) pour reprendre vos conversations.
- **Historique des prompts** : les prompts utilisateur sont conservés dans la base de sessions et
  rechargés dans la TUI pour la navigation ↑/↓, limité aux 100 derniers prompts du workspace.
- **Identifiants** : clés API enregistrées et jetons OAuth, stockés dans des fichiers locaux dédiés
  (permissions restreintes sur Unix) et jamais inclus dans le dépôt ni dans les artefacts de
  distribution.
- **Configuration** : `config.json` / `.2code.json`, fournisseur et modèle sélectionnés.
- **Cache de mise à jour** : `update-check.json` (date et dernière version publiée connue).
- **Checkpoints** : sauvegardes nécessaires à l’annulation (`/undo`) des modifications de fichiers.

Vous pouvez supprimer ces données à tout moment en fermant l’application puis en supprimant le dossier
`~/.2code` (cela efface aussi les sessions et identifiants enregistrés).

## Requêtes réseau effectuées par 2.0 CODE

Aucune donnée n’est envoyée à l’équipe 2.0 CODE en dehors de ce que vous choisissez de publier
(issues, discussions, pull requests).

| Destination | Quand | Données | Désactivation |
| --- | --- | --- | --- |
| Fournisseur de modèles configuré (OpenAI, Google Gemini, Groq, CyberNeurova, Ollama local, etc.) | Lorsque vous lancez une demande | Vos messages, contexte de session, résultats d’outils nécessaires au modèle, éventuellement images | Ne pas configurer ce fournisseur |
| CyberNeurova OpenRoute / API de modèles | À l’ouverture de la liste des fournisseurs/modèles (si une clé API ou harness est configurée) | Requête `GET /v1/models` avec l’identifiant de modèle et l’authentification du fournisseur ; aucun prompt | Ne pas configurer cette clé ou désactiver la découverte si l’option existe |
| Serveur MCP distant configuré | Au démarrage d’une demande puis lors d’un appel d’outil | Initialisation MCP, liste d’outils, arguments/sorties des appels selon le serveur | Retirer/désactiver le serveur dans `mcp.json` |
| `api.github.com` / GitHub Releases | Vérification de mise à jour au lancement (cache 24 h) ou commande `2code update` | Version courante, plateforme/architecture, adresse IP publique comme pour toute requête HTTPS | `TWOCODE_DISABLE_UPDATE_CHECK=1` |
| Pages web demandées avec l’outil `webfetch` | Lorsqu’un agent ou vous-même appelez `webfetch` | L’URL demandée | Ne pas utiliser l’outil |
| Points de terminaison OAuth du fournisseur choisi | Lors d’une connexion par compte (ChatGPT SIWC, CyberNeurova Sign in, etc.) | Flux standard OAuth (code, jetons) | Ne pas utiliser la connexion par compte |
| `models.dev` | Non : le catalogue est un **snapshot versionné** local ; la synchronisation n’a lieu que si vous lancez `bun run catalog:sync` | — | — |

Les fournisseurs tiers appliquent leurs propres conditions de confidentialité et politiques de rétention
ou d’entraînement. Vérifiez-les avant d’envoyer du code sensible. Pour les modèles gratuits, les données
peuvent être utilisées pour améliorer le service selon les conditions du fournisseur.

## Télémétrie, publicité, traçage

- **Aucune télémétrie** n’est intégrée.
- **Aucune publicité**, aucun identifiant publicitaire, aucun revendeur de données.
- Aucune analyse d’usage, aucun rapport de crash automatique.
- L’application n’installe pas de service en arrière-plan ; le serveur HTTP local ne tourne que
  pendant que vous l’utilisez et écoute par défaut sur `127.0.0.1`.

## Réseau et stockage des identifiants

- Les clés API sont envoyées uniquement au fournisseur concerné (en-tête `Authorization`), sauf si
  vous configurez explicitement un `baseURL` différent.
- Les clés saisies dans la TUI sont masquées. Les messages d’erreur ne doivent pas contenir de secret ;
  si un fournisseur renvoie une erreur contenant votre clé, 2.0 CODE la remplace par `[clé masquée]`.
- Les journaux et exports de session ne sont pas envoyés automatiquement.
- `2code auth status` et `2code doctor` n’affichent que des états et métadonnées (libellés, emails,
  compte ou clé actifs), jamais les valeurs secrètes. Plusieurs clés API par fournisseur et plusieurs
  comptes ChatGPT peuvent être stockés localement ; les jetons restent dans les fichiers locaux
  privés `credentials.json` et `chatgpt-accounts.json`.

## Site public et dépôt GitHub

Le site public (`site/`, déployé via GitHub Pages) est entièrement statique : aucun cookie de suivi,
aucun script d’analyse, aucune police distante obligatoire, aucun formulaire envoyé à un serveur 2.0
CODE. Le bouton « copier » utilise uniquement le presse-papiers local.

Les interactions sur GitHub (issues, étoiles, releases) sont régies par la politique de confidentialité
de GitHub.

## Modifications de cette politique

Toute évolution sera publiée dans ce fichier avec la date correspondante. La licence MIT du projet
n’inclut aucune garantie ; cette politique décrit le comportement du code publié et n’est pas un
engagement commercial.

_Dernière mise à jour : 28 décembre 2026._

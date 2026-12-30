# Checklist de publication — 2.0 CODE

_Mise à jour : 30 décembre 2026._

Ce document suit l’état de préparation de la publication officielle
(`github.com/visionxofficiel/2.0-CODE`, npm, GitHub Releases, GitHub Pages).
Il est mis à jour au fil des validations ; une case n’est cochée que si le
comportement a été vérifié localement.

## 1. Code et fonctionnalités

- [x] Agent autonome : outils réels (lecture/écriture/édition/liste/glob/grep/bash/plan/webfetch)
- [x] Permissions `ask` / `auto` / `readonly`, checkpoints et `/undo`
- [x] Sessions SQLite, messages, pièces jointes images, compactage
- [x] TUI OpenTUI/Solid : accueil, palette, modèles, permissions, aide, rendu Markdown
- [x] `Ctrl+C` : annulation d’une tâche active, copie au repos, 3 appuis rapides pour quitter
- [x] Historique des prompts persistant après redémarrage (navigation ↑/↓)
- [x] Commandes `/id`, `/export`, `/attach`, `/compact`, `/title`, `/tokens`, etc.
- [x] Catalogue Models.dev versionné + distinction entre presets câblés et `catalog-only`
- [x] CyberNeurova : intégration API/harness et OAuth d’identité documentés ; tests mockés, aucun compte réel validé
- [ ] Modèles gratuits vérifiés intégrés (les documents/sources existent, mais plusieurs entrées restent recherche seulement)
- [ ] Nouvelles fonctionnalités issues de l’audit OpenCode (voir `OPENCODE-GAP-ANALYSIS.md`)
- [x] Outils modernes : `video_probe`/`video_edit` (ffmpeg/ffprobe), `image_generate` (clé API explicite, jamais OAuth ChatGPT), `computer_use` opt-in — validés par tests à faux binaires et fetch simulé ; binaires ffmpeg/ffprobe non installés sur la machine locale

## 2. Distribution

- [x] Paquet npm `2.0-code` préparé avec téléchargement natif depuis GitHub Pages et checksum — non publié
- [ ] Binaires/archives GitHub Releases : Windows x64 compilé localement ; Linux x64/arm64, macOS x64/arm64 via CI non exécutée
- [x] Pipeline `SHA256SUMS.txt` et vérification à l’installation ; aucune archive réelle avant release
- [ ] Installateurs `install.ps1` / `install.sh` testés sur machines propres ; scripts source présents, prérequis Bun
- [ ] Mise à jour proposée au lancement + `2code update`
- [ ] CI Windows/Linux/macOS verte à distance — run `52748404582` : Ubuntu, Windows et site verts ; macOS encore en file d’attente
- [x] Workflows Pages et release configurés pour servir les archives localement sur le site après vérification ; Pages run `52748404503` réussi

## 3. Site public

- [x] Site statique dans `site/` (chemins relatifs, `.nojekyll`)
- [x] Accueil, documentation, fournisseurs, confidentialité/licence, page Téléchargements et 404 refondus
- [x] Smoke site, pipeline de checksums et vérification navigateur responsive exécutés localement
- [x] Manifeste `preparing` : aucune archive annoncée tant qu’aucune release publiée n’existe

## 4. Documentation et légal

- [x] `LICENSE` (MIT)
- [x] `README.md`
- [x] `SECURITY.md`, `PRIVACY.md`, `CONTRIBUTING.md`, `AGENTS.md`
- [x] `docs/INSTALL.md`, `docs/UPDATE.md` (statut et limites documentés)
- [x] `docs/RELEASE.md`
- [x] `docs/FREE-MODELS.md`, `docs/free-models-sources.md`, `docs/OPENCODE-GAP-ANALYSIS.md`
- [x] `CHANGELOG.md` (préparation 0.1.0, non publiée)
- [ ] Provenance du catalogue et licences tierces mentionnées

## 5. Validations locales

- [x] `bun run typecheck`
- [x] `bun test` — 94 tests, 586 assertions (30/12/2026)
- [x] `bun run test:tui` — modèle après connexion, collage masqué, clés/comptes multiples (30/12/2026)
- [x] `bun run pack:npm` — paquet `2.0-code@0.1.2` contrôlé à sec
- [x] `bun run build:dist` — bundle 36.3 MiB, nécessite Bun (30/12/2026)
- [ ] Installation locale (`bun run install:local`) et lancement réel
- [x] Smoke CLI du bundle : `--version`, `--help`
- [x] Smoke CLI de l’exécutable Windows : `--version`, `--help`, `doctor`, `auth status`, `sessions --json`
- [ ] Smoke TUI du `.exe` depuis une console Windows propre ; `update --check` n’existe pas
- [ ] Revue des fichiers suivis par Git (aucun secret, aucun fichier local sans rapport)

## 6. Publication (actions manuelles / accès requis)

- [x] Autorisation explicite de commit/push reçue ; commit local créé
- [x] Sources poussées sur `main` (commit initial `0c1b678`)
- [ ] Session `npm login` pour publier `2.0-code`
- [ ] Tag `v0.1.2` à pousser après validation de la correction native ; les tentatives `v0.1.0` et `v0.1.1` ont échoué avant publication
- [x] GitHub Pages actif (source : GitHub Actions) et site déployé — run `52748404503` réussi ; manifeste public vérifié en état `preparing` (aucune release publiée)
- [ ] Vérifier assets de release et installation depuis zéro ; npm `view` public renvoie 404 et `npm whoami` indique une session absente

## Blocages connus

- L’accès réseau vers GitHub est intermittent depuis la machine de build.
- Site `https://visionxofficiel.github.io/2.0-CODE/` publié et accessible depuis le 29/12/2026 (run `52458950140`).
- Le manifeste du site reste volontairement en `preparing` : aucune release publique ni archive native n’est confirmée.
- Dernière validation distante : Ubuntu, Windows, contrôles du site et déploiement Pages réussis ; runner macOS du run `52748404582` encore `queued` au 30/12/2026.
- Le workflow `v0.1.1` a échoué car le smoke `doctor` exigeait une configuration fournisseur et le runner macOS ARM n’était pas disponible ; corrections préparées pour `v0.1.2`.
- Aucune publication réelle n’a été effectuée à ce stade.

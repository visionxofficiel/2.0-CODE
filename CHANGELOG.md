# Journal des modifications

Les notes de version publiques seront complétées avant chaque release. Les versions npm et GitHub
Releases doivent rester synchronisées.

## 0.1.0 — préparation locale

- Agent terminal, sessions SQLite, permissions et outils de workspace.
- TUI avec historique persistant, commandes de session, rendu Markdown et permissions.
- Règles `AGENTS.md`, skills, commandes Markdown et serveurs MCP stdio/HTTP(S).
- Catalogue fournisseur explicitement séparé des presets câblés.
- Site statique et documentation de sécurité, confidentialité, installation et modèles.
- Build natif Windows x64 locale ; workflows pour préparer les artefacts Windows/Linux/macOS.
- Paquet npm préparé pour télécharger un artefact GitHub Release et vérifier son SHA-256.

**Non publié** : npm, GitHub Releases et GitHub Pages n’ont pas encore reçu de publication officielle.

## 0.1.1 — correction de validation CI

- Retrait d’une séquence littérale invalide en fin de smoke test TUI, détectée par le runner Linux.
- Nom public harmonisé : npm `2.0-code`, commande principale `2.0-code` (alias `2code`).
- Cette version remplace la tentative `v0.1.0`, dont le workflow de vérification a échoué ; aucune
  release `v0.1.0` n’a été publiée.

## 0.1.2 — correction du build natif

- Le smoke natif vérifie désormais que le diagnostic expose le bundle TUI sans exiger une clé API ;
  l’absence de configuration fournisseur ne doit pas invalider le build.
- Runner macOS ARM corrigé vers `macos-15`.
- Version affichée par le binaire synchronisée avec le paquet et la release.

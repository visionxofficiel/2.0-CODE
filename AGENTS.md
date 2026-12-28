# Guide pour les agents et contributeurs travaillant sur 2.0 CODE

Ce fichier s’adresse aux agents de programmation (y compris 2.0 CODE lui-même) qui modifient ce dépôt.
Il complète `CONTRIBUTING.md`.

## Commandes utiles

- Bun : `C:\Users\dell\.bun\bin\bun.exe` sous Windows si `bun` n’est pas dans le PATH.
- Typecheck : `bun x tsc --noEmit -p tsconfig.json` (ou `bun run typecheck`).
- Tests : `bun test` (~60 s ; utiliser un timeout ≥ 300 s).
- Smoke TUI : `bun run test:tui` (timeout ≥ 300 s).
- Build TUI : `bun run build:tui` ; distribution : `bun run build:dist` ; installation locale :
  `bun run install:local`.
- Catalogue : `bun run catalog:sync` (ne pas éditer `providers.catalog.json` à la main).

## Structure à connaître

- `packages/core/src/config.ts` : presets fournisseurs, fusion catalogue Models.dev, timeouts, config.
- `packages/core/src/provider.ts` : transport OpenAI-compatible, erreurs réseau, streaming.
- `packages/core/src/agent.ts` : boucle agent, prompt système, orchestration, permissions.
- `packages/core/src/tools.ts` : outils `read_file`, `write_file`, `edit_file`, `list_dir`, `glob`,
  `grep`, `bash`, `update_plan`, `webfetch`.
- `packages/core/src/database.ts` : SQLite (sessions, messages, pièces jointes, historique prompts).
- `packages/server/src/index.ts` : routes Hono (`/session`, `/history/prompts`, `/providers`, …).
- `packages/cli/src/index.ts` : commandes `tui`, `run`, `mini`, `serve`, `auth`, `doctor`, `sessions`,
  `update`, etc.
- `packages/tui/src/index.tsx` : TUI complète (accueil, palette, transcript, événements SSE).
- `scripts/test-tui.tsx` : smoke test TUI avec frames rendues ; ne jamais y mettre d’attente non bornée.
- `site/` : site public statique ; chemins relatifs obligatoires (GitHub Pages sous `/2.0-CODE/`).

## Règles de sécurité et de collaboration

1. Ne jamais lire, afficher, copier ou commiter `.env`, clés API, jetons OAuth, codes d’autorisation,
   URL OAuth complètes ni bases de sessions. Les tests n’utilisent que des mocks.
2. Ne pas lancer `git add .` sans vérifier : de nombreux fichiers locaux sans rapport sont présents et
   ignorés par `.gitignore`. Aucun commit/push sans accord explicite.
3. Ne pas supprimer de fichiers locaux non suivis ; préserver les projets sans rapport.
4. Toute nouvelle fonctionnalité doit être câblée réellement (pas de bouton mort), testée, et les
   limites doivent être documentées honnêtement.
5. Les fournisseurs `catalog-only` ne doivent jamais être présentés comme connectés ou fonctionnels.
6. Le raisonnement privé ne doit jamais apparaître dans le transcript, les logs ou les exports.
7. Préserver les raccourcis et comportements existants : `Ctrl+C` annule une tâche active ; au repos,
   il copie la dernière réponse puis demande deux appuis rapides supplémentaires pour quitter.
8. Les attentes dans les tests doivent être bornées (pas de boucle infinie) et produire un diagnostic.
9. Les textes d’interface sont en français ; le code et les commentaires techniques peuvent rester en
   anglais ou en français selon le fichier.
10. Vérifier `git status --short` avant de conclure et lister clairement ce qui n’a pas pu être testé.

## Conventions d’implémentation

- TypeScript strict, ESM, imports explicites ; pas de `any` non justifié.
- Les services Effect existants (`Database`, `Bus`, `AgentService`, etc.) sont injectés via le runtime ;
  ne pas contourner l’architecture pour un raccourci.
- Toute route serveur doit valider ses entrées (Zod) et ne jamais renvoyer de secret.
- Les sorties d’outils volumineuses sont tronquées avant affichage ; les blocs de code sont encadrés.
- Les erreurs réseau doivent être actionnables : statut HTTP, fournisseur, cause probable, suggestion
  (quota, clé, binaire TLS/proxy, timeout).

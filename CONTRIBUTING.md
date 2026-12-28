# Contribuer à 2.0 CODE

Merci de contribuer à 2.0 CODE ! Le projet est publié sous licence MIT et vise à rester un agent de
programmation libre, transparent, sans publicité et sans télémétrie obligatoire.

## Prérequis de développement

- **Bun 1.5+** (version épinglée : `packageManager: bun@1.5.0`).
- Git, un terminal compatible (Windows Terminal, iTerm2, Kitty, WezTerm, etc.).
- Au moins un fournisseur configuré (clé API, Ollama local ou connexion par compte) pour tester en réel.

```bash
git clone https://github.com/visionxofficiel/2.0-CODE.git
cd 2.0-CODE
bun install
bun run typecheck
bun test
bun run test:tui
```

## Architecture

| Dossier | Rôle |
| --- | --- |
| `packages/schema` | Types et schémas Zod partagés |
| `packages/core` | Config, fournisseurs, agent, outils, permissions, base SQLite, credentials, mises à jour, catalogue |
| `packages/server` | API HTTP/SSE locale (Hono) |
| `packages/tui` | Interface terminal (OpenTUI + SolidJS) |
| `packages/cli` | CLI `2code` : TUI, `run`, `serve`, `auth`, `doctor`, `sessions`, `update` |
| `site/` | Site public statique (GitHub Pages) |
| `scripts/` | Build TUI/distribution, installation, catalogue, releases, tests TUI |
| `tests/` | Tests unitaires et d’intégration Bun |
| `docs/` | Documentation technique et analyses |

La TUI est compilée vers `packages/tui/dist/index.js` par `bun run build:tui` ; la distribution
autonome est produite par `bun run build:dist` dans `release/2.0-code`. La TUI importe ce bundle au
runtime.

## Règles de développement

- **Secrets interdits** : ne commitez jamais `.env`, clés API, jetons OAuth, codes d’autorisation, URL
  OAuth complètes, bases SQLite, captures contenant des secrets. Utilisez des variables d’environnement
  et des mocks dans les tests.
- **Pas de faux flux** : n’implémentez pas d’OAuth deviné, de contournement de quotas ou de clé en dur.
  Un fournisseur n’est marqué « implémenté » que si son transport et son authentification sont
  documentés et testés. Les entrées du catalogue Models.dev non câblées restent `catalog-only`.
- **Permissions et sécurité** : toute nouvelle action mutative passe par le système de permissions.
  Les chemins d’écriture doivent rester confinés au workspace. Le raisonnement privé ne doit jamais
  être affiché dans le transcript.
- **Hors-ligne d’abord pour les tests** : `bun test` et `bun run test:tui` ne doivent pas dépendre
  d’Internet ni d’une vraie clé. Mockez `fetch` ou démarrez un serveur local.
- **Préservation** : ne supprimez pas de fonctionnalité, raccourci ou commande sans discussion. Les
  libellés de l’interface sont en français ; les identifiants techniques en anglais.
- **Catalogue** : `packages/core/src/providers.catalog.json` est un snapshot de Models.dev (licence MIT,
  provenance dans `providers.catalog.meta.json`). Ne le modifiez pas à la main : utilisez
  `bun run catalog:sync` et conservez les métadonnées de licence.
- **Dépendances** : évitez d’ajouter des dépendances lourdes pour le site ou le runtime. Toute nouvelle
  dépendance doit être justifiée, compatible licence MIT et fonctionner sur Windows, Linux et macOS.

## Tests et vérifications avant PR

```bash
bun run typecheck      # TypeScript strict
bun test               # tests unitaires/intégration (~1 min)
bun run test:tui       # smoke test TUI (frames rendues, raccourcis, historique, export)
bun run build:dist     # vérifie la distribution autonome
bun run build:tui      # si vous modifiez packages/tui
```

Pour les tests TUI, utilisez `C:\Users\dell\.bun\bin\bun.exe` sous Windows si `bun` n’est pas dans le
PATH. Un test TUI ne doit jamais attendre indéfiniment : toute boucle d’attente doit être bornée et
produire un message d’échec lisible.

## Ajouter un fournisseur

1. Vérifiez la documentation officielle (endpoint, format OpenAI-compatible ou natif, méthode
   d’authentification, variables d’environnement, modèles par défaut, conditions de gratuité).
2. Ajoutez le preset dans `packages/core/src/config.ts` avec un identifiant unique, un nom lisible, une
   `baseURL`, les variables d’environnement acceptées, un `defaultModel` et une liste de modèles de
   repli. Si le fournisseur figure dans le catalogue Models.dev, le preset implémenté doit rester
   prioritaire et `support` doit valoir `implemented`.
3. Si nécessaire, ajoutez un adaptateur dans `packages/core/src/provider.ts` et un test avec serveur
   local mocké.
4. Ajoutez le parcours de connexion dans la CLI et la TUI sans jamais afficher la clé.
5. Documentez les limites réelles (quota gratuit, données d’entraînement, carte bancaire, régions,
   plan requis) dans le README et `docs/FREE-MODELS.md` le cas échéant.

## Signaler un bug ou proposer une fonctionnalité

- Utilisez les issues GitHub avec un titre clair, les étapes de reproduction et la version
  (`2code --version`).
- Pour les failles de sécurité, suivez [`SECURITY.md`](SECURITY.md) (advisory privée).
- Pour une contribution de code : une PR par sujet, avec tests et capture/description du comportement
  avant/après. Mentionnez ce qui n’a pas pu être testé.

## Licence

En contribuant, vous acceptez que vos contributions soient distribuées sous licence MIT, sauf mention
contraire explicite. Les marques et services tiers restent la propriété de leurs détenteurs.

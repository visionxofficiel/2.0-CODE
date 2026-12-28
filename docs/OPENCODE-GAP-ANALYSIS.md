# Audit fonctionnel — OpenCode et 2.0 CODE

_État observé le 28 décembre 2026 · audit de préparation, pas une certification de parité._

## Sources et méthode

- Dépôt OpenCode : <https://github.com/anomalyco/opencode>, branche `dev`, licence MIT.
- Commit observé via GitHub API le 28/12/2026 :
  `025fb2c0892292cbdd2687652da7d69e25a1858a`.
- README source : <https://raw.githubusercontent.com/anomalyco/opencode/dev/README.md>.
- Documentation consultée : <https://opencode.ai/docs/>, `/docs/cli/` et `/docs/mcp-servers/`.
- Arborescence du dépôt observée : `packages/ai-rs`, `ai`, `cli-rs`, `cli`, `client`, `codemode`,
  `core`, `data`, `desktop`, `effect-drizzle-sqlite`, `http-recorder`, `identity`, `locale`, `plugin`,
  `plugins`, `protocol`, `sdk`, `server`, `theme`, `tui`, `ui`, `util`, `services/site`, `services/files`,
  `services/data`, SDK VS Code et infrastructure de tests/build.
- Le tarball de la branche a été téléchargé, mais l’archive locale était tronquée d’environ 1 MiB à la
  fin ; l’inventaire source est donc incomplet. L’audit s’appuie sur la documentation publique, le
  README, les manifestes consultables et le code 2.0 CODE réellement présent. Il ne prétend pas avoir
  lu chaque ligne du dépôt OpenCode.

OpenCode documente une CLI/TUI, des modes `build`/`plan`, sous-agents, services partagé ou standalone,
plugins, MCP avec OAuth, Code Mode, ressources/prompts MCP, workspaces desktop/web, SDK, commandes et
configuration extensibles. Cette surface dépasse nettement le périmètre d’une seule CLI locale.

## Matrice fonctionnelle

| Domaine | OpenCode (doc publique) | 2.0 CODE (code vérifié) | Écart / prochaine étape | Priorité |
| --- | --- | --- | --- | --- |
| Agent CLI | `opencode`, `run`, `mini`, options serveur | `2code`, `run`, `mini`, `tui`, `serve` | Le noyau CLI existe ; distribution sans Bun et cohérence des flags à finaliser. | P0 |
| Interface terminal | TUI complète, thème/settings, navigation/session/outils | OpenTUI/Solid, accueil, palette, transcript, erreurs, Markdown/code, permissions | Pas de système de thèmes/config TUI complet ni de navigation riche par message. | P1 |
| Permissions | Modes agents et règles configurables | `ask`, `auto`, `readonly`, règles persistantes par session/outil | Permissions plus simples ; étendre modèle par action/ressource avec audits. | P1 |
| Outils locaux | Outils, commandes, plugins, Code Mode | `read_file`, `write_file`, `edit_file`, `list_dir`, `glob`, `grep`, `bash`, `update_plan`, `webfetch` | Base utile ; pas de LSP/diff interactif/checkpoints Git ni outils navigateur. | P1 |
| Instructions | AGENTS.md, config et plugins | `AGENTS.md` workspace/parent/global, taille bornée | Chargement simple ; pas d’héritage riche de règles, ignore patterns ou sources/plugins. | P1 |
| Skills | Skills extensibles et plugins | Catalogue local `SKILL.md` workspace/global, lecture à la demande | Pas de commande UI de gestion, métadonnées/compatibilité plus limitées. | P1 |
| Commandes personnalisées | Config de commandes et plugins | Markdown `.2code/commands/*.md`, `$ARGUMENTS` et `$1`…`$9` | Pas de schéma riche, sous-dossiers, sources remote ou préfixes provider. | P1 |
| MCP local | stdio, config `mcp.servers`, cwd/env | stdio, pagination, timeouts, env minimisé, substitution `{env:…}` | Implémentation de base ajoutée ; pas d’auth OAuth, prompts/resources, Code Mode, pools ou auto-reconnect. | P1 |
| MCP distant | Streamable HTTP, OAuth PKCE, ressources et prompts | Streamable HTTP JSON/SSE, header auth, tools | Partiel : pas d’OAuth MCP, pas de prompts/resources, négociation protocole récente limitée. | P1 |
| Fournisseurs | Vaste catalogue/runtime, connexion UI et console | Presets réellement câblés + snapshot Models.dev de 332 entrées | Distinction catalogue/transport explicite ; couverture d’auth native moins large. | P0/P1 |
| Modèles gratuits | OpenCode Console/Go et fournisseurs tiers | BYOK, Gemini/Groq, OpenCode preset, Ollama selon config ; catalogue séparé | Pas d’offre centrale 2.0 CODE ; quotas externes variables, ne jamais promettre gratuit illimité. | P0 |
| CyberNeurova | — | API OpenRoute, harness plan et OAuth identité préparés dans le code local | Valider tests ; OAuth identité ne donne pas accès aux modèles/plan. | P0 |
| Historique de prompts | Sessions et messages persistants | Messages SQLite + route historique + navigation ↑/↓ après redémarrage | Fonction désormais couverte par smoke TUI et test de réouverture DB. | P0 |
| Session | rename, fork, compact, undo, jump, share/export | sessions, rename/title, compact, undo, `/id`, `/export` | Pas de fork, jump-to-message, partage distant, stash/queue de prompts. | P1 |
| Subagents | Agent généraliste et agents spécialisés, invocation | Spécialistes routés par domaine et options de revue/routage | Pas d’agent enfant/outils indépendants, isolation de contexte ou délégation récursive. | P1 |
| Serveur/SDK | Service partagé, standalone, API et SDK | Hono local, SQLite, HTTP/SSE, client CLI interne | Pas de service partagé multi-client géré, SDK public/versionné ou auth complète de déploiement. | P1 |
| Desktop/Web | Desktop, web app, pairing | Site statique public ; application d’usage terminal | Le site marketing n’est pas une UI web/desktop d’agent. | P2 |
| Installation | npm, scripts, Brew, packages, binaires/desktop | installateurs source Bun et build local `release/2.0-code` | npm public et exécutables autonomes tous OS non validés ; P0 avant promesse d’installation. | P0 |
| Mises à jour | Gestion par channel / package manager | Objectif documenté, pas encore un parcours public vérifié | Pas de proposition installable en lancement sans une release vérifiée. | P0 |
| CI/Release | CI/release multi-plateforme documentés | Workflows CI/Pages ajoutés localement ; rien publié | CI distante non exécutée, workflow Release et artefacts signés à compléter. | P0 |
| Sécurité/confidentialité | Docs et flux OAuth/MCP étendus | docs SECURITY/PRIVACY, aucun tracking volontaire | Revue de sécurité, menaces MCP, signatures/checksums et pratiques release à compléter. | P0 |

## Ce que 2.0 CODE a déjà de solide

1. **Exécution locale transparente** : serveur embarqué, SQLite, workspace local et permissions
   compréhensibles sans service central obligatoire.
2. **BYOK et honnêteté catalogue/runtime** : 332 entrées ne sont pas présentées comme 332 intégrations.
3. **Récupération de session** : prompts persistants, messages, pièces jointes, compactage et undo.
4. **TUI pratique** : rendu Markdown et code, cartes outils, statut, presse-papiers et raccourcis dédiés.
5. **Adaptation à l’écosystème projet** : support d’AGENTS.md, skills, commandes personnalisées et
   premiers serveurs MCP, avec mocks/tests hors réseau.

Ce sont des points d’architecture/ergonomie ; ils ne démontrent ni une supériorité globale ni une
parité avec le périmètre multi-clients d’OpenCode.

## Les cinq écarts prioritaires

1. **Distribution installable et release multi-OS** : les utilisateurs ne doivent pas avoir à installer
   Bun ou cloner le dépôt ; npm, binaires, checksums, update flow et rollback ne sont pas encore
   publiés/vérifiés.
2. **Agents enfants fiables** : déléguer de vraies sous-tâches à des sessions isolées, observer statut,
   annuler proprement, limiter outils et coûts.
3. **Gestion session avancée** : jump-to-message, fork, stash/queue, partage/export durable, recherche.
4. **MCP complet** : OAuth officiel, ressources/prompts, auth stockée hors JSON, gestion de connexion,
   Code Mode éventuel, configuration conforme aux protocoles actuels.
5. **Maturité fournisseur/modèle** : validations d’accès, découverte générale, messages d’erreur et
   cartes de gratuité vérifiées sans confondre API gratuite, abonnement, crédits et modèles locaux.

## Top 8 améliorations à implémenter

| Rang | Fonctionnalité | Spécification / fichiers candidats | Tests | Taille |
| --- | --- | --- | --- | --- |
| 1 | Release + install npm/binaire | paquet de lancement sans Bun, compilation par OS/arch, checksums, `release.yml`, `updates.ts`, installateurs | `--version`/`doctor` dans chaque artefact, `npm pack --dry-run`, somme corrompue refusée | L |
| 2 | Mise à jour sûre | GitHub Releases, cache, timeout/opt-out, proposition en TTY, confirmation explicite, atomique + rollback ; core/CLI | semver, cache, opt-out, assets, checksum et installation simulée | L |
| 3 | Sous-agent « task » | endpoint interne démarrant une session enfant en lecture seule par défaut, prompt borné, résultat résumé, annulation et budget ; Agent/Server/Schema/TUI | isolement session, permissions, cancel, erreurs modèle, résultat max | L |
| 4 | Stash/queue prompt | table SQLite par session/workspace, insert/réordonnancement/suppression, envoyer prochain prompt après idle ; Database/Server/CLI/TUI | réouverture DB, ordre, annulation, switch session | M |
| 5 | Jump-to-message | API transcript avec recherche/curseur de séquence, palette résultats et scroll ciblé ; Database/Server/TUI | résultat exact, message supprimé, session vide, longue conversation | M |
| 6 | Fork session | nouveau parent/session, copie cohérente des messages/pièces jointes avant le point de fork ; Database/Server/TUI | copie sans mutation parent, attachments, branche vide, tokens/todos | M |
| 7 | MCP production | handshake négocié, OAuth PKCE conforme, store chiffré, `mcp.servers`, resources/prompts, reconnect/cancel ; `mcp.ts`, credentials, routes/UI | serveur HTTP local OAuth mock, state, refresh, redémarrage et révocation | L |
| 8 | Validation fournisseurs | découverte `/models` avec cache/timeout, test clé non génératif ou ping minimal au choix, motifs 401/402/429, coût/quota documentés ; core/CLI/TUI | endpoints mockés, secrets masqués, unavailable, model id obsolète | M |

## Idées pour dépasser progressivement

- **Profil gratuit prudent** : recommandations modèles avec limites, région, données envoyées et date de
  vérification ; ne jamais créer de proxy partagé qui contourne les quotas.
- **Sécurité locale lisible** : prévisualiser diff avant écriture, afficher portée d’un appel MCP,
  permissions par outil/domaine et trace locale exportable.
- **Résilience** : sessions récupérables, retry seulement idempotent, annulation testée, snapshots
  versions de config et mises à jour atomiques.
- **TUI accessible/bilingue** : FR/EN, navigation clavier cohérente, contraste, terminal sans truecolor,
  réglages de thème, réduit motion non applicable au TUI mais animations limitées.
- **Observabilité privée** : logs opt-in locaux, jamais de téléversement imposé ; filtrage de secrets
  avant export.
- **Écosystème ouvert** : plugin API versionnée et permissions minimales plutôt que chargement arbitraire
  de scripts au démarrage.

## Licence et attribution

OpenCode est distribué sous MIT. Ce rapport ne copie pas de code OpenCode : il compare des capacités et
des documentations publiques. Si du code est repris un jour, conserver l’avis MIT et les notices
d’attribution correspondantes ; ne pas copier identité visuelle, texte marketing, captures ou marque.

## Vérifications exécutées dans 2.0 CODE

À la date de mise à jour du rapport : TypeScript, tests unitaires Bun, smoke TUI, build `release/2.0-code`
et smoke statique du site ont été exécutés localement. Cela ne remplace pas une exécution de CI distante
Windows/Linux/macOS, une installation depuis npm, une release GitHub, ni des tests avec de vraies clés
fournisseurs.

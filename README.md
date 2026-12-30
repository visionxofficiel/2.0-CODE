# 2.0-CODE — agent de programmation autonome en terminal

Le code de 2.0 CODE est distribué sous licence MIT (voir [`LICENSE`](LICENSE)). Cette licence
ne couvre pas les marques, services, identifiants ni logiciels tiers ; chaque dépendance reste sous
sa propre licence.

**2.0-CODE** est le nom complet de l’application : un agent de code autonome pour le terminal, construit avec la même stack et la même
logique qu'OpenCode : **TypeScript + Bun**, services **Effect**, serveur **Hono**, persistance
**Drizzle ORM + SQLite**, et interface terminal **OpenTUI + SolidJS**.

Il dialogue avec un modèle connecté, inspecte et modifie un workspace via des outils réels, exécute
des commandes shell, tient un plan de tâches, gère des permissions, annule les exécutions en cours,
persiste ses sessions et peut être piloté par HTTP/SSE.

## Installation (état actuel)

Le paquet npm s’appelle `2.0-code` (npm normalise les noms en minuscules) : la commande prévue est
`npm install -g 2.0-code`, puis le lancement s’effectue avec `2.0-code`. Le paquet n’est pas encore
publié. Après publication, son installateur téléchargera les archives et `SHA256SUMS.txt` depuis la
[page officielle des téléchargements](https://visionxofficiel.github.io/2.0-CODE/downloads.html),
sans redirection automatique vers GitHub, puis vérifiera le SHA-256. Le paquet npm et les archives de
la même version doivent tous deux exister avant que l’installation npm fonctionne. Tant qu’aucune
release n’est publiée, la page affiche « Release en préparation ».

Un `.exe` Windows x64 a été compilé localement sous `release/2.0-code-v0.1.2-windows-x64/2.0-code.exe`.
Ce n’est pas un téléchargement public ni un installateur signé ; la matrice Linux/macOS/ARM64 n’a pas
encore été validée par la CI distante.

Pour les contributeurs, l’installation depuis le checkout installe l’application dans
`%USERPROFILE%\.2code` (Windows) ou `~/.2code` (macOS/Linux), crée les lanceurs `2code` et `2.0-code`,
et ajoute leur dossier au `PATH`.

Prérequis : **Bun 1.5+**. S'il n'est pas présent, les scripts d'installation téléchargent et
installent Bun automatiquement (connexion Internet requise).

```powershell
# Windows — depuis le dossier du projet (PowerShell ou cmd)
.\install.cmd
# ou explicitement :
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

```sh
# macOS / Linux — depuis le dossier du projet
chmod +x install.sh
./install.sh
```

Ensuite, **ouvrez un nouveau terminal** et lancez depuis n'importe quel dossier :

```powershell
2code
```

L'alias `2.0-code` est également installé. Sous PowerShell, un nom commençant par un chiffre et
contenant un point doit être appelé avec l'opérateur `&` : `& "2.0-code"` (ou `2.0-code.cmd`).

L'installation :

- construit une distribution autonome (`scripts/build-dist.ts`) : CLI compilée, bundle TUI et
  dépendances runtime `@opentui/core` pour la plateforme courante ;
- copie chaque version dans `~/.2code/app-<version>-<id>`, enregistre la version active dans
  `~/.2code/current-app.txt`, et place les lanceurs dans `~/.2code/bin` ;
- ajoute `~/.2code/bin` au `PATH` utilisateur (base de registre Windows ou profils shell Unix) ;
- copie une seule fois `.env` vers `~/.2code/.env` et `.2code.json` vers `~/.2code/config.json`
  s'ils n'existent pas déjà, pour que la configuration fonctionne hors du dossier du projet. Ces
  fichiers ne sont jamais inclus dans l'application installée ni dans `release/`.

Options : `.\install.cmd --no-build` (réutiliser `release/2.0-code`), `--no-config` (ne pas copier
`.env` / `.2code.json`), `--uninstall` (supprime les applications et lanceurs gérés ainsi que l'entrée
`PATH`, mais conserve la base, les sessions, les checkpoints et la configuration globale ; les
versions encore utilisées sont signalées et doivent être fermées avant de relancer la désinstallation).

```powershell
# Vérifier l'installation et le fournisseur
2code doctor
2code doctor --ping

# Utilisation publique
2code                         # TUI plein écran
2code run "Explique ce projet"
2code sessions
2code serve --port 4096
```

`release/2.0-code` est le bundle source généré : il contient `bin/2code.js`, la CLI compilée
`dist/2code.js`, la TUI `dist/tui/index.js`, un `package.json` avec les binômes `2code` /
`2.0-code` et les dépendances runtime nécessaires. Le lanceur de ce bundle nécessite Bun ; les archives
natives construites par `bun run build:native` embarquent le runtime Bun.

## Démarrage rapide depuis le dépôt (développement)

Prérequis : **Bun 1.5+** (installé ici dans `C:\Users\dell\.bun\bin\bun.exe`) et les dépendances du
projet (`bun install`, déjà effectué).

```powershell
cd "D:\2.0 CODE"

# Interface TUI plein écran (ou REPL mini si la console n'est pas interactive)
.\2code.cmd

# TUI explicitement
.\2code.cmd tui

# REPL simple (fonctionne aussi avec une entrée pipée)
.\2code.cmd mini

# Tâche unique : les permissions demandées sont automatiquement refusées
.\2code.cmd run "Explique l'architecture de ce projet"

# Autoriser les outils mutatifs (écriture, édition, bash)
.\2code.cmd run "Crée un script hello.ts puis exécute-le" --auto --verbose

# Reprendre une session existante
.\2code.cmd run "Continue le travail" --session <id>
.\2code.cmd mini --session <id>
.\2code.cmd tui --session <id>

# Diagnostics, test du fournisseur, liste des sessions
.\2code.cmd doctor
.\2code.cmd doctor --ping
.\2code.cmd sessions
.\2code.cmd sessions --json

# Serveur HTTP local (Hono) pour un client externe ou l'API
.\2code.cmd serve --port 4096
.\2code.cmd serve --port 4096 --password monmotdepasse
```

`2code.cmd` fonctionne depuis n'importe quel dossier : il lance `packages\cli\src\index.ts` avec Bun,
et le workspace par défaut est le dossier courant. La configuration et les clés sont cherchées dans
le dossier global (`~/.2code`), dans la racine du dépôt, puis dans le workspace.

Reconstruire la TUI, la distribution ou réinstaller localement après modification :

```powershell
bun run build:tui       # packages/tui/dist/index.js
bun run build:dist      # release/2.0-code
bun run install:local   # lance build:dist puis installe dans ~/.2code
```

## Interface TUI

- **Écran d'accueil** : grand logo ASCII `2.0 CODE`, tagline, puis un encart structuré avec le champ
  de saisie, le dossier de travail, le fournisseur/modèle et le mode d'accès (Demander / Automatique /
  Lecture seule). En cas de configuration manquante, un avertissement clair s'affiche sans quitter
  l'écran.
- **Menu des commandes** : `Ctrl+P`, `/options`, `/option` ou `/menu` ouvrent une palette plein écran
  avec recherche instantanée (accents ignorés), navigation `↑`/`↓`/`Tab`, `Entrée` pour choisir,
  `Échap` pour revenir ou fermer. Elle donne accès à : nouvelle session, reprendre une session,
  changer de modèle (liste des fournisseurs/modèles), mode de permissions, compactions, `undo`, aide
  et quit.
- **Raccourcis** : `Ctrl+N` nouvelle session, `Ctrl+O` reprendre une session. Pendant une tâche,
  `Ctrl+C` l’annule. Au repos, le premier `Ctrl+C` copie la dernière réponse ; deux appuis rapides
  supplémentaires (trois au total, dans 1,5 s) quittent. `Ctrl+Q` quitte directement, `Échap` ferme un
  menu ou annule le run en cours.
  `Ctrl+C` et `Échap` ferment aussi la palette ou l'aide.
- **Historique du compositeur** : `↑` remonte dans les prompts envoyés et `↓` revient vers le plus
  récent, puis restaure le brouillon saisi avant la navigation. Les prompts sont conservés dans la
  base SQLite locale et rechargés après fermeture de l’application ou redémarrage du système ; la
  navigation TUI est limitée aux 100 derniers prompts et les commandes `/…` ne sont pas ajoutées.
- **Presse-papiers** : le collage de texte dépend du terminal et de son raccourci (souvent `Ctrl+V`).
  Le premier `Ctrl+C` au repos copie la dernière réponse ; la sélection affichée dépend du terminal.
  Le collage d’image depuis le presse-papiers et les pièces jointes
  depuis le presse-papiers ne sont pas encore pris en charge par l’application.
- **Images depuis un fichier** : `/attach <chemin>` ajoute une image au prochain message ;
  `/attach clear` retire les images en attente. Types acceptés : PNG, JPEG, WebP et GIF ; maximum
  quatre images, 8 MiB chacune et 16 MiB au total. Le chemin doit être lisible par le processus local.
  Les images sont conservées dans la base SQLite locale pour pouvoir reprendre la conversation ; leur
  Base64 n’est pas ajouté au transcript affiché. La vision dépend des capacités du modèle choisi.
- **Connexion OpenAI / ChatGPT** : l’entrée `OpenAI (clé API)` utilise la facturation API et demande
  une clé OpenAI. Pour tenter une connexion par compte ChatGPT, choisissez séparément
  `Compte ChatGPT (OAuth SIWC)` ; ce parcours est expérimental, soumis à l’éligibilité du compte et
  aux limites SIWC. Ce n’est pas un login par compte pour les autres fournisseurs.
- **Connexion CyberNeurova** : `/connect` → `Compte CyberNeurova (OAuth)` (ou
  `/connect cyberneurova-account`) affiche l’identité connectée, permet de se connecter, de renouveler
  le jeton et de se déconnecter. Le lien OAuth de secours reste dans la modale (`Y` pour le copier) si
  le navigateur ne s’ouvre pas. Le compte OAuth ne sert qu’à l’identité : il ne donne aucun accès aux
  modèles. Voir la section dédiée ci-dessous.
- **Transcript** : messages utilisateur en encart bleu, réponses en streaming, cartes d'outils avec
  état (en cours / succès / erreur), messages système discrets, erreurs encadrées en rouge. La barre
  supérieure affiche session, modèle, permissions et état ; la barre inférieure affiche l'état, le
  plan de tâches, le workspace et le couple modèle/permissions.
- **État de l'agent** : pendant une demande, la barre de statut affiche le spécialiste sélectionné et
  le fournisseur/modèle utilisés. Le raisonnement privé n'est pas affiché ; le plan et les résultats
  restent visibles.
- **Règles de projet** : l’agent charge `AGENTS.md` (workspace/parent), `.2code/AGENTS.md` et
  `~/.2code/AGENTS.md` avec des limites de taille ; les règles ne peuvent pas contourner les
  permissions ni les règles de sécurité.
- **Compétences** : placez une compétence dans `.2code/skills/<nom>/SKILL.md` (ou
  `~/.2code/skills/<nom>/SKILL.md`). L’agent voit son nom/sa description et lit le fichier uniquement
  si la tâche correspond.
- **Commandes personnalisées** : créez `.2code/commands/review.md` avec un gabarit Markdown et des
  variables `$ARGUMENTS`, `$1`…`$9`. Les commandes de projet remplacent les commandes globales de même
  nom dans `~/.2code/commands/`. Elles apparaissent dans la palette et les commandes slash.
- **Outils MCP** : ajoutez `~/.2code/mcp.json` ou `<workspace>/.2code/mcp.json` avec une section
  `mcp.servers` (`mcpServers` reste accepté en compatibilité). Les serveurs locaux stdio et distants HTTP(S) sont pris en charge. Les outils MCP
  demandent une permission par défaut en mode Demander, sont désactivés en Lecture seule, et les
  processus MCP ne reçoivent qu’un environnement minimal plus les variables explicitement configurées
  (aucune clé fournisseur n’est transmise automatiquement).
- **Permissions** : carte dédiée en bas du transcript avec réponse dans le champ de saisie
  (`o` une fois, `a` toujours, `n` non) ; la réponse `always` est mémorisée par session et par outil.
- **Aide intégrée** : `/help` ouvre un guide structuré (raccourcis, commandes, outils de l'agent).
- `/abort` annule aussi l'exécution en cours ; `/exit` ou `/quit` quittent.
- Les événements arrivent en SSE depuis le serveur embarqué ; permissions et annulation passent par
  les routes HTTP dédiées.

La TUI est compilée par `scripts/build-tui.ts` avec `@opentui/solid/bun-plugin` vers
`packages/tui/dist/index.js`. Le bundle embarque la version client de `solid-js` (sinon Bun résout le
build serveur de Solid, incompatible avec OpenTUI) et garde uniquement `@opentui/core` externe.

## Commandes interactives

| Commande | Effet |
| --- | --- |
| `/help` | Ouvre le guide interactif (raccourcis, commandes, outils) |
| `/options`, `/option`, `/menu` | Ouvre le menu des commandes (équivalent à `Ctrl+P`) |
| `/new` | Nouvelle session avec le même fournisseur/modèle/mode |
| `/sessions` | Ouvre le sélecteur de sessions |
| `/session [id]` | Affiche la session courante ou en reprend une |
| `/model [provider/model]` | Ouvre le sélecteur de modèles sans argument, ou change le modèle |
| `/permissions` | Ouvre le sélecteur de mode de permissions |
| `/auto` / `/readonly` / `/ask` | Change directement le mode de permissions de la session |
| `/tokens` | Tokens d'entrée/sortie/total de la session |
| `/undo` | Annule la dernière modification de fichier (checkpoint) |
| `/compact` | Résume la conversation pour réduire l'historique |
| `/title [texte]` | Affiche ou change le titre de la session |
| `/id` | Affiche l'identifiant de la session |
| `/export` | Copie le transcript utilisateur/assistant dans le presse-papiers |
| `/attach <chemin>` | Joint une image au prochain message (`/attach clear` vide la sélection) |
| `/abort` | Annule l'exécution en cours (TUI ; `Ctrl+C` aussi en mode mini) |
| `/exit`, `/quit` | Quitte |

Les commandes personnalisées sont des fichiers Markdown sous `.2code/commands/` (workspace) ou
`~/.2code/commands/` (global). `$ARGUMENTS` et `$1`…`$9` sont remplacés à l’exécution.
Voir [`docs/CUSTOMIZATION.md`](docs/CUSTOMIZATION.md) pour `AGENTS.md`, compétences `SKILL.md`,
commandes Markdown et configuration des serveurs MCP.

Pour connaître l’état réel de distribution et des mises à jour, consulter
[`docs/INSTALL.md`](docs/INSTALL.md), [`docs/UPDATE.md`](docs/UPDATE.md),
[`docs/FREE-MODELS.md`](docs/FREE-MODELS.md) et la
[`checklist de publication`](docs/PUBLICATION-CHECKLIST.md). Les commandes npm et les assets GitHub
Releases ne doivent pas être considérés comme disponibles tant qu’ils ne sont pas publiés.

Une saisie réduite à `/` puis `Entrée` ouvre aussi le menu des commandes.

## Outils de l'agent

- `read_file` : lecture avec numéros de ligne (`offset`, `limit`)
- `write_file` : création / réécriture complète (checkpoint avant écriture)
- `edit_file` : remplacement exact et unique (`old_string` → `new_string`, `replace_all` possible ;
  checkpoint avant édition)
- `list_dir`, `glob`, `grep` : exploration et recherche dans le workspace
- `bash` : commandes shell dans le workspace (`cmd.exe` sous Windows, `/bin/sh` ailleurs), timeout
  configurable et sortie tronquée proprement
- `update_plan` : plan de tâches pour les demandes complexes (affiché dans la barre d'état)
- `webfetch` : récupération d'une URL HTTP(S)
- `video_probe`, `video_edit` : inspection et montage vidéo/audio professionnel via ffmpeg/ffprobe
  (coupe, assemblage normalisé avec fondu, transformations, texte incrusté, audio, miniatures)
- `image_generate` : génération d'image PNG/JPEG/WebP via l'API Images compatible OpenAI, avec une
  clé API explicite (jamais le jeton OAuth ChatGPT)
- `computer_use` : pilotage du bureau opt-in (capture d'écran, fenêtres, applications, souris,
  clavier) — désactivé par défaut

Tous les chemins d'outils sont confinés au workspace (y compris une protection contre les liens
symboliques qui en sortiraient). Les sorties sont limitées pour éviter de saturer le contexte.

### Outils vidéo, image et bureau

`2.0-code doctor` indique quels prérequis sont présents. Aucun outil externe n'est téléchargé
automatiquement.

- **Vidéo/audio** : installez `ffmpeg` et `ffprobe` dans le `PATH` (par exemple
  `winget install Gyan.FFmpeg`, `brew install ffmpeg` ou `sudo apt install ffmpeg`), ou définissez
  `TWOCODE_FFMPEG_PATH` / `TWOCODE_FFPROBE_PATH`. `video_edit` accepte :
  - `trim` : segment `start`/`end` ou `duration`, réencodage H.264/AAC maîtrisé ;
  - `concat` : 2 à 20 clips normalisés (résolution, cadence, audio silencieux ajouté si besoin) avec
    fondu croisé optionnel (`transition`) ;
  - `transform` : redimensionnement, recadrage, rotation, vitesse (`speed`), niveaux de gris,
    cadence et coupure du son ;
  - `text` : incrustation `drawtext` avec position, taille, couleur et plage temporelle ; le texte
    est transmis par un fichier temporaire nettoyé après l'exécution ;
  - `audio` : extraction (`extract`), remplacement (`replace`) ou suppression (`mute`) ;
  - `thumbnail` : image à un instant donné, avec largeur optionnelle.
  Les entrées et sorties restent dans le workspace et la sortie doit différer des entrées. Les
  options sont transmises directement à ffmpeg sans shell.
- **Image** : `image_generate` utilise l'API Images compatible OpenAI. La clé est lue dans
  `OPENAI_IMAGE_API_KEY`, sinon `OPENAI_API_KEY`, sinon la clé OpenAI active enregistrée avec
  `2.0-code auth login openai`. Le point d'entrée peut être changé avec
  `OPENAI_IMAGE_BASE_URL` (défaut `https://api.openai.com/v1`). Modèle par défaut : `gpt-image-1`.
  La clé n'est jamais affichée dans les résultats et le jeton OAuth ChatGPT n'est pas utilisé pour
  cette API ; l'appel peut être facturé par le fournisseur selon le modèle choisi. Aucun quota
  gratuit n'est supposé.
- **Pilotage du bureau** : `computer_use` est désactivé par défaut. Définissez explicitement
  `TWOCODE_COMPUTER_USE=1` pour l'autoriser ; en mode `ask`, chaque action demande ensuite
  confirmation. Actions disponibles : `screenshot` (PNG enregistré dans le workspace, OCR via
  `tesseract` s'il est installé), `list_windows`, `open_app`, `focus_window`, `click`, `type_text`,
  `press_key` (ex. `CTRL+S`) et `wait`. Sous Windows, l'outil s'appuie sur PowerShell ; sous macOS,
  activez les autorisations Accessibilité/Enregistrement d'écran et installez `cliclick` pour la
  souris ; sous Linux, installez `xdotool` et selon les besoins `wmctrl`, `gnome-screenshot`, `scrot`
  ou ImageMagick `import`. Les captures peuvent contenir des données sensibles : ne les utilisez
  qu'avec consentement, et sachez que le texte OCR retourné à l'agent est envoyé au fournisseur du
  modèle. L'outil ne contourne jamais un refus de permission ou l'absence d'opt-in.

## Permissions

Trois modes par session :

- `ask` (défaut) : demande confirmation avant chaque outil mutatif (`write_file`, `edit_file`,
  `bash`, `video_edit`, `image_generate`, `computer_use`, etc.). Réponses : `once`, `always`,
  `reject`. `computer_use` exige en plus l'opt-in `TWOCODE_COMPUTER_USE=1`, même en mode `auto`.
- `auto` : approuve automatiquement les outils mutatifs (`--auto`, `/auto`).
- `readonly` : refuse tous les outils mutatifs et désactive `/undo` (`--readonly`, `/readonly`).

Une réponse `always` est mémorisée en base par couple `session + outil`. En mode `run` non
interactif, une permission `ask` est automatiquement refusée avec un message invitant à relancer avec
`--auto`. En mode mini pipé, la ligne suivante est lue comme réponse de permission si une demande est
en attente.

## Fournisseurs et configuration

Le catalogue des fournisseurs/modèles est un instantané versionné dérivé de [Models.dev](https://models.dev),
distribué sous licence MIT (voir [`packages/core/src/PROVIDERS-CATALOG-LICENSE`](packages/core/src/PROVIDERS-CATALOG-LICENSE)
et [`providers.catalog.meta.json`](packages/core/src/providers.catalog.meta.json)). Il sert à la découverte et à
l’affichage : une entrée « catalogue » ne signifie pas que son authentification ou son endpoint fonctionne dans
2.0 CODE. Les entrées marquées ainsi ne sont pas sélectionnables comme modèle actif avant configuration d’un
adaptateur ou d’un fournisseur compatible dans `.2code.json`.

Pour les mainteneurs, actualiser l’instantané avec `bun run catalog:sync`. La commande conserve uniquement les
métadonnées utiles au client et refuse un catalogue anormalement incomplet. Vérifier les changements, les liens
officiels et les méthodes d’authentification avant publication ; les prix et capacités restent indicatifs.

Fournisseurs préconfigurés (endpoints OpenAI-compatibles) :

| Provider | Clé(s) `.env` | Modèle par défaut |
| --- | --- | --- |
| `gemini` | `GEMINI_API_KEY` ou `GOOGLE_API_KEY` | `gemini-3.5-flash-lite` |
| `groq` | `GROQ_API_KEY` | `llama-3.3-70b-versatile` |
| `mistral` | `MISTRAL_API_KEY` | `mistral-small-latest` |
| `opencode` | `OPENCODE_API_KEY` | `deepseek-v4.1-flash-free` |
| `openai` | `OPENAI_API_KEY` | `gpt-4.1-mini` |
| `chatgpt` | OAuth SIWC via `2code auth login chatgpt` | catalogue du compte après connexion |
| `cyberneurova` | `OPENROUTE_API_KEY` ou `CYBERNEUROVA_API_KEY` (ou clé enregistrée) | `cyberneurova/glm5.3` (OpenRoute, pay-as-you-go) |
| `cyberneurova-plan` | `CYBERNEUROVA_HARNESS_KEY` (ou clé enregistrée) | `cyberneurova/glm5.3` (clé harness Pro/Pro Max, 1,5×) |
| `openrouter` | `OPENROUTER_API_KEY` | `openai/gpt-4.1-mini` |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-chat` |
| `xai` | `XAI_API_KEY` | `grok-4.5` |
| `watt` | `WATT_API_KEY` | `GLM-5.2` |
| `zai` | `ZHIPU_API_KEY` | `glm-5.3` |
| `zai-coding-plan` | `ZHIPU_API_KEY` (clé compatible Coding Plan) | `glm-5.3-flash` |
| `ollama` | aucune clé requise (`OLLAMA_API_KEY` optionnelle) | `qwen2.5-coder:7b` (`http://127.0.0.1:11434/v1`) |
| `custom` | `CUSTOM_API_KEY` ou `apiKeyEnv` | à fournir avec `--base-url` et `--model` |

### Connexions par clé API

Les clés peuvent être enregistrées localement sans les placer dans une commande shell :

```sh
2code auth login                 # choisir le fournisseur, saisie masquée
2code auth login deepseek        # connexion directe à un fournisseur connu
2code auth login openai --label Travail  # libellé optionnel ; suffixe numérique si déjà pris
2code auth use openai 2          # activer une clé par id, libellé ou numéro
2code auth status                # lister fournisseurs, clés et comptes, jamais les secrets
2code auth logout openai 2       # supprimer une clé ciblée (sans sélecteur : choix si plusieurs)
```

Plusieurs clés peuvent être enregistrées pour un même fournisseur. Chaque entrée possède un `id`, un
`label` et un état actif ; la clé active est utilisée pour les requêtes et le renouvellement. L’ancien
format mono-clé de `credentials.json` est migré automatiquement à la lecture. Dans la TUI, `/connect`
liste les clés enregistrées du fournisseur : saisissez une clé puis `Entrée` pour l’ajouter, ou
laissez le champ vide et utilisez ↑/↓ puis `Entrée` pour activer une clé existante. `Ctrl+D` deux
fois supprime la clé sélectionnée. Après l’ajout, la TUI interroge l’endpoint de modèles du fournisseur
avec la nouvelle clé et ouvre une liste filtrable ; `Entrée` applique le modèle choisi à la session.
Si la découverte est indisponible, les modèles du preset sont présentés comme non vérifiés. La clé
reste masquée ; elle n’est pas incluse dans la réponse de découverte ni dans les journaux.

Les nouveaux presets Mistral, xAI, Watt Cloud et Z.AI utilisent le transport chat OpenAI-compatible
et une clé propre au fournisseur. La connexion locale est câblée, mais la disponibilité dépend du compte,
du modèle et des conditions du fournisseur ; aucun test de compte réel n’est impliqué par le statut « clé enregistrée ».

`2code connect [provider]` est un alias de `auth login`. Dans la TUI, `/connect` ouvre le
sélecteur et la saisie masquée ; `Ctrl+P` propose aussi l’action. Pour l’automatisation, la clé peut
être lue depuis stdin avec `2code auth login openai --key-stdin` (éviter de la mettre dans les
arguments du processus). Les clés sont conservées dans `%USERPROFILE%\\.2code\\credentials.json`
(ou `$HOME/.2code/credentials.json`, remplaçable avec `TWOCODE_HOME`), écriture atomique et mode
`0600` sur les systèmes Unix. Elles ne sont pas chiffrées par l’application ; protégez le compte
utilisateur et le répertoire. `logout` ne supprime pas les clés des variables d’environnement ni des
fichiers de configuration. Ces commandes enregistrent et résolvent les clés ; elles ne constituent
pas à elles seules une validation en ligne de la clé auprès du fournisseur.

`2code auth login chatgpt` est un parcours distinct **SIWC (Sign in with ChatGPT)** : OAuth dans le
navigateur, sans demander le mot de passe ChatGPT ni utiliser une clé API OpenAI. L’usage du forfait
ChatGPT n’est possible que si OpenAI autorise le compte à partager son usage et si l’utilisateur
accorde cette permission dans le navigateur. La connexion OAuth seule ne garantit donc pas le quota.
Un compte gratuit peut tenter la connexion, mais 2.0-CODE ne peut ni activer l’éligibilité ni étendre
le quota : si OpenAI ne fournit pas le scope `chatgpt.tokens.use.direct` ou renvoie
`subscription_sharing_user_not_eligible`, l’usage du modèle est refusé. Aucun basculement silencieux
vers une API payante n’a lieu. Pour l’essayer, lancez `2code auth login chatgpt`, choisissez le compte
voulu, puis acceptez explicitement l’usage du forfait si OpenAI le propose. Vérifiez et révoquez les
autorisations depuis [ChatGPT → Paramètres → Usage](https://chatgpt.com/settings/usage).

Plusieurs comptes ChatGPT peuvent être enregistrés localement : `2code auth login chatgpt` ajoute ou
renouvelle le compte actif, `2code auth login chatgpt --add --label Perso` ajoute un autre compte,
`2code auth use chatgpt "OpenAI 2"` active un compte existant et `2code auth logout chatgpt "OpenAI 2"`
le retire. `2code auth status` affiche les libellés, emails et le compte actif sans jamais exposer de
jeton. Les comptes sont stockés dans `chatgpt-accounts.json` (l’ancien `chatgpt-oauth.json` est migré à
la lecture puis supprimé à la première écriture) ; seul le compte actif alimente les jetons, le
renouvellement et le catalogue de modèles. Dans la TUI, `/connect` → ChatGPT permet d’ajouter, activer
ou supprimer un compte. L’éligibilité au partage d’usage reste décidée par OpenAI pour chaque compte.

Cette intégration open-source suit le flux SIWC officiel ; elle est encore expérimentale. Elle
n’embarque pas le DevKit OpenAI sous licence non commerciale.
Références : [guide officiel d’usage du forfait dans une application open source](https://developers.openai.com/siwc/token-sharing-open-source), [inscription OAuth](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [limites de l’aperçu](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

### Compte CyberNeurova (Sign in with CyberNeurova)

CyberNeurova propose trois identifiants distincts, à ne pas confondre :

- **Clé API OpenRoute** (`cyberneurova`) : pay-as-you-go, à créer sur
  [OpenRoute → Keys](https://openroute.cyberneurova.com/account/keys) ; elle sert aux modèles avec
  `2code auth login cyberneurova` (ou `--mode api`).
- **Clé harness** (`cyberneurova-plan`) : réservée aux plans Pro/Pro Max, à créer dans
  `Settings → Developer → Create harness key` ; consommation comptée à 1,5× du plan. Utilisez
  `2code auth login cyberneurova-plan` (ou `--mode plan`). Aucun quota n’est garanti par 2.0 CODE.
- **Compte CyberNeurova** (`cyberneurova-account`) : OAuth 2.0 Authorization Code + PKCE S256 via le
  navigateur, avec retour sur `http://127.0.0.1:<port libéré>/callback`. Il fournit uniquement
  l’identité (`sub`, nom, e-mail, photo) et **aucun accès aux modèles, au plan, aux chats ni à la
  facturation**. Ce n’est pas une clé de modèle et il n’existe aucun repli silencieux vers une API
  payante.

Pour activer le compte OAuth, créez une application dans
`https://chat.cyberneurova.ai/settings` → `Settings → Developer → New App` (nom sans
« CyberNeurova », « Akilineuro » ni « OpenRoute ») et enregistrez le redirect URI
`http://127.0.0.1/callback` : n’importe quel port libre fonctionne pour `127.0.0.1`. Définissez
ensuite `CYBERNEUROVA_CLIENT_ID` (identifiant public) dans `%USERPROFILE%\.2code\.env` ou dans le
`.env` du workspace. `CYBERNEUROVA_CLIENT_SECRET` est optionnel : sans lui, la connexion fonctionne
mais le jeton ne peut être ni renouvelé sans reconnexion, ni révoqué à distance. Ne committez jamais
ce secret et aucun client_id/client_secret n’est embarqué dans l’application.

```sh
2code auth login cyberneurova-account          # ouvre le navigateur ou affiche le lien de secours
2code auth status                              # identité, validité et possibilité de renouvellement
2code auth refresh cyberneurova-account        # renouvelle le jeton (client_secret requis)
2code auth logout cyberneurova-account         # révoque si possible puis supprime la session locale
2code auth login --mode account                # équivalent de login cyberneurova-account
```

Dans la TUI, `/connect` → `Compte CyberNeurova (OAuth)` (ou `/connect cyberneurova-account`) affiche
le compte connecté, son `sub`, la validité du jeton et les actions `Se reconnecter`, `Rafraîchir le
jeton` et `Se déconnecter` (confirmation par une seconde pression sur `Entrée`). Pendant la
connexion, le lien d’autorisation de secours s’affiche dans la modale sans casser l’interface et `Y`
le copie dans le presse-papiers. Les jetons ne sont jamais affichés dans la TUI, la CLI ou les
réponses HTTP. La session est stockée localement dans `%USERPROFILE%\.2code\cyberneurova-account.json`
(mode `0600` sur Unix), sans le client_secret.

La déconnexion supprime la session locale ; la révocation distante du jeton n’est tentée qu’avec
`CYBERNEUROVA_CLIENT_ID` et `CYBERNEUROVA_CLIENT_SECRET`, et ne déconnecte pas le compte du site
CyberNeurova lui-même. Le serveur HTTP expose aussi `GET /auth/cyberneurova/status`,
`POST /auth/cyberneurova/refresh` et `DELETE /auth/cyberneurova/account` (mêmes règles de sécurité,
jetons jamais renvoyés). Références officielles :
[Authentication](https://cyberneurova.com/docs/oauth) et
[Sign in with CyberNeurova](https://cyberneurova.com/docs/sign-in).

Pour utiliser les modèles CyberNeurova, ajoutez donc séparément une clé OpenRoute ou une clé harness
via `/connect` ou `2code auth login cyberneurova` / `cyberneurova-plan`.

### Routage spécialisé (opt-in)

Le routeur est désactivé par défaut. Quand `routing.enabled` vaut `true`, il classe la demande avec
des règles locales explicites, choisit le modèle configuré pour le domaine, valide sa configuration,
puis met à jour le modèle de la session. Domaines disponibles : `development`, `research`, `math`,
`security`, `system`, `data`, `automation`, `writing`, `planning` et `general`. Chaque domaine
injecte des consignes spécialisées adaptées à la tâche.

```json
{
  "provider": "gemini",
  "model": "gemini-3.5-flash-lite",
  "routing": {
    "enabled": true,
    "default": { "provider": "gemini", "model": "gemini-3.5-flash-lite" },
    "review": { "provider": "openai", "model": "gpt-4.1-mini" },
    "domains": {
      "development": { "provider": "openai", "model": "gpt-4.1-mini" },
      "research": { "provider": "gemini", "model": "gemini-3.5-pro" },
      "security": { "provider": "openai", "model": "gpt-4.1" }
    }
  }
}
```

Une route de spécialiste qui n'a pas de clé, de base URL ou de modèle valide échoue clairement :
aucune bascule silencieuse n'est faite. Le routeur choisit **un spécialiste principal par demande**.
La propriété `review` active une deuxième passe de contrôle, sans outils ni raisonnement privé exposé ;
elle peut demander une unique correction bornée. Si la relecture échoue, la réponse reste visible et
est explicitement marquée non vérifiée. La collaboration parallèle et le vote entre plusieurs modèles
ne sont pas encore implémentés.

La configuration actuelle du projet (`D:\2.0 CODE\.2code.json` et `.env`, non versionné) utilise
Gemini avec `gemini-3.5-flash-lite`. Les clés ne sont jamais affichées en clair par `doctor` ni
committées.

Résolution de la clé API (de la priorité la plus forte à la plus faible) :

1. Clé explicite dans la configuration JSON fusionnée (`apiKey`)
2. Variables d'environnement réelles et fichiers `.env` : global `%USERPROFILE%\.2code\.env`, puis racine de la version active indiquée
   par `~/.2code/current-app.txt` (ou `D:\2.0 CODE` dans le dépôt), puis `.env` du workspace
3. Fichier local `credentials.json`
4. Presets internes

Les fichiers JSON de configuration sont fusionnés depuis `%USERPROFILE%\.2code\config.json`, puis la racine de l'application
   (`.2code.json` dans le dépôt), puis `.2code.json` du workspace

En installation globale, la configuration copiée dans `~/.2code` sert de base lorsque le dossier
courant n'a ni `.env` ni `.2code.json` ; un `.env` ou `.2code.json` dans le workspace reste prioritaire.

`TWOCODE_BASE_URL` permet aussi de surcharger la base URL du fournisseur. `TWOCODE_HOME` change le
dossier global des données (défaut : `%USERPROFILE%\.2code`).

Exemple de `.2code.json` :

```json
{
  "provider": "gemini",
  "model": "gemini-3.5-flash-lite",
  "permissionMode": "ask",
  "maxSteps": 30,
  "timeoutMs": 300000,
  "providers": {
    "custom": {
      "baseURL": "https://mon-endpoint/v1",
      "apiKeyEnv": "MON_API_KEY",
      "defaultModel": "mon-modele"
    }
  }
}
```

Autres clés reconnues : `baseURL`, `apiKey`, `apiKeyEnv`, `headers`, `maxTokens`, `temperature`, et
par fournisseur `baseURL`, `model`, `apiKey`, `apiKeyEnv`, `headers`, `defaultModel`.

Le délai de connexion/réponse initiale du fournisseur est de **5 minutes par défaut** et se règle avec
`timeoutMs` (millisecondes) dans `.2code.json`. Les commandes `bash` utilisent également 5 minutes par
défaut (paramètre `timeout` disponible pour l'outil) ; les récupérations web attendent jusqu'à 60 secondes.
Le client modèle gère le streaming SSE, les appels d'outils (y compris les appels parallèles et les
signatures de raisonnement `extra_content.google.thought_signature` de Gemini) et les retries sur
`408/409/429/5xx`. Le délai du fournisseur couvre actuellement l'établissement de la connexion et les
en-têtes initiaux ; il ne limite pas la durée totale d'un flux déjà commencé.

## Sessions, annulation et stockage

- Base SQLite : `%USERPROFILE%\.2code\2code.db` (surcharge possible via `TWOCODE_HOME`, ou via l'option
  `dbPath` de `startServer()` en usage programmatique). Tables : sessions, messages, checkpoints,
  règles de permissions.
- Un seul run actif à la fois par session (`AbortController`).
- Événements diffusés sur le bus et en SSE : `message.*`, `reasoning.delta`, `tool.*`,
  `permission.*`, `todo.updated`, `undo.completed`, `session.idle`, `session.error`,
  `session.aborted`, `session.compacted`, `session.updated`, `agent.step`.
- Un message utilisateur crée la session/titre si nécessaire ; l'agent boucle jusqu'à une réponse
  finale, la limite `maxSteps`, une erreur ou une annulation.
- `/undo` restaure ou supprime le dernier fichier modifié via `write_file`/`edit_file`. Les
  checkpoints sont stockés sous `%USERPROFILE%\.2code\checkpoints\<session>\`. Les modifications
  faites par `bash` ne sont pas annulables par `/undo` (utilise git pour ça).
- `/compact` résume l'historique via le modèle puis remplace les messages par un résumé utilisateur.

## Serveur HTTP

`2code.cmd serve [--port 4096] [--host 127.0.0.1] [--password <mdp>]` démarre un serveur Hono local.
Si `--password` (ou `TWOCODE_SERVER_PASSWORD`) est défini, toutes les routes sauf `GET /health`
exigent `Authorization: Bearer <mdp>` ou l'en-tête `x-2code-password`.

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/health` | État du serveur |
| `GET` | `/config` | Configuration résolue (sans la clé API) |
| `GET` | `/providers` | Fournisseurs et modèles disponibles |
| `GET` | `/session?workspace=...` | Liste des sessions (filtre workspace optionnel) |
| `POST` | `/session` | Crée une session |
| `GET` | `/session/:id` | Session + messages |
| `GET` | `/session/:id/messages` | Messages de la session |
| `PATCH` | `/session/:id` | Modifie titre, modèle, fournisseur ou mode de permissions |
| `DELETE` | `/session/:id` | Supprime la session |
| `POST` | `/session/:id/message` | Envoie un prompt et diffuse les événements en SSE |
| `POST` | `/session/:id/abort` | Annule le run actif |
| `POST` | `/session/:id/undo` | Dernier checkpoint |
| `POST` | `/session/:id/compact` | Compacte la conversation |
| `POST` | `/permission/:id/reply` (ou `/permission/:id`) | Répond `once` / `always` / `reject` |
| `GET` | `/event` | Flux SSE global de tous les événements |

Un flux SSE de prompt se termine sur `session.idle` (ou une erreur suivie d'inactivité). Si le client
coupe la connexion, le run de la session est annulé.

## Architecture

```text
package.json / tsconfig.json / 2code.cmd     workspace Bun + lanceur de développement Windows
install.cmd / install.ps1 / install.sh       installateurs publics (globaux, par utilisateur)
release/2.0-code/                            distribution générée (ignorée par git)
packages/
  schema/src/index.ts       schémas Zod, types partagés, EventMap/BusEvent
  core/src/
    config.ts               .env, .2code.json, presets providers, routage configurable
    orchestrator.ts         classification déterministe, profils spécialisés et sélection de route
    provider.ts             client OpenAI-compatible SSE + tool calling + retries + extra_content
    database.ts             Drizzle ORM + bun:sqlite : sessions, messages, checkpoints, permissions
    bus.ts                  PubSub Effect + flux Stream + listeners synchrones
    permission.ts           service Effect : ask / reply / cancelSession
    tools.ts                catalogue d'outils, permissions, checkpoints, confinement workspace
    tool-runtime.ts         types partagés des outils et ToolError
    modern-tools.ts         vidéo ffmpeg/ffprobe, image_generate, computer_use opt-in
    agent.ts                boucle agent multi-étapes, sessions, abort, undo, compact, titrage
    index.ts                makeAppLayer(dbPath), exports
  server/src/index.ts       Hono : routes REST, SSE, auth ; startServer() + ManagedRuntime
  cli/src/
    index.ts                parsing d'arguments, commandes run/mini/tui/serve/sessions/doctor
    client.ts               ApiClient REST + promptStream()/eventStream() SSE
    output.ts               PlainRenderer, aide, formatage outils/permissions
  tui/src/index.tsx         App SolidJS/OpenTUI : landing, palette Ctrl+P, aide, transcript, permissions
  tui/dist/index.js         bundle TUI produit par bun run build:tui
scripts/
  build-tui.ts              build Bun + plugin Solid vers packages/tui/dist
  build-dist.ts             distribution autonome : CLI compilée, TUI, @opentui/core runtime
  install.ts                installation/désinstallation globale dans ~/.2code + PATH
  test-tui.tsx              smoke test TUI (client mock, testRender, frames optionnelles)
  run-tui-test.ts           compile/exécute le smoke test TUI
archive/python-prototype/   ancien prototype Python (remplacé par cette implémentation)
tests/provider.test.ts      test unitaire streamChat (SSE, appels d'outils, extra_content)
tests/modern-tools.test.ts  tests vidéo (faux ffmpeg/ffprobe), image (fetch simulé), computer_use et opt-in
```

## Tests et vérifications

```powershell
bun run typecheck   # tsc 7.1.2 --noEmit sur tout le workspace
bun run build:tui   # reconstruit le bundle OpenTUI/Solid
bun run test:tui    # smoke test TUI : landing/logo, palette, flèches, aide, permission, complétion, Ctrl+N, multi-clés, comptes ChatGPT et CyberNeurova
bun test            # suite complète : provider, credentials, OAuth ChatGPT/CyberNeurova, serveur, outils modernes, etc.
bun run build:dist  # construit release/2.0-code
```

Les tests `modern-tools.test.ts` utilisent de faux binaires `ffmpeg`/`ffprobe` et un `fetch`
simulé : ils ne nécessitent donc ni compte payant ni accès réseau. `2.0-code doctor` permet de
vérifier la présence réelle de ffmpeg, ffprobe, tesseract, la clé API image et l'opt-in bureau.

Flux vérifiés pendant le développement : `doctor --ping` sur Gemini, `run` sans/avec outils
(`update_plan`, `write_file`, `read_file`, `bash`), permissions `ask`/`auto`/`readonly`, réponse
`always` mémorisée, `/undo`, `/compact`, annulation pendant `bash`, serveur autonome avec auth
Bearer / `x-2code-password` et flux SSE. L'installation globale a été testée depuis un dossier
externe : `2code --version`, `& "2.0-code" --version`, `2code doctor` et un `2code run` réel via
Gemini ; le bundle TUI installé dans `~/.2code/app-<version>-<id>` a aussi passé le smoke test avec son
`@opentui/core` local.

## Limites connues

- Les fournisseurs utilisent l'API Chat Completions OpenAI-compatible ; Claude natif (Messages API)
  et OAuth d'abonnement ne sont pas intégrés.
- Les modèles gratuits OpenCode Console sont réservés au client OpenCode d'après sa documentation ;
  le provider `opencode` tente l'endpoint compatible avec `OPENCODE_API_KEY`.
- Les sous-agents isolés, LSP, diff interactif avant écriture, checkpoints Git, fork/partage distant,
  mise en file des prompts et UI desktop/web restent à développer. MCP local/HTTP, règles de projet,
  compétences et commandes Markdown personnalisées sont désormais intégrés, mais leur compatibilité
  dépend des serveurs/manifestes externes et n’implique pas une parité totale avec OpenCode.
- Les permissions `always` sont mémorisées par session et par outil.
- Les outils vidéo dépendent de ffmpeg/ffprobe installés séparément. `computer_use` dépend des
  autorisations système et d'outils tiers selon la plateforme ; il est volontairement désactivé par
  défaut et n'est pas équivalent à un contrôle visuel complet sans OCR disponible. La génération
  d'image nécessite une clé API compatible et peut être facturée.

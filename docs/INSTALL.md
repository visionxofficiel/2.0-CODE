# Installation — état de préparation

Les installateurs source existants (`install.ps1`, `install.sh`, `install.cmd`) installent la build
locale du dépôt et nécessitent Bun. Ils ne sont **pas encore** un programme d’installation grand public
sans prérequis.

## Utiliser depuis les sources (contributeurs)

Prérequis : Bun 1.5+ et Git.

```bash
git clone https://github.com/visionxofficiel/2.0-CODE.git
cd 2.0-CODE
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build:dist
```

Sous Windows PowerShell, lancer `./install.cmd` ou `./install.ps1` depuis le dépôt. Sous macOS/Linux,
`./install.sh`. Ces scripts installent la build du checkout local ; ils ne téléchargent pas encore un
installeur signé depuis le site public.

## npm

La commande visée est `npm install -g 2.0-code`, puis `2.0-code`; le paquet n’est pas publié et le lanceur natif
sans Bun n’est pas validé. **Ne pas considérer cette commande comme disponible** avant la première
release npm officielle. Une fois publié, l’installateur npm téléchargera l’archive depuis la page
officielle [Téléchargements](https://visionxofficiel.github.io/2.0-CODE/downloads.html) et vérifiera
`SHA256SUMS.txt` avant extraction, sans redirection automatique vers GitHub. La page indique
honnêtement « Release en préparation » tant que les archives ne sont pas disponibles.

## Windows, Ubuntu/Linux et macOS

Un `.exe` Windows x64 est compilé localement dans `release/2.0-code-v0.1.2-windows-x64/2.0-code.exe`. Il est accompagné de
`dist/` et `node_modules/` dans ce dossier pour la TUI et ses modules ; ce n’est pas encore un
installateur public, signé ou validé sur une machine propre. Linux/macOS/ARM64 n’ont pas été compilés
localement. Consultez la page officielle
[Téléchargements](https://visionxofficiel.github.io/2.0-CODE/downloads.html) : elle liste uniquement
les archives réellement déployées sur le site et reste en « Release en préparation » tant qu’aucun
asset n’est disponible.

Le paquet sous `npm/2.0-code` est préparé pour télécharger l’archive de version correspondante depuis
le site et contrôler son SHA-256 ; il ne peut pas être installé depuis npm avant publication du paquet
**et** des archives correspondantes. Aucun de ces éléments n’a été publié.

## Fournisseurs

Après installation, configurez un fournisseur via `2.0-code auth login` (alias historique `2code`) ou les variables documentées dans
le README. Une clé reconnue n’est pas une garantie de quota, de facturation ou de disponibilité réelle.

Plusieurs clés peuvent coexister pour un même fournisseur ; le libellé est optionnel et la clé
saisie devient active :

```sh
2.0-code auth login openai --label Travail
2.0-code auth login openai --label Perso
2.0-code auth use openai Travail
2.0-code auth status
2.0-code auth logout openai Perso
```

Dans la TUI, `/connect` liste les clés du fournisseur : `↑`/`↓` pour sélectionner, `Entrée` avec un
champ vide pour activer, ou coller/saisir une nouvelle clé puis `Entrée` pour l’ajouter ; `Ctrl+D` deux
fois supprime la clé sélectionnée. Après l’ajout, une liste filtrable des modèles retournés pour cette
clé s’ouvre ; `Entrée` applique le modèle choisi à la session. Si le fournisseur ne permet pas la
découverte dynamique, la liste de secours est signalée comme non vérifiée. Les secrets ne sont jamais
affichés par `auth status` ni par la TUI.

### Connexion ChatGPT par OAuth (sans clé API)

Pour le flux SIWC open-source documenté par OpenAI :

```sh
2.0-code auth login chatgpt
2.0-code auth login chatgpt --add --label Perso
2.0-code auth use chatgpt Perso
2.0-code auth status
2.0-code auth logout chatgpt Perso
```

Plusieurs comptes ChatGPT peuvent être connectés et basculés avec `auth use` ; le compte actif
détermine les jetons, le renouvellement et le catalogue de modèles. Dans la TUI, `/connect` →
ChatGPT permet d’ajouter, activer ou supprimer un compte. Aucun jeton n’est affiché.

Terminez la connexion dans le navigateur et approuvez séparément l’utilisation du forfait si cette
permission est proposée. La connexion de compte n’implique pas que le quota est accordé. Un compte
gratuit peut tenter le flux, mais OpenAI décide si ce compte est éligible au partage d’usage. Si le
scope `chatgpt.tokens.use.direct` n’est pas accordé ou si le service retourne
`subscription_sharing_user_not_eligible`, il n’existe pas de quota ChatGPT utilisable depuis 2.0-CODE
pour ce compte à ce moment-là. L’application ne contourne pas ce refus et ne facture pas une API en
repli. Les limites et l’accès peuvent être contrôlés dans [ChatGPT → Paramètres → Usage](https://chatgpt.com/settings/usage).

### Compte CyberNeurova (OAuth, identité uniquement)

L’application OAuth doit être créée dans `https://chat.cyberneurova.ai/settings` →
`Settings → Developer → New App`, avec le redirect URI `http://127.0.0.1/callback` (tout port libre
fonctionne sur `127.0.0.1`). Renseignez `CYBERNEUROVA_CLIENT_ID` dans
`%USERPROFILE%\.2code\.env` ou le `.env` du workspace ; `CYBERNEUROVA_CLIENT_SECRET` est optionnel
et active le renouvellement du jeton ainsi que la révocation distante. Ne partagez ni ne committez
ces valeurs.

```sh
2.0-code auth login cyberneurova-account
2.0-code auth status
2.0-code auth refresh cyberneurova-account
2.0-code auth logout cyberneurova-account
```

Dans la TUI, `/connect cyberneurova-account` affiche le compte connecté, le lien de secours
(`Y` pour le copier), le renouvellement et la déconnexion. Le compte OAuth ne donne accès ni aux
modèles, ni au plan, ni aux chats, ni à la facturation : pour utiliser les modèles, connectez
séparément une clé OpenRoute (`2.0-code auth login cyberneurova`) ou une clé harness Pro/Pro Max
(`2.0-code auth login cyberneurova-plan`, consommation 1,5×). Aucun quota n’est garanti.

## Outils modernes (optionnels)

Les outils vidéo, génération d’image et pilotage du bureau ne sont pas embarqués dans le binaire :
ils s’appuient sur des prérequis explicites. `2.0-code doctor` affiche leur état.

- **Vidéo** : installer `ffmpeg` et `ffprobe` dans le `PATH` (`winget install Gyan.FFmpeg` sous
  Windows, `brew install ffmpeg` sous macOS, `sudo apt install ffmpeg` sous Ubuntu/Debian) ou définir
  `TWOCODE_FFMPEG_PATH` et `TWOCODE_FFPROBE_PATH`. Les outils `video_probe` et `video_edit` gèrent
  coupe, assemblage avec fondu, transformations, texte, audio et miniatures.
- **Image** : définir `OPENAI_IMAGE_API_KEY` (ou `OPENAI_API_KEY`), ou enregistrer une clé OpenAI via
  `2.0-code auth login openai`. `OPENAI_IMAGE_BASE_URL` permet de cibler une API Images compatible.
  L’outil `image_generate` n’utilise jamais le jeton OAuth ChatGPT et peut entraîner une
  facturation selon le fournisseur et le modèle ; aucun quota gratuit n’est garanti.
- **Bureau** : `computer_use` reste désactivé sans `TWOCODE_COMPUTER_USE=1`. Sous macOS, autoriser
  l’application dans Accessibilité et Enregistrement d’écran, et installer `cliclick` pour la
  souris. Sous Linux, installer `xdotool` et selon les besoins `wmctrl`, `gnome-screenshot`, `scrot`
  ou ImageMagick `import`. `tesseract` est optionnel pour extraire le texte des captures. Les
  captures sont enregistrées dans le workspace et le texte OCR est transmis au fournisseur du
  modèle : n’utilisez cet outil qu’avec consentement et en mode de permissions explicites.

## Dépannage

- `bun: command not found` : installer Bun depuis sa documentation officielle, ouvrir un nouveau shell,
  puis vérifier `bun --version`.
- `2.0-code` non trouvé après installation locale : ajouter le dossier `~/.2code/bin` au PATH et ouvrir
  un nouveau terminal.
- HTTP 429 : quota/rate limit fournisseur ; attendre la fenêtre documentée ou choisir un autre accès
  autorisé, ne pas contourner la limite.
- Pour une release, checksum, rollback et auto-update, consulter [`UPDATE.md`](UPDATE.md) après la
  mise en œuvre effective de ces mécanismes.

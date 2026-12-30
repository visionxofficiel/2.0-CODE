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

## 0.1.2 — correction du build natif et gestion multi-comptes

- Le smoke natif vérifie désormais que le diagnostic expose le bundle TUI sans exiger une clé API ;
  l’absence de configuration fournisseur ne doit pas invalider le build.
- Runner macOS ARM corrigé vers `macos-15`.
- Version affichée par le binaire synchronisée avec le paquet et la release.
- OAuth ChatGPT : lien de secours affiché dans le terminal si le navigateur tarde à s’ouvrir ;
  `id_token_hint` retiré du lien affiché ; éligibilité et refus laissés à OpenAI sans repli payant.
- Plusieurs clés API par fournisseur (`auth login --label`, `auth use`, `auth logout` ciblé) avec
  migration automatique de l’ancien format `credentials.json` et secrets jamais affichés.
- Plusieurs comptes ChatGPT (`auth login chatgpt --add`, `auth use chatgpt`, `auth logout chatgpt`)
  stockés localement ; le compte actif pilote les jetons, le renouvellement et le catalogue de modèles.
  L’ancien `chatgpt-oauth.json` est migré à la lecture.
- TUI `/connect` : ajout, activation et suppression (Ctrl+D deux fois) des clés API et comptes ChatGPT,
  avec libellés, email et marqueur actif sans exposer les secrets. Après ajout d’une clé, découverte
  des modèles liés via l’endpoint du fournisseur et écran de sélection filtrable ; la clé reste masquée.
- Collage fiable des clés API dans la TUI via collage terminal ou `Ctrl+V`/`Cmd+V`, avec nettoyage,
  limite de taille et champ toujours masqué.
- Compte CyberNeurova (Sign in with CyberNeurova) intégré à la TUI, à la CLI et à l’API : OAuth 2.0
  Authorization Code + PKCE S256 avec retour loopback, écran de compte affichant l’identité (`sub`,
  nom, e-mail) et la validité du jeton, lien d’autorisation de secours affiché dans la modale et
  copiable avec `Y`, renouvellement (`auth refresh cyberneurova-account`, `POST
  /auth/cyberneurova/refresh`) et déconnexion confirmée avec révocation distante lorsqu’un
  `CYBERNEUROVA_CLIENT_SECRET` est configuré. Les jetons ne sont jamais affichés ; un fichier de
  compte corrompu est nettoyé à la déconnexion. Rappel explicite : ce compte OAuth ne donne accès ni
  aux modèles, ni au plan, ni aux chats, ni à la facturation ; une clé OpenRoute ou harness reste
  requise pour les modèles.
- Outils modernes ajoutés à l’agent :
  - `video_probe` et `video_edit` (ffmpeg/ffprobe optionnels) : inspection, coupe, assemblage
    normalisé avec fondu croisé, recadrage/redimensionnement/rotation/vitesse, texte incrusté via
    fichier temporaire nettoyé, extraction/remplacement/coupure audio et miniatures ;
  - `image_generate` : génération PNG/JPEG/WebP via l’API Images compatible OpenAI avec clé
    explicite (`OPENAI_IMAGE_API_KEY`, `OPENAI_API_KEY` ou clé OpenAI enregistrée), jamais le jeton
    OAuth ChatGPT ; erreurs masquant la clé ; coût éventuel laissé au fournisseur ;
  - `computer_use` : pilotage du bureau **opt-in** (`TWOCODE_COMPUTER_USE=1`) avec capture d’écran
    et OCR optionnel, liste/activation de fenêtres, ouverture d’application, clic, saisie clavier,
    raccourci et attente ; opt-in requis même en mode `auto`.
- `2.0-code doctor` affiche l’état de ffmpeg/ffprobe, de la clé API image, de `computer_use` et de
  l’OCR ; documentation README/INSTALL complétée ; 19 tests dédiés avec faux binaires et fetch simulé.
- Site public refondu en FR/EN, responsive et sans CDN/analytics ; page Téléchargements dédiée. Le
  workflow Pages sert les archives depuis le site après vérification SHA-256 ; tant qu’aucune release
  n’est publiée, le manifeste et la page indiquent « Release en préparation ». L’installateur npm ne
  redirige pas vers GitHub.

# Procédure de release

Cette procédure décrit l’automatisation préparée ; **aucune release n’a été exécutée**. La création
d’un tag `vX.Y.Z` déclenche le workflow `.github/workflows/release.yml` et publie automatiquement une
release GitHub, puis déclenche le workflow Pages pour servir les archives depuis le site public. Ne
créez/poussez pas de tag sans autorisation explicite.

## Artefacts prévus

Le workflow construit sur runners natifs et attend cinq archives :

- `2.0-code-vX.Y.Z-windows-x64.tar.gz` (contient `2.0-code.exe`)
- `2.0-code-vX.Y.Z-linux-x64.tar.gz`
- `2.0-code-vX.Y.Z-linux-arm64.tar.gz`
- `2.0-code-vX.Y.Z-darwin-x64.tar.gz`
- `2.0-code-vX.Y.Z-darwin-arm64.tar.gz`
- `SHA256SUMS.txt`, produit après collecte des cinq archives

Le paquet npm `npm/2.0-code` télécharge l’archive correspondant à sa version et à `os/arch` depuis
`https://visionxofficiel.github.io/2.0-CODE/downloads`, puis vérifie le SHA-256 avant extraction. Le
workflow Pages copie les archives validées dans le site ; le paquet ne doit être publié qu’après la
vérification de leur disponibilité à cette adresse. Aucun repli automatique vers GitHub n’est prévu.

## Avant le tag

1. Vérifier les changements et les secrets localement ; ne jamais ajouter `.env`, jetons, bases SQLite
   ou fichiers d’identifiants aux assets.
2. Exécuter `bun run typecheck`, `bun test`, `bun run test:tui`, `bun run build:dist` et
   `npm pack --dry-run ./npm/2.0-code`.
3. Vérifier que `package.json` et `npm/2.0-code/package.json` ont la même version.
4. Mettre à jour `CHANGELOG.md`, README et checklist ; confirmer que la version n’existe pas déjà.
5. Après autorisation de l’utilisateur, committer/pousser les sources et créer/pousser le tag versionné.

## Après le workflow

1. Contrôler que les cinq jobs natifs ont réussi et que `SHA256SUMS.txt` contient exactement les cinq
   archives publiées.
2. Vérifier le workflow Pages déclenché avec le tag et confirmer que la page Téléchargements passe à
   `available`, que les cinq URL locales répondent et que leurs SHA-256 correspondent au manifeste.
3. Télécharger une archive sur une machine propre par OS, vérifier le checksum et tester `--version`,
   `--help`, `doctor`, `auth status`, `sessions` et le démarrage TUI.
4. Avec identifiants npm valides, publier le seul dossier `npm/2.0-code` via
   `npm publish ./npm/2.0-code --access public`.
5. Tester `npm install -g 2.0-code` depuis zéro sur Windows/Linux/macOS, puis vérifier `npm view 2.0-code version` et la commande `2.0-code --version`.
6. En cas d’échec, ne pas republier à l’aveugle : corriger la version, régénérer les assets et documenter
   le changement.

## Limites actuelles

- La CI GitHub n’a pas encore exécuté ces workflows ; labels de runners, tar et Bun compile doivent
  être confirmés en exécution réelle.
- La compilation Windows x64 a été testée localement ; Linux/macOS/ARM64 ne l’ont pas été localement.
- Le téléchargement npm dépend de l’accès aux archives et au fichier de checksums publiés sur GitHub Pages.
- La release GitHub et npm restent deux publications séparées ; le workflow ne publie pas npm.

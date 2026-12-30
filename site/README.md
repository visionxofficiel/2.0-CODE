# Site public 2.0 CODE

Site statique sans framework, sans CDN ni dépendance externe, publié sous GitHub Pages à l’adresse
`https://visionxofficiel.github.io/2.0-CODE/`. Toutes les URL d’assets sont relatives pour fonctionner
sous ce préfixe ; seule `404.html` utilise des chemins absolus `/2.0-CODE/...` car GitHub Pages la sert
à des URL profondes arbitraires.

## Pages et structure

- `index.html` : présentation du produit, fonctionnalités, installation, aperçu des téléchargements,
  catalogue des fournisseurs (`data/providers.json`), modèles gratuits, CyberNeurova, sécurité.
- `downloads.html` : page de téléchargement officielle. Elle lit `downloads/manifest.json` et affiche
  soit les archives réellement publiées avec leur SHA-256 et `SHA256SUMS.txt`, soit un état
  « Release en préparation », soit une erreur avec bouton « Réessayer ».
- `docs.html` : documentation publique (démarrage, installation, configuration et fournisseurs, CLI,
  TUI, permissions, personnalisation, dépannage).
- `404.html` : page d’erreur (non indexée).
- `assets/app.js` : langue FR/EN (`data-en`, `data-en-*`, `[data-set-lang]`), thème clair/sombre mémorisé,
  onglets, copie, terminal animé, explorateur de fournisseurs et rendu des téléchargements.
- `assets/style.css` : thème sombre/clair, responsive, styles impression et `prefers-reduced-motion`.
- `downloads/manifest.json` : manifeste committé à l’état `preparing` (aucune archive).
- `downloads/.gitignore` : ignore les archives et `SHA256SUMS.txt` générés ; seuls `.gitignore` et
  `manifest.json` sont versionnés.
- `scripts/prepare-downloads.mjs` : prépare `downloads/` avant déploiement.
- `scripts/test-prepare-downloads.mjs` : tests hors réseau du pipeline de téléchargement.
- `scripts/build-providers.mjs` : régénère `data/providers.json` depuis les sources du dépôt.
- `scripts/smoke-site.mjs` : contrôles statiques du site et de la cohérence des téléchargements.

## Prévisualiser

Depuis la racine du dépôt :

```powershell
python -m http.server 8000 --directory site
```

Puis ouvrir `http://127.0.0.1:8000/`. Le catalogue fournisseurs et le manifeste des téléchargements
sont chargés par `fetch` : l’ouverture directe via `file://` peut les bloquer. Pour tester le préfixe
GitHub Pages localement, servir `site/` sous `/2.0-CODE/` ou utiliser un petit serveur de prévisualisation.

## Téléchargements : principe

Aucun bouton de téléchargement pointe vers GitHub. Les archives natives sont construites par
`.github/workflows/release.yml`, publiées dans une GitHub Release avec `SHA256SUMS.txt`, puis le
workflow Pages les collecte via l’API GitHub, revérifie chaque SHA-256, copie les archives dans
`site/downloads/`, écrit `downloads/SHA256SUMS.txt` normalisé et `downloads/manifest.json`, puis déploie
le tout avec le site. GitHub reste l’hébergement du code source et des releases brutes, mais le visiteur
télécharge toujours depuis `https://visionxofficiel.github.io/2.0-CODE/downloads...`.

Le manifeste contient `schemaVersion: 1`, `status` (`preparing` ou `available`), `version`, `tag`,
`checksums`, `totalSize`, `generatedAt`, `releasePublishedAt` et `files[]` avec
`{ name, platform, os, arch, format, size, sha256, url: "downloads/<name>" }`.

En l’absence de release publiée, `prepare-downloads.mjs` écrit un manifeste `preparing` (avec `reason`)
et sort en code 0 ; avec `--require-assets`, l’absence d’assets est bloquante. Une release sans
`SHA256SUMS.txt`, avec une archive absente du fichier d’empreintes ou avec un SHA-256 invalide fait
échouer la publication. Les archives ne sont jamais committées.

## Commandes utiles

```powershell
# Régénérer le catalogue fournisseurs après modification des presets ou du snapshot
node site/scripts/build-providers.mjs

# Tester le pipeline de téléchargement (hors réseau)
node site/scripts/test-prepare-downloads.mjs

# Préparer les téléchargements depuis la dernière release publiée (ou un dossier local)
node site/scripts/prepare-downloads.mjs
node site/scripts/prepare-downloads.mjs --tag v0.1.2 --require-assets
node site/scripts/prepare-downloads.mjs --from-dir release-assets

# Vérifier le site
node --check site/assets/app.js
node site/scripts/smoke-site.mjs
```

Variables reconnues par `prepare-downloads.mjs` : `GITHUB_TOKEN` (ou `GH_TOKEN`) pour l’API GitHub,
`GITHUB_REPOSITORY` (défaut `visionxofficiel/2.0-CODE`) et `RELEASE_TAG` (équivalent de `--tag`).

## Déploiement

`.github/workflows/pages.yml` s’exécute sur `push` vers `main` (chemins `site/**` et le workflow),
sur `release: published`, ou manuellement (`workflow_dispatch`, entrée `tag` optionnelle). Le job :

1. exécute `test-prepare-downloads.mjs`, `build-providers.mjs`, puis `prepare-downloads.mjs` (avec le
   tag éventuel et le jeton GitHub) et `smoke-site.mjs` ;
2. copie `site/` dans `_site/` sans `scripts/` ni `README.md` ;
3. publie `_site/` comme artefact GitHub Pages, puis déploie.

Le workflow `release.yml` déclenche ensuite `pages.yml` avec le tag publié (`actions: write`).
`ci.yml` exécute aussi les tests du pipeline et le smoke test sur chaque push/PR.

## Prérequis de publication

Le site ne doit pas annoncer une release, une archive ou un paquet npm qui n’existe pas. L’état
`preparing` est l’état normal tant qu’aucune release GitHub n’est publiée. Les archives natives ne sont
pas signées par un certificat de signature de code : l’intégrité repose sur les SHA-256 publiés et sur
le téléchargement depuis ce site. Le paquet npm `2.0-code` (dossier `npm/2.0-code`) n’est pas publié
et son `postinstall` utilisera `https://visionxofficiel.github.io/2.0-CODE/downloads` (ou
`TWOCODE_DOWNLOAD_BASE_URL`) une fois publié. Aucun script d’analytics ni CDN externe n’est utilisé.

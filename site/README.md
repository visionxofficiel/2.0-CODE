# Site public 2.0 CODE

Site statique sans framework ni dépendance externe. Les URL d’assets sont relatives pour fonctionner
sous GitHub Pages à `/2.0-CODE/`.

## Prévisualiser

Depuis la racine du dépôt :

```powershell
python -m http.server 8000 --directory site
```

Puis ouvrir `http://127.0.0.1:8000/`. Le catalogue des fournisseurs est chargé depuis
`data/providers.json` ; l’ouverture directe via `file://` peut bloquer `fetch`.

## Régénérer le catalogue fournisseurs

Après une modification des presets ou du snapshot catalogue :

```powershell
node site/scripts/build-providers.mjs
```

Le fichier compact `data/providers.json` contient identifiant, nom, niveau de support, URL de docs et
métadonnées de provenance. Il ne duplique pas le snapshot de 3,7 Mo.

## Vérifications

- `index.html`, `docs.html`, `404.html` : pages sans dépendance de build.
- `assets/app.js` : contrôles accessibles de langue/thème, onglets, copie, animation et recherche.
- `robots.txt`, `sitemap.xml`, `assets/favicon.svg`, `assets/og.png`.
- Vérifier les chemins relatifs et les liens après tout changement de structure.

## Déployer

Utiliser GitHub Pages avec la racine `site/` (workflow GitHub Actions). Les pages ne doivent pas être
publiées avant que les liens Releases/npm et le statut des intégrations correspondent aux versions
réellement disponibles. Aucun script d’analytics ou CDN externe n’est requis.

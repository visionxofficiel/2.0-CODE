# 2code (npm)

Paquet npm `2.0-code` de distribution de **2.0-CODE**. npm exige les noms de paquets en minuscules.
Sur `npm install -g 2.0-code`, le script postinstall
télécharge l’archive native correspondant à Windows/Linux/macOS et x64/arm64 depuis la GitHub Release
de la même version, puis vérifie `SHA256SUMS.txt` avant extraction. Bun n’est pas requis sur la machine
utilisatrice.

La publication npm doit suivre la création de la GitHub Release correspondante. Tant que le paquet
n’est pas publié, son installation publique n’est pas disponible. Les sources et l’état de validation
sont dans le dépôt [2.0 CODE](https://github.com/visionxofficiel/2.0-CODE).

```sh
npm install -g 2.0-code
2.0-code doctor
```

Les binaires natifs restent soumis aux limites propres à chaque fournisseur de modèles. L’installateur
ne transmet aucune clé API à npm ou à GitHub.

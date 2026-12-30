# 2code (npm)

Paquet npm `2.0-code` de distribution de **2.0-CODE**. npm exige les noms de paquets en minuscules.
Sur `npm install -g 2.0-code`, le script postinstall télécharge l’archive native correspondant à
Windows/Linux/macOS et x64/arm64 depuis le site officiel
(`https://visionxofficiel.github.io/2.0-CODE/downloads`), puis vérifie `SHA256SUMS.txt` avant
extraction. Aucune redirection automatique n’est faite vers GitHub pour le téléchargement. Bun n’est
pas requis sur la machine utilisatrice.

L’URL de base peut être remplacée pour un miroir ou un test via la variable
`TWOCODE_DOWNLOAD_BASE_URL` (par exemple `https://visionxofficiel.github.io/2.0-CODE/downloads`).
Les fichiers attendus sont `SHA256SUMS.txt` et `2.0-code-v<version>-<plateforme>-<architecture>.tar.gz`
à la racine de cette URL.

La publication npm doit suivre la publication de la release correspondante et de ses archives sur le
site officiel. Tant que le paquet n’est pas publié, son installation publique n’est pas disponible ;
la page [Téléchargements](https://visionxofficiel.github.io/2.0-CODE/downloads.html) indique l’état
réel des archives. Les sources et l’état de validation sont dans le dépôt
[2.0 CODE](https://github.com/visionxofficiel/2.0-CODE).

```sh
npm install -g 2.0-code
2.0-code doctor
```

Les binaires natifs restent soumis aux limites propres à chaque fournisseur de modèles. L’installateur
ne transmet aucune clé API à npm, au site officiel ou à GitHub.

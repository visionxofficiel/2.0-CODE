# Sécurité — 2.0 CODE

2.0 CODE est un agent de programmation autonome : il lit et modifie des fichiers, exécute des commandes
et communique avec les fournisseurs de modèles que **vous** configurez. Votre machine, vos clés et vos
sessions doivent rester sous votre contrôle.

## Signaler une vulnérabilité

Merci de **ne pas ouvrir d’issue publique** pour une faille de sécurité.

1. Utilisez les **GitHub Security Advisories** privées du dépôt :
   <https://github.com/visionxofficiel/2.0-CODE/security/advisories/new>
2. Décrivez le problème, la version concernée, les étapes de reproduction et l’impact estimé.
3. N’incluez **jamais** de clé API, de jeton OAuth, de code d’autorisation, d’URL OAuth complète, de
   contenu de `.env` ni de données personnelles réelles. Masquez ou révoquez tout secret exposé.

Les rapports sont traités de manière confidentielle. Un correctif est préparé avant toute divulgation
publique ; les crédits sont ajoutés si le rapporteur le souhaite.

## Versions prises en charge

Seules la dernière version publiée (GitHub Releases / npm) et la branche `main` reçoivent des
correctifs de sécurité. Les versions préliminaires `0.x` peuvent évoluer rapidement.

## Périmètre et modèle de confiance

Sont considérés comme relevant de la sécurité du projet :

- exécution de code ou d’outils hors des permissions demandées par l’utilisateur ;
- fuite de secrets locaux (clés API, jetons OAuth, fichiers `.env`, identifiants) dans les logs, les
  messages, la TUI, les exports ou les publications ;
- contournement du mode « Lecture seule », des confirmations de permission ou des limites de chemin ;
- injection de commandes par du contenu non fiable (sortie d’outil, page web, contenu de dépôt) ;
- vulnérabilités dans le serveur HTTP local embarqué ou le stockage SQLite ;
- chaîne de distribution : binaire, paquet npm, mise à jour, vérification SHA-256.

Ne relèvent pas du projet : les failles ou politiques des fournisseurs tiers (OpenAI, Google, Groq,
CyberNeurova, etc.), les risques liés à l’installation d’un modèle local, ou l’exécution volontaire de
commandes destructrices confirmées par l’utilisateur.

## Principes de sécurité appliqués

- **BYOK / BYOA** : aucune clé n’est fournie par 2.0 CODE et aucun serveur central n’est obligatoire.
  Les identifiants restent sur la machine, dans `~/.2code` (ou `%USERPROFILE%\.2code`).
- **Pas de télémétrie intégrée, pas de publicité.** La seule requête réseau automatique est la
  vérification de mise à jour auprès de GitHub Releases ; elle peut être désactivée avec
  `TWOCODE_DISABLE_UPDATE_CHECK=1`.
- **Permissions explicites** : par défaut, les actions mutatives (écriture, édition, shell) demandent
  votre accord. Le mode « Lecture seule » n’autorise que les outils de consultation.
- **Secrets masqués** : les clés saisies dans la TUI sont masquées et ne sont jamais réaffichées ; les
  erreurs ne doivent pas contenir de secret.
- **OAuth** : les flux officiels uniquement. Le parcours ChatGPT SIWC est expérimental et soumis à
  l’éligibilité du compte ; aucun flux OAuth n’est simulé. « Se connecter avec CyberNeurova » fournit
  uniquement une identité (OAuth PKCE) et ne donne pas accès aux modèles : une clé API ou harness reste
  nécessaire pour les appels.
- **Appels directs** : le serveur local écoute sur `127.0.0.1` ; n’exposez pas `2code serve` sur un
  réseau public sans mot de passe et sans pare-feu adapté.
- **Mises à jour vérifiées** : les artefacts sont publiés avec `SHA256SUMS.txt` ; vérifiez la somme de
  contrôle avant d’exécuter un binaire téléchargé manuellement.

## Recommandations aux utilisateurs

- Utilisez une clé API dédiée par outil, avec des limites de dépense, et révoquez-la si elle fuit.
- Ne commitez jamais `.env`, `~/.2code/credentials.json`, `chatgpt-accounts.json`,
  `chatgpt-registration.json`, les fichiers `*-oauth.json` ni les bases de sessions.
- Vérifiez le diff avant de pousser du code généré et gardez les confirmations de permission activées
  sur les dépôts sensibles.
- Gardez 2.0 CODE et vos dépendances à jour.

## Divulgation responsable

Nous suivons un principe de divulgation coordonnée : merci de laisser un délai raisonnable pour la
publication d’un correctif avant toute divulgation publique. Ce document ne crée pas d’engagement
juridique au-delà de ce que permet la licence MIT du projet.

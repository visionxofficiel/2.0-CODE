# Modèles gratuits et locaux — état des recherches

_Dernière révision des sources notée dans le snapshot : 28 décembre 2026._ Cette page distingue une
offre annoncée par un fournisseur d’un accès garanti depuis 2.0 CODE. Aucun modèle hébergé n’est
gratuit, illimité et disponible en permanence ; quotas, modèles et règles de données peuvent changer.

## À savoir avant d’envoyer du code

- Une clé API gratuite reste un identifiant personnel : gardez-la locale et surveillez les quotas.
- **Gemini Free Tier** peut refuser une requête par HTTP 429. Le message observé par l’utilisateur
  indiquait `generate_content_free_tier_input_token_count` avec une limite de 250 000 tokens d’entrée.
  Il faut attendre la remise à zéro ou choisir une offre/fournisseur autorisé, pas contourner la limite.
- Les plans gratuits de certains fournisseurs peuvent autoriser l’utilisation des prompts pour
  améliorer leurs produits. Ne transmettez pas de secrets, données personnelles ou code confidentiel
  sans vérifier les conditions contractuelles en vigueur.
- Les modèles `:free` d’un routeur peuvent changer, être surchargés, ou avoir des plafonds journaliers.
- « Catalogue » ou « modèle découvert » ne signifie pas que l’authentification, le quota et les appels
  d’outils ont été testés en production par 2.0 CODE.

## Choix pratiques à considérer

| Besoin | Option | Accès et limites | Statut dans 2.0 CODE |
| --- | --- | --- | --- |
| Modèle local sans clé | Ollama, modèle local compatible | Gratuit à l’usage côté API ; nécessite téléchargement, mémoire/VRAM et puissance locales. | Preset local si le service est installé ; vérifier le modèle dans Ollama. |
| API avec modèles gratuits et plusieurs options | OpenRouter, modèles dont l’ID finit par `:free` | Compte/clé, limites fournisseur et disponibilité changeantes ; lire les conditions de routage et de confidentialité. | Ne pas assimiler le snapshot de recherche à une intégration active ; vérifier `2.0-code auth status` et la version utilisée. |
| API Google | Gemini API Free Tier | Clé AI Studio, quotas variables ; 429 possible ; la grille tarifaire Free Tier indique des règles d’utilisation des données distinctes de Paid Tier. | Preset Gemini existant ; disponibilité de chaque ID peut varier. |
| API Groq | Free Plan | Clé, quotas par modèle/organisation ; certains modèles marqués Enterprise ne sont pas dans le quota gratuit. | Preset Groq existant ; vérifier le modèle sélectionné et les limites à jour. |
| API avec essais gratuits | Cohere, SambaNova et autres fournisseurs | Offre, restrictions et limites propres au compte et susceptibles d’évoluer ; pas nécessairement gratuit à long terme. | Références à vérifier dans la version distribuée ; aucune clé publique fournie. |

Cette liste est indicative, non exhaustive et n’est pas un classement de qualité. La publication d’un
identifiant dans `packages/core/src/free-providers.data.json` ne l’intègre pas automatiquement au
sélecteur ou au transport : les presets câblés restent la référence pour le support opérationnel.

## Distinguer les types d’accès

- **Free tier / quota gratuit** : usage gratuit sous des limites de débit, tokens, projets ou modèle ;
  le quota peut être épuisé même si l’interface de connexion fonctionne.
- **Crédit d’essai** : solde promotionnel souvent limité dans le temps ; ce n’est pas une offre gratuite
  permanente.
- **Modèle `:free`** : route fournisseur gratuite sous conditions propres au routeur ; ne supposez pas
  un nombre stable de requêtes ni une latence garantie.
- **Local** : pas de clé ou facture API requise pour l’inférence locale, mais matériel, électricité,
  téléchargement et stockage sont à votre charge.
- **Abonnement/harness** : utilisation liée à un forfait (par exemple la clé harness CyberNeurova
  documentée pour certains plans) ; ce n’est pas la même chose qu’une API gratuite sans limite.

## CyberNeurova

Trois mécanismes doivent rester distincts :

1. **OpenRoute API** : clé API personnelle et crédit pay-as-you-go, `OPENROUTE_API_KEY`.
2. **Harness key** : clé personnelle de certains plans Pro/Pro Max ; la documentation annonce un
   décompte à 1,5×. Cela n’est pas une clé gratuite universelle.
3. **OAuth “Sign in with CyberNeurova”** : identité seulement (`sub`, profil/email selon scopes), sans
   accès aux modèles, discussions, plan ou facturation. Pour appeler des modèles, une clé reste
   nécessaire.

Sources officielles : [Authentification](https://cyberneurova.com/docs/oauth), [Sign in](https://cyberneurova.com/docs/sign-in), [OpenRoute](https://openroute.cyberneurova.com/docs).

## Sources de recherche

Le snapshot de recherche versionné est `packages/core/src/free-providers.data.json` ; sa confiance varie
par fournisseur (`verified` ou `partial`). Les URLs enregistrées dans chaque entrée sont les sources
à recontrôler avant d’activer un preset. Parmi elles :

- [Google Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) et [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Groq models](https://console.groq.com/docs/models), [rate limits](https://console.groq.com/docs/rate-limits), [your data](https://console.groq.com/docs/your-data)
- [OpenRouter models API](https://openrouter.ai/api/v1/models), [limits](https://openrouter.ai/docs/api-reference/limits), [free variants](https://openrouter.ai/docs/guides/routing/model-variants/free)
- [Cohere models](https://docs.cohere.com/docs/models), [rate limits](https://docs.cohere.com/docs/rate-limits)
- [SambaNova models and limits](https://docs.sambanova.ai/docs/en/models/rate-limits)
- [Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)

Les quotas exacts, politiques de conservation, régions et modèles disponibles doivent être lus à la
source au moment de l’utilisation. Consultez aussi [`free-models-sources.md`](free-models-sources.md)
pour l’inventaire des contrôles et des incertitudes.

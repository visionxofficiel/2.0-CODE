# Sources — options de modèles gratuits

Sources et métadonnées de recherche recopiées dans `packages/core/src/free-providers.data.json`.
État de référence déclaré dans le fichier : **28/12/2026**. Une source officielle peut évoluer après
cette date ; ce document ne remplace pas une vérification au moment de l’appel.

| Fournisseur | Documentation officielle enregistrée | Confiance du snapshot | Note |
| --- | --- | --- | --- |
| Gemini | [Pricing](https://ai.google.dev/gemini-api/docs/pricing), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) | Partielle | L’utilisateur a rencontré une erreur 429 de quota input ; ne pas confondre clé reconnue et quota disponible. |
| Groq | [Rate limits](https://console.groq.com/docs/rate-limits), [models](https://console.groq.com/docs/models), [your data](https://console.groq.com/docs/your-data) | Élevée selon snapshot | Les modèles et les seuils gratuits varient ; relire console/doc avant choix de défaut. |
| OpenRouter | [Models API](https://openrouter.ai/api/v1/models), [limits](https://openrouter.ai/docs/api-reference/limits), [free variants](https://openrouter.ai/docs/guides/routing/model-variants/free), [privacy](https://openrouter.ai/docs/guides/privacy/data-collection) | Élevée selon snapshot | Modèles et disponibilité routée variables ; aucune garantie de stabilité. |
| Cloudflare Workers AI | [Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [limits](https://developers.cloudflare.com/workers-ai/platform/limits/), [compatibility](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/) | Partielle | Offre liée au compte/Workers AI ; contrôler le point d’accès et la compatibilité outil. |
| Z.ai | [Pricing](https://docs.z.ai/guides/overview/pricing), [chat completions](https://docs.z.ai/api-reference/llm/chat-completion), [FAQ](https://docs.z.ai/help/faq) | Partielle | Vérifier la région, le quota du compte et l’accès au modèle. |
| NVIDIA NIM | [FAQ](https://build.nvidia.com/api/runtime/content/help-center-faq.yaml), [quickstart](https://docs.api.nvidia.com/nim/docs/api-quickstart) | Partielle | Quota/crédits et conditions de compte peuvent être modifiés. |
| Cohere | [Rate limits](https://docs.cohere.com/docs/rate-limits), [models](https://docs.cohere.com/docs/models), [compatibility](https://docs.cohere.com/docs/compatibility-api) | Élevée selon snapshot | Distinguer accès d’essai, plans et API compatible. |
| SambaNova | [Rate limits](https://docs.sambanova.ai/docs/en/models/rate-limits), [API keys / URLs](https://docs.sambanova.ai/docs/en/get-started/api-keys-urls.md), [models](https://docs.sambanova.ai/docs/en/models/sambacloud-models.md) | Élevée selon snapshot | Les plafonds exacts dépendent du plan/compte et peuvent changer. |
| Together | [Serverless models](https://docs.together.ai/docs/serverless-models), [rate limits](https://docs.together.ai/docs/serverless/rate-limits) | Partielle | Ne pas assimiler crédits d’essai à une API gratuite permanente. |
| Alibaba Model Studio | [New free quota](https://www.alibabacloud.com/help/en/model-studio/new-free-quota), [OpenAI compatibility](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope) | Partielle | Région/compte et quotas à confirmer pour chaque modèle. |
| Ollama | [OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility) | Élevée selon snapshot | Inférence locale ; coûts matériels et disponibilité dépendent de la machine. |
| LM Studio | [OpenAI compatible API](https://lmstudio.ai/docs/developer/openai-compat), [endpoints](https://lmstudio.ai/docs/app/api/endpoints/openai) | Partielle | Runtime local et modèle choisi par l’utilisateur. |

## Méthode et limites

- Le snapshot a été créé pour séparer annuaire de recherche et fournisseurs déjà implémentés dans
  `config.ts` ; il ne rend aucun transport fonctionnel à lui seul.
- Les identifiants listés dans un snapshot doivent être confirmés dans l’API `/models` du compte ou la
  documentation officielle avant de les sélectionner par défaut.
- Une réponse HTTP 200 à une liste de modèles ne prouve pas le droit de génération, le quota gratuit,
  les appels d’outils, la vision ou la qualité de confidentialité.
- Aucun prompt de test ni vraie clé utilisateur n’a été utilisé dans l’audit documentaire.
- Les limites gratuites sont parfois affichées uniquement dans une console authentifiée ; lorsqu’elles
  ne sont pas publiques/stables, elles ne sont pas présentées comme garanties ici.

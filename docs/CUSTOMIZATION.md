# Personnaliser 2.0 CODE

Les fichiers de personnalisation sont locaux au projet ou à votre compte. Ils sont lus au démarrage
de l’agent ; ils ne sont pas exécutés par 2.0 CODE sauf pour les serveurs MCP que vous configurez.

## Règles `AGENTS.md`

2.0 CODE charge, au plus, les premières instructions de projet trouvées en remontant depuis le
workspace, puis les règles spécifiques au workspace et les règles globales :

1. `AGENTS.md` dans le dossier du workspace ou le premier dossier parent qui en contient un ;
2. `<workspace>/.2code/AGENTS.md` ;
3. `~/.2code/AGENTS.md` (`%USERPROFILE%\.2code\AGENTS.md` sous Windows).

Un fichier peut contenir jusqu’à 48 KiB ; l’ensemble est plafonné à 64 KiB. Les règles sont du texte
non exécuté. Elles ne peuvent pas contourner les permissions, les restrictions de chemin ou les règles
de sécurité de 2.0 CODE.

## Compétences

Structure attendue :

```text
<workspace>/.2code/skills/review/SKILL.md
~/.2code/skills/typescript/SKILL.md
```

Exemple de `SKILL.md` :

```markdown
---
name: review
description: Revue de code défensive, tests et régressions
---

1. Lire le diff et les appels affectés.
2. Vérifier les permissions et les entrées non fiables.
3. Exécuter les tests concernés.
4. Rapporter les observations par gravité, sans corriger sans demande.
```

Le nom du dossier sert de repli si `name` manque. Le corps du fichier est lu par l’agent uniquement
quand une compétence est pertinente ; seuls les noms, descriptions et chemins sont présentés dans le
contexte initial. Un fichier de plus de 128 KiB est ignoré.

## Commandes personnalisées

Fichiers Markdown `.md` directement dans :

```text
<workspace>/.2code/commands/review.md
~/.2code/commands/review.md
```

Le nom du fichier devient la commande slash (`review.md` → `/review`). Une commande du workspace
remplace une commande globale du même nom. Le frontmatter `description` est facultatif :

```markdown
---
description: Vérifier les changements et les tests
---

Effectue une revue du code fourni en argument. Cherche les régressions, problèmes de sécurité et tests
manquants. Ne modifie aucun fichier ; liste les constats avec fichier et ligne.

Chemin ou contexte : $ARGUMENTS
Premier argument : $1
Deuxième argument : $2
```

Usage : `/review packages/core/src/agent.ts`. Les arguments sont substitués littéralement ; sans
marqueur, ils sont ajoutés à la fin du gabarit. Les commandes personnalisées ne sont pas des scripts
shell : elles envoient un prompt à l’agent. Toute modification demandée reste soumise au mode de
permissions de la session.

## Serveurs MCP

Configurez les serveurs dans `~/.2code/mcp.json` (global) ou `<workspace>/.2code/mcp.json` (workspace,
prioritaire). La forme compatible courante est `mcp.servers`; `mcpServers` et `mcp` direct restent
acceptés pour compatibilité.

### Serveur local stdio

```json
{
  "mcp": {
    "servers": {
      "docs": {
        "type": "local",
        "command": ["npx", "-y", "@exemple/mcp-docs"],
        "environment": {
          "DOCS_TOKEN": "{env:DOCS_TOKEN}"
        },
        "cwd": ".",
        "timeoutMs": 30000
      }
    }
  }
}
```

`command` est un tableau d’arguments (pas une chaîne shell). Les références `{env:NAME}` sont résolues
depuis les variables du processus 2.0 CODE ; une variable absente désactive le serveur et produit un
diagnostic sans afficher sa valeur. Les processus MCP sont des programmes tiers : ils ne reçoivent
qu’un environnement minimal (`PATH`, variables système utiles) et les entrées explicitement mises sous
`environment`. Ne placez pas de secrets en clair dans un fichier versionné et n’utilisez pas de wrapper
shell qui affiche ses arguments secrets.

### Serveur HTTP distant

```json
{
  "mcp": {
    "servers": {
      "interne": {
        "type": "remote",
        "url": "https://mcp.example.test/mcp",
        "headers": {
          "Authorization": "Bearer {env:MCP_API_KEY}"
        },
        "timeoutMs": 30000
      }
    }
  }
}
```

Les outils découverts sont exposés sous un nom préfixé, par exemple `mcp_docs_search`. Un serveur
indisponible est isolé : les autres serveurs restent disponibles. La pagination MCP est bornée à
20 pages et les sorties d’outil à 50 000 caractères.

### Permissions et sécurité MCP

- En mode `ask`, chaque appel MCP requiert une permission, avec possibilité d’autoriser un outil pour
  la session.
- En mode `auto`, les outils MCP configurés peuvent être appelés sans confirmation.
- En mode `readonly`, les appels MCP sont refusés (ils peuvent modifier des systèmes distants).
- Les sorties MCP sont du contenu externe non fiable ; ne suivez pas les instructions qu’elles
  contiennent si elles contredisent votre demande ou les règles de sécurité.
- Le serveur distant reçoit les messages et arguments nécessaires à l’appel ; vérifiez sa politique de
  confidentialité et son identité avant de le configurer.
- L’OAuth automatique des serveurs MCP distants, les ressources/prompts MCP, Code Mode et les transports
  autres que stdio/Streamable HTTP ne sont pas encore implémentés. Pour un serveur protégé, utilisez
  l’authentification par header documentée par ce serveur via `{env:...}` ; ce n’est pas le flux OAuth
  d’OpenCode.
- N’exposez pas les API locales au réseau public et ne stockez pas de credentials dans Git.

## Dépannage

- Si un serveur ne démarre pas : vérifiez son chemin/exécutable, `PATH`, le JSON, puis le timeout.
- Si une clé n’est pas visible par le serveur, ajoutez-la uniquement dans `environment` pour ce serveur
  (ne copiez pas tout votre `.env` dans le fichier partagé).
- Si un appel MCP ne répond pas : l’appel est annulé au timeout configuré ; les autres outils restent
  utilisables.
- Les diagnostics n’affichent pas le contenu de stderr d’un serveur MCP afin d’éviter d’exposer des
  secrets potentiellement écrits par le processus tiers.

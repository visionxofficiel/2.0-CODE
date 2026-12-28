import type { ModelRoute, RoutingConfig, TaskDomain } from "./config"

const RULES: Array<{ domain: TaskDomain; pattern: RegExp }> = [
  { domain: "security", pattern: /\b(securit|cyber|vulnerabilit|owasp|cve|audit|auth|permission|menace)\b/ },
  { domain: "math", pattern: /\b(math|equation|theorem|theoreme|proof|calcul|statist|probabilit|optimisation|optimization)\b/ },
  { domain: "data", pattern: /\b(data|dataset|csv|sql|analytics|analyse de donn|visualisation|machine learning|\bml\b)/ },
  { domain: "research", pattern: /\b(recherche|research|sources|etude|etudier|compar|documentation|etat de l'art)\b/ },
  { domain: "writing", pattern: /\b(redig|ecrire|article|rapport|resume|reformul|traduction|copywriting|contenu)\b/ },
  { domain: "system", pattern: /\b(serveur|linux|windows|administration|processus|reseau|docker|deploiement|infrastructure)\b/ },
  { domain: "automation", pattern: /\b(automatis|workflow|script|pipeline|cron|tache repetitive)\b/ },
  { domain: "planning", pattern: /\b(planifier|planning|roadmap|strategie|organiser|jalons|priorit)\b/ },
  { domain: "development", pattern: /\b(code|program|fonction|bug|refactor|test|typescript|python|application|api|logiciel|compiler)\b/ },
]

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
}

export const TASK_SPECIALISTS: Record<TaskDomain, { label: string; instruction: string }> = {
  general: {
    label: "Orchestrateur",
    instruction: "Choisis une méthode adaptée au domaine, vérifie les faits et explicite les limites importantes.",
  },
  development: {
    label: "Développeur",
    instruction: "Privilégie des changements minimaux, vérifiables et cohérents avec l'architecture existante.",
  },
  research: {
    label: "Chercheur",
    instruction: "Sépare les faits vérifiés des hypothèses, cite les sources consultées et signale les informations manquantes.",
  },
  math: {
    label: "Mathématicien",
    instruction: "Vérifie les hypothèses, les unités et les étapes de calcul ; indique les approximations éventuelles.",
  },
  security: {
    label: "Sécurité défensive",
    instruction: "Reste dans un cadre défensif autorisé ; priorise l'impact, la preuve reproductible et les mesures correctives.",
  },
  system: {
    label: "Systèmes",
    instruction: "Évalue les effets de bord, la réversibilité et les dépendances avant toute opération système.",
  },
  data: {
    label: "Analyse de données",
    instruction: "Vérifie la qualité, la provenance et les limites des données avant d'interpréter les résultats.",
  },
  automation: {
    label: "Automatisation",
    instruction: "Conçois des étapes idempotentes, observables et sûres à relancer ; demande confirmation pour les effets sensibles.",
  },
  writing: {
    label: "Rédaction",
    instruction: "Respecte le public, le ton et les contraintes demandés ; n'invente pas de faits ou de citations.",
  },
  planning: {
    label: "Planification",
    instruction: "Découpe l'objectif en livrables mesurables, dépendances, risques et critères de fin.",
  },
}

export function classifyTask(text: string): TaskDomain {
  const normalized = normalize(text)
  for (const rule of RULES) if (rule.pattern.test(normalized)) return rule.domain
  return "general"
}

export function routeTask(text: string, routing: RoutingConfig | undefined): {
  domain: TaskDomain
  route?: ModelRoute
  specialist: (typeof TASK_SPECIALISTS)[TaskDomain]
} {
  const domain = classifyTask(text)
  return {
    domain,
    route: routing?.enabled ? routing.domains?.[domain] ?? routing.default : undefined,
    specialist: TASK_SPECIALISTS[domain],
  }
}

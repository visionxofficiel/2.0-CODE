#!/usr/bin/env node
// Régénère site/data/providers.json à partir du code du dépôt (aucune dépendance).
// Usage : node site/scripts/build-providers.mjs   (ou bun site/scripts/build-providers.mjs)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(here, "..");
const repoDir = path.resolve(siteDir, "..");
const coreSrc = path.join(repoDir, "packages", "core", "src");

const catalog = JSON.parse(fs.readFileSync(path.join(coreSrc, "providers.catalog.json"), "utf8"));
const meta = JSON.parse(fs.readFileSync(path.join(coreSrc, "providers.catalog.meta.json"), "utf8"));
const configSource = fs.readFileSync(path.join(coreSrc, "config.ts"), "utf8");

// Constantes de type `export const CYBERNEUROVA_PROVIDER_API = "cyberneurova"` (config.ts + modules voisins).
const constants = new Map();
for (const file of fs.readdirSync(coreSrc)) {
  if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
  const source = fs.readFileSync(path.join(coreSrc, file), "utf8");
  for (const match of source.matchAll(/export const ([A-Z][A-Z0-9_]+)\s*=\s*"([^"]+)"/g)) {
    constants.set(match[1], match[2]);
  }
}

// Bloc `export const PROVIDERS: Record<string, ProviderPreset> = { ... }`.
const start = configSource.indexOf("export const PROVIDERS");
const end = configSource.indexOf("export interface ProviderOverride");
if (start === -1 || end === -1) throw new Error("Bloc PROVIDERS introuvable dans config.ts");
const block = configSource.slice(start, end);

const presetHeaders = [...block.matchAll(/^  (?:\[([A-Z][A-Z0-9_]+)\]|"([^"]+)"|([a-z0-9-]+)): \{\s*$/gm)];
const presets = new Map();
presetHeaders.forEach((match, index) => {
  const rawId = match[1] ? constants.get(match[1]) : match[2] || match[3];
  if (!rawId) return;
  const from = match.index;
  const to = index + 1 < presetHeaders.length ? presetHeaders[index + 1].index : block.length;
  const chunk = block.slice(from, to);
  const nameMatch = chunk.match(/^\s+name: ("(?:[^"\\]|\\.)*")/m);
  const envMatch = chunk.match(/^\s+env: \[([^\]]*)\]/m);
  const baseMatch = chunk.match(/^\s+baseURL: ("(?:[^"\\]|\\.)*")/m);
  let name = rawId;
  if (nameMatch) {
    try { name = JSON.parse(nameMatch[1]); } catch { /* nom brut */ }
  }
  const env = envMatch
    ? [...envMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
    : [];
  let baseURL = "";
  if (baseMatch) {
    try {
      const literal = JSON.parse(baseMatch[1]);
      // Les baseURL construites par constante (ex. `${CONST}/...`) ne sont pas littérales : on garde le littéral tel quel.
      baseURL = literal;
    } catch { /* ignoré */ }
  }
  presets.set(rawId, { id: rawId, name, env, baseURL });
});

// Documentations officielles pour les presets sans entrée de catalogue équivalente.
const extraDocs = {
  gemini: "https://ai.google.dev/gemini-api/docs/models",
  ollama: "https://ollama.com",
  cyberneurova: "https://cyberneurova.com/docs/oauth",
  "cyberneurova-plan": "https://cyberneurova.com/docs/oauth",
};

const catalogById = new Map(catalog.map((provider) => [provider.id, provider]));
const providerEntries = [];

for (const [id, preset] of presets) {
  const catalogEntry = catalogById.get(id);
  providerEntries.push({
    id,
    name: preset.name,
    support: "wired",
    docs: catalogEntry?.docs ?? extraDocs[id] ?? null,
  });
}
for (const provider of catalog) {
  if (presets.has(provider.id)) continue;
  providerEntries.push({
    id: provider.id,
    name: provider.name,
    support: "catalog",
    docs: provider.docs ?? null,
  });
}
providerEntries.sort((a, b) => {
  if (a.support !== b.support) return a.support === "wired" ? -1 : 1;
  return a.id.localeCompare(b.id, "en");
});

const wiredCount = providerEntries.filter((entry) => entry.support === "wired").length;
const catalogOnlyCount = catalog.filter((provider) => !presets.has(provider.id)).length;
const payload = {
  meta: {
    catalogCount: catalog.length,
    catalogModels: catalog.reduce((sum, provider) => sum + provider.models.length, 0),
    wiredCount,
    catalogOnlyCount,
    totalCount: providerEntries.length,
    catalogSource: meta.source,
    catalogSourceRepository: meta.sourceRepository,
    catalogSourceRevision: meta.sourceRevision,
    catalogGeneratedAt: meta.generatedAt,
    catalogLicense: meta.license,
    generatedBy: "site/scripts/build-providers.mjs",
  },
  providers: providerEntries,
};

const outDir = path.join(siteDir, "data");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "providers.json");
fs.writeFileSync(outFile, JSON.stringify(payload) + "\n", "utf8");
console.log(`providers.json écrit : ${providerEntries.length} entrées (${wiredCount} câblées, ${catalogOnlyCount} catalogue seul) — ${(fs.statSync(outFile).size / 1024).toFixed(1)} Kio`);

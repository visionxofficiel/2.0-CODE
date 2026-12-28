import fs from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const sourceUrl = "https://models.dev/api.json?type=all"
const sourceRevision = "df6a5cb22de182bb2b4d420d2088ff751c9da158"
const inputArg = process.argv.find((arg) => arg.startsWith("--input="))?.slice("--input=".length)
const inputPath = inputArg ? path.resolve(inputArg) : undefined
const response = inputPath
  ? await fs.readFile(inputPath, "utf8")
  : await fetch(sourceUrl, { signal: AbortSignal.timeout(120_000) }).then(async (result) => {
      if (!result.ok) throw new Error(`Models.dev a répondu HTTP ${result.status}`)
      return result.text()
    })
const input = JSON.parse(response) as Record<string, unknown>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

const providers = Object.entries(input).flatMap(([id, value]) => {
  const source = record(value)
  const rawModels = record(source.models)
  if (typeof source.name !== "string") return []
  const models = Object.entries(rawModels).flatMap(([modelId, value]) => {
    const model = record(value)
    if (typeof model.name !== "string") return []
    const limit = record(model.limit)
    const modalities = record(model.modalities)
    return [{
      id: modelId,
      name: model.name,
      ...(typeof limit.context === "number" ? { contextWindow: limit.context } : {}),
      ...(typeof limit.output === "number" ? { outputLimit: limit.output } : {}),
      ...(typeof model.tool_call === "boolean" ? { toolCall: model.tool_call } : {}),
      ...(typeof model.reasoning === "boolean" ? { reasoning: model.reasoning } : {}),
      ...(Array.isArray(modalities.input) ? { input: modalities.input.filter((item): item is string => typeof item === "string") } : {}),
      ...(Array.isArray(modalities.output) ? { output: modalities.output.filter((item): item is string => typeof item === "string") } : {}),
    }]
  })
  const env = Array.isArray(source.env) ? source.env.filter((item): item is string => typeof item === "string") : []
  return [{
    id,
    name: source.name,
    ...(typeof source.api === "string" ? { api: source.api } : {}),
    ...(typeof source.npm === "string" ? { runtime: source.npm } : {}),
    ...(typeof source.doc === "string" ? { docs: source.doc } : {}),
    ...(env.length ? { env } : {}),
    models,
  }]
}).sort((a, b) => a.id.localeCompare(b.id))

if (providers.length < 100) throw new Error(`Catalogue incomplet refusé (${providers.length} fournisseurs).`)
const out = path.join(root, "packages", "core", "src", "providers.catalog.json")
await fs.writeFile(out, `${JSON.stringify(providers, null, 2)}\n`, "utf8")
const metadata = {
  source: "Models.dev",
  sourceUrl,
  sourceRepository: "https://github.com/anomalyco/models.dev",
  sourceRevision,
  generatedAt: new Date().toISOString().slice(0, 10),
  providerCount: providers.length,
  license: "MIT",
  note: "Répertoire de métadonnées uniquement. La présence d'un provider/model ne valide ni l'authentification, ni l'accès, ni les tarifs, ni les capacités à l'exécution.",
}
await fs.writeFile(path.join(root, "packages", "core", "src", "providers.catalog.meta.json"), `${JSON.stringify(metadata, null, 2)}\n`, "utf8")
console.log(`Catalogue écrit: ${providers.length} fournisseurs (${out})`)

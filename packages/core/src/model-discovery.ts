import { createHash } from "node:crypto"
import type { ProviderModel } from "@twocode/schema"

export interface DiscoverProviderModelsOptions {
  baseURL: string
  apiKey: string
  provider?: string
  headers?: Record<string, string>
  fallbackModels?: ProviderModel[]
  fetchImpl?: typeof fetch
  timeoutMs?: number
  cacheTtlMs?: number
  now?: () => number
  bypassCache?: boolean
}

export interface ProviderModelsDiscoveryResult {
  models: ProviderModel[]
  source: "dynamic" | "fallback"
  cached: boolean
  fetchedAt: number
  error?: string
  message?: string
}

interface ProviderModelsCacheEntry {
  models: ProviderModel[]
  fetchedAt: number
  expiresAt: number
}

const DEFAULT_CACHE_TTL_MS = 10 * 60_000
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_MODELS = 2_000
const modelsCache = new Map<string, ProviderModelsCacheEntry>()

export function clearProviderModelsCache(): void {
  modelsCache.clear()
}

export function providerModelsCacheKey(baseURL: string, apiKey: string): string {
  // La clé n'est jamais stockée dans le cache : seul un condensé SHA-256 sert de discriminant.
  const digest = createHash("sha256").update(apiKey).digest("hex")
  return `${baseURL.replace(/\/+$/, "")}|${digest}`
}

export function getCachedProviderModels(baseURL: string, apiKey: string, now = Date.now()): ProviderModelsDiscoveryResult | undefined {
  if (!baseURL || !apiKey) return undefined
  const hit = modelsCache.get(providerModelsCacheKey(baseURL, apiKey))
  if (!hit || hit.expiresAt <= now) return undefined
  return {
    models: hit.models.map((model) => ({ ...model })),
    source: "dynamic",
    cached: true,
    fetchedAt: hit.fetchedAt,
  }
}

const NON_TEXT_MODEL_ID = /(?:^|[/_.-])(image|images|embedding|embeddings|embed|whisper|tts|speech|audio|video|rerank|moderation|dall-?e|imagen|sora|veo|transcribe|realtime)(?:$|[/_.-])/i
const NON_TEXT_TYPES = new Set([
  "embedding",
  "embeddings",
  "image",
  "images",
  "audio",
  "speech",
  "tts",
  "video",
  "rerank",
  "moderation",
  "transcription",
])
const TEXT_TYPES = new Set(["chat", "llm", "language", "text", "model", "completion", "chat.completion", "responses"])

function cleanModelText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
  if (!cleaned) return undefined
  return cleaned.slice(0, maxLength)
}

function normalizedContextWindow(item: Record<string, unknown>): number | undefined {
  const candidates: unknown[] = [
    item.context_window,
    item.context_length,
    item.contextWindow,
    item.max_context_length,
    item.max_context_tokens,
    (item.top_provider as Record<string, unknown> | undefined)?.context_length,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) return Math.round(candidate)
  }
  return undefined
}

function isTextModel(item: Record<string, unknown>, id: string): boolean {
  if (NON_TEXT_MODEL_ID.test(id)) return false
  const rawType = typeof item.type === "string" ? item.type.trim().toLowerCase() : undefined
  if (rawType && NON_TEXT_TYPES.has(rawType)) return false
  if (rawType && !TEXT_TYPES.has(rawType) && !rawType.includes("chat") && !rawType.includes("text")) return false
  const architecture = item.architecture && typeof item.architecture === "object" && !Array.isArray(item.architecture)
    ? (item.architecture as Record<string, unknown>)
    : undefined
  const outputArrays: unknown[] = [
    item.output_modalities,
    item.outputModalities,
    architecture?.output_modalities,
    architecture?.outputModalities,
    Array.isArray(item.output) ? item.output : undefined,
  ]
  for (const raw of outputArrays) {
    if (!Array.isArray(raw)) continue
    const outputs = raw.filter((entry): entry is string => typeof entry === "string").map((entry) => entry.toLowerCase())
    if (outputs.length > 0 && !outputs.includes("text")) return false
  }
  const modality = typeof architecture?.modality === "string"
    ? architecture.modality
    : typeof item.modality === "string"
      ? item.modality
      : undefined
  if (modality && modality.includes("->")) {
    const outputs = modality.split("->").pop()!.split(/[+,]/).map((entry) => entry.trim().toLowerCase()).filter(Boolean)
    if (outputs.length > 0 && !outputs.includes("text")) return false
  }
  return true
}

export function parseProviderModelsPayload(
  payload: unknown,
  fallbackModels: ProviderModel[] = [],
  options: { provider?: string } = {},
): { models?: ProviderModel[]; error?: string; message?: string } {
  let rawList: unknown
  if (Array.isArray(payload)) rawList = payload
  else if (payload && typeof payload === "object" && Array.isArray((payload as Record<string, unknown>).data)) {
    rawList = (payload as Record<string, unknown>).data
  } else if (payload && typeof payload === "object" && Array.isArray((payload as Record<string, unknown>).models)) {
    rawList = (payload as Record<string, unknown>).models
  } else {
    return { error: "invalid_response", message: "Réponse invalide du fournisseur lors de la découverte des modèles : modèles de secours affichés." }
  }
  const seen = new Set<string>()
  const models: ProviderModel[] = []
  for (const entry of rawList as unknown[]) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
    const item = entry as Record<string, unknown>
    let id = cleanModelText(item.id, 200)
    if (!id) continue
    if (options.provider === "gemini" && id.startsWith("models/")) id = id.slice("models/".length)
    if (!id || seen.has(id)) continue
    if (!isTextModel(item, id)) continue
    seen.add(id)
    const explicitName = cleanModelText(item.name, 120) ?? cleanModelText(item.display_name, 120)
    const knownName = fallbackModels.find((model) => model.id === id)?.name
    const contextWindow = normalizedContextWindow(item)
    models.push({
      id,
      name: explicitName ?? knownName ?? id,
      ...(contextWindow ? { contextWindow } : {}),
    })
    if (models.length >= MAX_MODELS) break
  }
  if (models.length === 0) {
    return { error: "empty", message: "Aucun modèle texte retourné par le fournisseur : modèles de secours affichés." }
  }
  return { models }
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function networkFailureMessage(timeoutMs: number): string {
  return `Impossible de joindre le fournisseur pour lister les modèles (délai ${Math.max(1, Math.round(timeoutMs / 1000))} s max) : modèles de secours affichés.`
}

export async function discoverProviderModels(options: DiscoverProviderModelsOptions): Promise<ProviderModelsDiscoveryResult> {
  const baseURL = options.baseURL.trim().replace(/\/+$/, "")
  const apiKey = options.apiKey.trim()
  const fallbackModels = (options.fallbackModels ?? []).map((model) => ({ ...model }))
  const now = options.now ?? (() => Date.now())
  const fetchedAt = now()
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  const fallback = (error: string, message: string, cached = false): ProviderModelsDiscoveryResult => ({
    models: fallbackModels.map((model) => ({ ...model })),
    source: "fallback",
    cached,
    fetchedAt,
    error,
    message,
  })

  if (!baseURL) return fallback("missing_base_url", "Aucune URL d’API configurée pour ce fournisseur : modèles de secours affichés.")
  if (!apiKey) return fallback("missing_key", "Aucune clé API enregistrée pour ce fournisseur : modèles de secours affichés.")

  const cacheKey = providerModelsCacheKey(baseURL, apiKey)
  if (!options.bypassCache) {
    const hit = modelsCache.get(cacheKey)
    if (hit && hit.expiresAt > fetchedAt) {
      return {
        models: hit.models.map((model) => ({ ...model })),
        source: "dynamic",
        cached: true,
        fetchedAt: hit.fetchedAt,
      }
    }
  }

  let response: Response
  try {
    response = await fetchWithTimeout(
      options.fetchImpl ?? fetch,
      `${baseURL}/models`,
      {
        method: "GET",
        headers: {
          ...(options.headers ?? {}),
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
      },
      timeoutMs,
    )
  } catch {
    return fallback("network_error", networkFailureMessage(timeoutMs))
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      return fallback("unauthorized", `Clé API refusée par le fournisseur (HTTP ${response.status}) : vérifiez la clé ou ses droits. Modèles de secours affichés.`)
    }
    if (response.status === 404) {
      return fallback("not_found", "Découverte des modèles indisponible chez ce fournisseur (HTTP 404) : modèles de secours affichés.")
    }
    if (response.status === 429) {
      return fallback("rate_limited", "Limite de débit atteinte lors de la découverte des modèles (HTTP 429) : modèles de secours affichés.")
    }
    return fallback("http_error", `Découverte des modèles refusée (HTTP ${response.status}) : modèles de secours affichés.`)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    return fallback("invalid_response", "Réponse invalide du fournisseur (JSON illisible) : modèles de secours affichés.")
  }
  const parsed = parseProviderModelsPayload(payload, fallbackModels, { provider: options.provider })
  if (!parsed.models) {
    return fallback(parsed.error ?? "invalid_response", parsed.message ?? "Réponse invalide du fournisseur : modèles de secours affichés.")
  }

  const models = parsed.models
  modelsCache.set(cacheKey, {
    models: models.map((model) => ({ ...model })),
    fetchedAt,
    expiresAt: now() + cacheTtlMs,
  })
  return {
    models,
    source: "dynamic",
    cached: false,
    fetchedAt,
  }
}

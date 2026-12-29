import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  PermissionModeSchema,
  type PermissionMode,
  type ProviderInfo,
  type ProviderModel,
} from "@twocode/schema"
import { getSavedCredential, getSavedCredentialInfo, listSavedCredentials } from "./credentials"
import { chatGPTStatus } from "./chatgpt"
import {
  CYBERNEUROVA_DEFAULT_MODEL,
  CYBERNEUROVA_FALLBACK_MODELS,
  CYBERNEUROVA_HARNESS_BASE_URL,
  CYBERNEUROVA_OPENROUTE_BASE_URL,
  CYBERNEUROVA_PROVIDER_API,
  CYBERNEUROVA_PROVIDER_PLAN,
} from "./cyberneurova"
import providerCatalogData from "./providers.catalog.json"

interface CatalogProvider {
  id: string
  name: string
  api?: string
  docs?: string
  runtime?: string
  env?: string[]
  models: Array<{ id: string; name: string; contextWindow?: number; output?: string[] }>
}

const PROVIDER_CATALOG = providerCatalogData as CatalogProvider[]
const PROVIDER_CATALOG_BY_ID = new Map(PROVIDER_CATALOG.map((provider) => [provider.id, provider]))
const catalogModels = (id: string): ProviderModel[] => (PROVIDER_CATALOG_BY_ID.get(id)?.models ?? [])
  .filter((model) => !model.output?.length || model.output.includes("text"))
  .map(({ id: modelId, name, contextWindow }) => ({ id: modelId, name, ...(contextWindow ? { contextWindow } : {}) }))

function detectAppRoot(): string {
  if (process.env.TWOCODE_APP_ROOT) return path.resolve(process.env.TWOCODE_APP_ROOT)
  // Exécutable Bun compilé : layout <app>/2.0-code(.exe) + <app>/dist/tui.
  const executableDir = path.dirname(process.execPath)
  if (fs.existsSync(path.join(executableDir, "dist", "tui", "index.js"))) return executableDir
  if (path.basename(executableDir) === "dist" && fs.existsSync(path.join(executableDir, "tui", "index.js"))) {
    return path.resolve(executableDir, "..")
  }
  // CLI compilée : <app>/dist/2code.js + <app>/dist/tui/index.js -> racine de l'application.
  if (
    path.basename(import.meta.dir) === "dist" &&
    fs.existsSync(path.join(import.meta.dir, "tui", "index.js"))
  ) {
    return path.resolve(import.meta.dir, "..")
  }
  const sourceRoot = path.resolve(import.meta.dir, "../../..")
  if (fs.existsSync(path.join(sourceRoot, "packages", "core", "src", "config.ts"))) return sourceRoot
  return path.resolve(import.meta.dir, "..")
}

export const APP_ROOT = detectAppRoot()

export function globalDir(): string {
  return process.env.TWOCODE_HOME ? path.resolve(process.env.TWOCODE_HOME) : path.join(os.homedir(), ".2code")
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConfigError"
  }
}

export interface ProviderPreset {
  id: string
  name: string
  baseURL: string
  env: string[]
  defaultModel: string
  models: ProviderModel[]
  keyless?: boolean
  headers?: Record<string, string>
}

export const PROVIDERS: Record<string, ProviderPreset> = {
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    env: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    defaultModel: "gemini-3.5-flash-lite",
    models: [
      { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite" },
      { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash" },
      { id: "gemini-3.5-pro", name: "Gemini 3.5 Pro" },
    ],
  },
  groq: {
    id: "groq",
    name: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    env: ["GROQ_API_KEY"],
    defaultModel: "llama-3.3-70b-versatile",
    models: [
      { id: "llama-3.3-70b-versatile", name: "Llama 3.3 70B Versatile" },
      { id: "moonshotai/kimi-k2-instruct", name: "Kimi K2 Instruct" },
      { id: "qwen/qwen3-32b", name: "Qwen3 32B" },
    ],
  },
  opencode: {
    id: "opencode",
    name: "OpenCode Console",
    baseURL: "https://opencode.ai/inference/openai/v1",
    env: ["OPENCODE_API_KEY"],
    defaultModel: "deepseek-v4.1-flash-free",
    models: [
      { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash (free)" },
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
      { id: "gpt-5", name: "GPT-5" },
    ],
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    baseURL: "https://api.openai.com/v1",
    env: ["OPENAI_API_KEY"],
    defaultModel: "gpt-4.1-mini",
    models: [
      { id: "gpt-4.1-mini", name: "GPT-4.1 mini" },
      { id: "gpt-4.1", name: "GPT-4.1" },
      { id: "o4-mini", name: "o4-mini" },
    ],
  },
  chatgpt: {
    id: "chatgpt",
    name: "ChatGPT plan usage (OAuth)",
    baseURL: "https://api.openai.com/v1",
    env: [],
    defaultModel: "gpt-5",
    models: [],
  },
  mistral: {
    id: "mistral",
    name: "Mistral AI",
    baseURL: "https://api.mistral.ai/v1",
    env: ["MISTRAL_API_KEY"],
    defaultModel: "mistral-small-latest",
    models: catalogModels("mistral"),
  },
  xai: {
    id: "xai",
    name: "xAI",
    baseURL: "https://api.x.ai/v1",
    env: ["XAI_API_KEY"],
    defaultModel: "grok-4.5",
    models: catalogModels("xai"),
  },
  watt: {
    id: "watt",
    name: "Watt Cloud",
    baseURL: "https://api.watt-cloud.com/v1",
    env: ["WATT_API_KEY"],
    defaultModel: "GLM-5.2",
    models: catalogModels("watt"),
  },
  zai: {
    id: "zai",
    name: "Z.AI",
    baseURL: "https://api.z.ai/api/paas/v4",
    env: ["ZHIPU_API_KEY"],
    defaultModel: "glm-5.3",
    models: catalogModels("zai"),
  },
  "zai-coding-plan": {
    id: "zai-coding-plan",
    name: "Z.AI Coding Plan",
    baseURL: "https://api.z.ai/api/coding/paas/v4",
    env: ["ZHIPU_API_KEY"],
    defaultModel: "glm-5.3-flash",
    models: catalogModels("zai-coding-plan"),
  },
  [CYBERNEUROVA_PROVIDER_API]: {
    id: CYBERNEUROVA_PROVIDER_API,
    name: "CyberNeurova (clé API OpenRoute)",
    baseURL: CYBERNEUROVA_OPENROUTE_BASE_URL,
    env: ["OPENROUTE_API_KEY", "CYBERNEUROVA_API_KEY"],
    defaultModel: CYBERNEUROVA_DEFAULT_MODEL,
    models: CYBERNEUROVA_FALLBACK_MODELS.map((model) => ({ ...model })),
  },
  [CYBERNEUROVA_PROVIDER_PLAN]: {
    id: CYBERNEUROVA_PROVIDER_PLAN,
    name: "CyberNeurova (clé harness — plan Pro/Pro Max)",
    baseURL: CYBERNEUROVA_HARNESS_BASE_URL,
    env: ["CYBERNEUROVA_HARNESS_KEY"],
    defaultModel: CYBERNEUROVA_DEFAULT_MODEL,
    models: CYBERNEUROVA_FALLBACK_MODELS.map((model) => ({ ...model })),
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
    env: ["OPENROUTER_API_KEY"],
    defaultModel: "openai/gpt-4.1-mini",
    models: [
      { id: "openai/gpt-4.1-mini", name: "GPT-4.1 mini" },
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
      { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash" },
    ],
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    baseURL: "https://api.deepseek.com/v1",
    env: ["DEEPSEEK_API_KEY"],
    defaultModel: "deepseek-chat",
    models: [
      { id: "deepseek-chat", name: "DeepSeek Chat" },
      { id: "deepseek-reasoner", name: "DeepSeek Reasoner" },
    ],
  },
  ollama: {
    id: "ollama",
    name: "Ollama (local)",
    baseURL: "http://127.0.0.1:11434/v1",
    env: ["OLLAMA_API_KEY"],
    defaultModel: "qwen2.5-coder:7b",
    keyless: true,
    models: [
      { id: "qwen2.5-coder:7b", name: "Qwen2.5 Coder 7B" },
      { id: "qwen2.5-coder:14b", name: "Qwen2.5 Coder 14B" },
      { id: "llama3.2", name: "Llama 3.2" },
    ],
  },
  custom: {
    id: "custom",
    name: "Custom OpenAI-compatible",
    baseURL: "",
    env: ["CUSTOM_API_KEY"],
    defaultModel: "",
    models: [],
  },
}

export interface ProviderOverride {
  baseURL?: string
  model?: string
  apiKey?: string
  apiKeyEnv?: string
  headers?: Record<string, string>
  defaultModel?: string
}

export type TaskDomain =
  | "general"
  | "development"
  | "research"
  | "math"
  | "security"
  | "system"
  | "data"
  | "automation"
  | "writing"
  | "planning"

export interface ModelRoute {
  provider: string
  model: string
}

export interface RoutingConfig {
  enabled: boolean
  default?: ModelRoute
  review?: ModelRoute
  domains?: Partial<Record<TaskDomain, ModelRoute>>
}

export interface FileConfig {
  provider?: string
  model?: string
  baseURL?: string
  apiKey?: string
  apiKeyEnv?: string
  permissionMode?: PermissionMode
  maxSteps?: number
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
  headers?: Record<string, string>
  providers?: Record<string, ProviderOverride>
  routing?: RoutingConfig
}

export interface ResolveConfigOptions {
  workspace?: string
  provider?: string
  model?: string
  baseURL?: string
  permissionMode?: PermissionMode
  maxSteps?: number
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
}

export interface ResolvedConfig {
  provider: string
  providerName: string
  baseURL: string
  model: string
  apiKey: string
  apiKeySource: string
  workspace: string
  permissionMode: PermissionMode
  maxSteps: number
  maxTokens?: number
  temperature?: number
  timeoutMs: number
  headers: Record<string, string>
  models: ProviderModel[]
  routing?: RoutingConfig
}

function unquote(value: string): string {
  const v = value.trim()
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    return v.slice(1, -1)
  }
  return v
}

function parseEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    if (line.startsWith("export ")) line = line.slice(7).trim()
    const eq = line.indexOf("=")
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    const value = unquote(line.slice(eq + 1))
    if (key) out[key] = value
  }
  return out
}

function loadEnv(workspace: string): void {
  const loadedKeys = new Set<string>()
  const files = [
    path.join(globalDir(), ".env"),
    path.join(APP_ROOT, ".env"),
    path.join(workspace, ".env"),
  ]
  for (const file of files) {
    if (!fs.existsSync(file)) continue
    try {
      const parsed = parseEnv(fs.readFileSync(file, "utf8"))
      for (const [key, value] of Object.entries(parsed)) {
        if (process.env[key] !== undefined && !loadedKeys.has(key)) continue
        process.env[key] = value
        loadedKeys.add(key)
      }
    } catch {
      // Ignore unreadable env files; config errors will surface later if a key is missing.
    }
  }
}

function readJsonFile(file: string): Record<string, unknown> | undefined {
  if (!fs.existsSync(file)) return undefined
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"))
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>
  } catch (error) {
    throw new ConfigError(`Invalid JSON config at ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return undefined
}

export function loadFileConfig(workspace: string): FileConfig {
  const base: Record<string, unknown> = {}
  const configFiles = [
    path.join(globalDir(), "config.json"),
    path.join(APP_ROOT, ".2code.json"),
    path.join(workspace, ".2code.json"),
  ]
  for (const file of configFiles) {
    const data = readJsonFile(file)
    if (!data) continue
    const merged: Record<string, unknown> = { ...base, ...data }
    if (base.headers && data.headers) {
      merged.headers = { ...(base.headers as object), ...(data.headers as object) }
    }
    if (base.providers && data.providers) {
      merged.providers = { ...(base.providers as object), ...(data.providers as object) }
    }
    if (base.routing && data.routing && typeof base.routing === "object" && typeof data.routing === "object") {
      const previousRouting = base.routing as Record<string, unknown>
      const currentRouting = data.routing as Record<string, unknown>
      merged.routing = {
        ...previousRouting,
        ...currentRouting,
        domains: {
          ...((previousRouting.domains as object | undefined) ?? {}),
          ...((currentRouting.domains as object | undefined) ?? {}),
        },
      }
    }
    Object.assign(base, merged)
  }
  const result: FileConfig = {}
  if (typeof base.provider === "string") result.provider = base.provider
  if (typeof base.model === "string") result.model = base.model
  if (typeof base.baseURL === "string") result.baseURL = base.baseURL
  if (typeof base.apiKey === "string") result.apiKey = base.apiKey
  if (typeof base.apiKeyEnv === "string") result.apiKeyEnv = base.apiKeyEnv
  if (typeof base.permissionMode === "string") {
    const parsed = PermissionModeSchema.safeParse(base.permissionMode)
    if (parsed.success) result.permissionMode = parsed.data
  }
  if (typeof base.maxSteps === "number") result.maxSteps = base.maxSteps
  if (typeof base.maxTokens === "number") result.maxTokens = base.maxTokens
  if (typeof base.temperature === "number") result.temperature = base.temperature
  if (typeof base.timeoutMs === "number") result.timeoutMs = base.timeoutMs
  if (base.headers && typeof base.headers === "object") result.headers = base.headers as Record<string, string>
  if (base.providers && typeof base.providers === "object") {
    result.providers = base.providers as Record<string, ProviderOverride>
  }
  if (base.routing && typeof base.routing === "object" && !Array.isArray(base.routing)) {
    const raw = base.routing as Record<string, unknown>
    const readRoute = (value: unknown): ModelRoute | undefined => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
      const route = value as Record<string, unknown>
      if (typeof route.provider !== "string" || !route.provider.trim()) return undefined
      if (typeof route.model !== "string" || !route.model.trim()) return undefined
      return { provider: route.provider.trim(), model: route.model.trim() }
    }
    const domains: Partial<Record<TaskDomain, ModelRoute>> = {}
    const knownDomains: TaskDomain[] = [
      "general", "development", "research", "math", "security", "system", "data", "automation", "writing", "planning",
    ]
    if (raw.domains && typeof raw.domains === "object" && !Array.isArray(raw.domains)) {
      const rawDomains = raw.domains as Record<string, unknown>
      for (const domain of knownDomains) {
        const route = readRoute(rawDomains[domain])
        if (route) domains[domain] = route
      }
    }
    result.routing = {
      enabled: raw.enabled === true,
      default: readRoute(raw.default),
      review: readRoute(raw.review),
      domains,
    }
  }
  return result
}

function envValue(names: (string | undefined)[]): { value?: string; name?: string } {
  for (const name of names) {
    if (!name) continue
    const value = process.env[name]
    if (value) return { value, name }
  }
  return {}
}

export function listProviders(workspace: string): ProviderInfo[] {
  loadEnv(path.resolve(workspace))
  const file = loadFileConfig(path.resolve(workspace))
  const ids = new Set([...Object.keys(PROVIDERS), ...PROVIDER_CATALOG_BY_ID.keys()])
  for (const id of Object.keys(file.providers ?? {})) ids.add(id)
  for (const credential of listSavedCredentials()) ids.add(credential.provider)
  return [...ids].map((id) => {
    const preset = PROVIDERS[id]
    const catalog = PROVIDER_CATALOG_BY_ID.get(id)
    const override = file.providers?.[id]
    const baseURL = override?.baseURL ?? preset?.baseURL ?? catalog?.api ?? ""
    const env = [override?.apiKeyEnv, file.apiKeyEnv, ...(preset?.env ?? catalog?.env ?? []), `${id.toUpperCase()}_API_KEY`].filter(
      (v): v is string => Boolean(v),
    )
    const support = preset ? "implemented" as const : override ? "custom" as const : "catalog-only" as const
    const configured = support === "catalog-only"
      ? false
      : id === "chatgpt"
      ? chatGPTStatus()
      : Boolean(
          override?.apiKey ??
            (file.provider === id ? file.apiKey : undefined) ??
            envValue(env).value ??
            getSavedCredential(id) ??
            (preset?.keyless ? "keyless" : undefined),
        )
    const model = override?.model ?? preset?.defaultModel
    const models = [...(preset?.models.length ? preset.models : id === "chatgpt" ? [] : catalogModels(id))]
    if (model && !models.some((m) => m.id === model)) models.unshift({ id: model, name: model })
    return {
      id,
      name: preset?.name ?? catalog?.name ?? id,
      baseURL,
      models,
      configured,
      env,
      support,
      ...(catalog?.docs ? { docs: catalog.docs } : {}),
    }
  })
}

export function resolveConfig(options: ResolveConfigOptions = {}): ResolvedConfig {
  const workspace = path.resolve(options.workspace ?? process.cwd())
  loadEnv(workspace)
  const file = loadFileConfig(workspace)
  const provider = options.provider ?? file.provider ?? "gemini"
  if (provider === "chatgpt" && !chatGPTStatus()) {
    throw new ConfigError("Connectez d’abord un compte ChatGPT avec `2code auth login chatgpt`.")
  }
  const preset = PROVIDERS[provider]
  const override = file.providers?.[provider]
  if (!preset && !override) {
    throw new ConfigError(
      `Fournisseur inconnu: ${provider}. Connus: ${Object.keys(PROVIDERS).join(", ")} (ou déclarez-le dans .2code.json → providers).`,
    )
  }
  const baseURL = options.baseURL ?? process.env.TWOCODE_BASE_URL ?? override?.baseURL ?? file.baseURL ?? preset?.baseURL ?? ""
  if (!baseURL) {
    throw new ConfigError(
      `Aucune baseURL pour le fournisseur "${provider}". Ajoutez baseURL dans .2code.json ou utilisez --base-url.`,
    )
  }
  const model =
    options.model ??
    override?.model ??
    (file.provider === provider ? file.model : undefined) ??
    preset?.defaultModel ??
    ""
  if (!model) {
    throw new ConfigError(`Aucun modèle configuré pour "${provider}". Utilisez --model ou .2code.json.`)
  }
  const explicitKey = override?.apiKey ?? (file.provider === provider ? file.apiKey : undefined) ?? file.apiKey
  const envNames = [
    override?.apiKeyEnv,
    file.apiKeyEnv,
    ...(preset?.env ?? []),
    `${provider.toUpperCase()}_API_KEY`,
    "CUSTOM_API_KEY",
  ]
  const fromEnv = envValue(envNames)
  const savedCredential = getSavedCredential(provider)
  const savedInfo = savedCredential ? getSavedCredentialInfo(provider) : undefined
  const savedSource = savedInfo?.label ? `connexion 2.0 CODE (${savedInfo.label})` : "connexion 2.0 CODE"
  const apiKey = explicitKey || fromEnv.value || savedCredential || (provider === "chatgpt" ? "chatgpt-oauth" : preset?.keyless ? "ollama" : "")
  const apiKeySource = explicitKey
    ? "config"
    : fromEnv.name ?? (savedCredential ? savedSource : provider === "chatgpt" ? "OAuth ChatGPT" : preset?.keyless ? "keyless" : "none")
  if (!apiKey) {
    throw new ConfigError(
      `Clé API manquante pour "${provider}". Définissez ${envNames.filter(Boolean).join(" ou ")} dans .env, ou lancez: 2code doctor --provider ${provider}`,
    )
  }
  const headers: Record<string, string> = {
    ...(preset?.headers ?? {}),
    ...(override?.headers ?? {}),
    ...(file.headers ?? {}),
  }
  return {
    provider,
    providerName: preset?.name ?? provider,
    baseURL,
    model,
    apiKey,
    apiKeySource,
    workspace,
    permissionMode: options.permissionMode ?? file.permissionMode ?? "ask",
    maxSteps: options.maxSteps ?? file.maxSteps ?? 30,
    maxTokens: options.maxTokens ?? file.maxTokens,
    temperature: options.temperature ?? file.temperature,
    // Provider gateways can be slow to establish TLS or return initial headers.
    // Keep this configurable in .2code.json; 5 minutes is the safer default.
    timeoutMs: options.timeoutMs ?? file.timeoutMs ?? 300_000,
    headers,
    models: preset?.models ?? (model ? [{ id: model, name: model }] : []),
    routing: file.routing,
  }
}

export function maskSecret(secret: string): string {
  if (!secret) return "(vide)"
  if (secret === "ollama" || secret === "keyless") return secret
  if (secret === "config") return "config"
  if (secret.length <= 8) return "****"
  return `${secret.slice(0, 4)}…${secret.slice(-4)}`
}

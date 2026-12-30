import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"

export interface SavedCredentialEntry {
  id: string
  apiKey: string
  label: string
  createdAt: number
  updatedAt: number
}

export interface SavedCredentialProvider {
  activeId?: string
  entries: SavedCredentialEntry[]
}

interface CredentialFileV2 {
  version: 2
  providers: Record<string, SavedCredentialProvider>
}

export interface SavedCredentialInfo {
  id: string
  provider: string
  label: string
  active: boolean
  updatedAt: number
}

export interface SaveCredentialOptions {
  /** Base label; a numeric suffix is appended when the label is already used. */
  label?: string
  /** Make the saved entry active. Defaults to true. */
  activate?: boolean
  /** Optional caller-provided identifier (mainly for migrations/tests). */
  id?: string
}

const MAX_LABEL_LENGTH = 64
const MAX_ENTRIES_PER_PROVIDER = 100

const DEFAULT_LABELS: Record<string, string> = {
  openai: "OpenAI",
  chatgpt: "ChatGPT",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  groq: "Groq",
  opencode: "OpenCode Console",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
  mistral: "Mistral AI",
  xai: "xAI",
  ollama: "Ollama",
  cyberneurova: "CyberNeurova",
}

const credentialsPath = () =>
  path.join(
    process.env.TWOCODE_HOME ? path.resolve(process.env.TWOCODE_HOME) : path.join(os.homedir(), ".2code"),
    "credentials.json",
  )

function validateProviderId(providerId: string): string {
  if (typeof providerId !== "string" || !providerId.trim()) {
    throw new TypeError("providerId must be a non-empty string")
  }
  return providerId.trim()
}

function validateCredentialId(credentialId: string): string {
  if (typeof credentialId !== "string" || !credentialId.trim()) {
    throw new TypeError("credentialId must be a non-empty string")
  }
  return credentialId.trim()
}

function validateApiKey(apiKey: string): void {
  if (typeof apiKey !== "string" || !apiKey.trim() || apiKey.length > 8192) {
    throw new TypeError("apiKey must be a non-empty string of at most 8192 characters")
  }
}

function cleanLabel(value: unknown): string {
  if (typeof value !== "string") return ""
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH)
}

function defaultLabel(providerId: string): string {
  return DEFAULT_LABELS[providerId] ?? providerId.charAt(0).toUpperCase() + providerId.slice(1)
}

function nextUniqueLabel(base: string, entries: SavedCredentialEntry[], ignoreId?: string): string {
  const taken = new Set(
    entries.filter((entry) => entry.id !== ignoreId).map((entry) => entry.label.toLowerCase()),
  )
  if (!taken.has(base.toLowerCase())) return base
  let suffix = 2
  while (taken.has(`${base} ${suffix}`.toLowerCase())) suffix++
  return `${base} ${suffix}`
}

function nextCredentialId(provider: SavedCredentialProvider): string {
  const existing = new Set(provider.entries.map((entry) => entry.id))
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = `cred_${randomUUID().slice(0, 8)}`
    if (!existing.has(candidate)) return candidate
  }
  return `cred_${randomUUID()}`
}

function sanitizeEntry(value: unknown, fallbackLabel: string): SavedCredentialEntry | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.apiKey !== "string" || !raw.apiKey.trim() || raw.apiKey.length > 8192) return undefined
  const label = cleanLabel(raw.label) || fallbackLabel
  const updatedAt = typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now()
  const createdAt = typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : updatedAt
  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `cred_${randomUUID().slice(0, 8)}`,
    apiKey: raw.apiKey,
    label,
    createdAt,
    updatedAt,
  }
}

function normalizeProvider(value: unknown, providerId: string): SavedCredentialProvider | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const entries: SavedCredentialEntry[] = []
  const seenIds = new Set<string>()
  if (Array.isArray(raw.entries)) {
    for (const item of raw.entries) {
      const entry = sanitizeEntry(item, defaultLabel(providerId))
      if (!entry || seenIds.has(entry.id)) continue
      seenIds.add(entry.id)
      entries.push(entry)
      if (entries.length >= MAX_ENTRIES_PER_PROVIDER) break
    }
  }
  if (!entries.length) return undefined
  const requestedActive = typeof raw.activeId === "string" ? raw.activeId : undefined
  const activeId = requestedActive && entries.some((entry) => entry.id === requestedActive)
    ? requestedActive
    : entries[entries.length - 1]!.id
  return { activeId, entries }
}

function readCredentials(): CredentialFileV2 {
  const file = credentialsPath()
  if (!fs.existsSync(file)) return { version: 2, providers: {} }
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    return { version: 2, providers: {} }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { version: 2, providers: {} }
  const root = parsed as Record<string, unknown>
  const result: CredentialFileV2 = { version: 2, providers: {} }

  // Format v2 : { version: 2, providers: { [id]: { activeId, entries } } }
  if (root.version === 2 && root.providers && typeof root.providers === "object" && !Array.isArray(root.providers)) {
    for (const [providerId, value] of Object.entries(root.providers as Record<string, unknown>)) {
      if (!providerId.trim()) continue
      const provider = normalizeProvider(value, providerId)
      if (provider) result.providers[providerId] = provider
    }
    return result
  }

  // Format v1 : { [provider]: { apiKey, updatedAt } }
  for (const [providerId, value] of Object.entries(root)) {
    if (!providerId.trim()) continue
    const raw = value as Record<string, unknown> | null
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue
    const entry = sanitizeEntry(
      { id: "legacy", apiKey: raw.apiKey, label: defaultLabel(providerId), createdAt: raw.updatedAt, updatedAt: raw.updatedAt },
      defaultLabel(providerId),
    )
    if (!entry) continue
    result.providers[providerId] = { activeId: entry.id, entries: [entry] }
  }
  return result
}

function writeCredentials(credentials: CredentialFileV2): void {
  const file = credentialsPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temporary, JSON.stringify(credentials, null, 2), { encoding: "utf8", mode: 0o600 })
    if (process.platform !== "win32") fs.chmodSync(temporary, 0o600)
    fs.renameSync(temporary, file)
    if (process.platform !== "win32") fs.chmodSync(file, 0o600)
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
  }
}

function toInfo(providerId: string, provider: SavedCredentialProvider, entry: SavedCredentialEntry): SavedCredentialInfo {
  return {
    id: entry.id,
    provider: providerId,
    label: entry.label,
    active: entry.id === provider.activeId,
    updatedAt: entry.updatedAt,
  }
}

function getProvider(credentials: CredentialFileV2, providerId: string): SavedCredentialProvider {
  let provider = credentials.providers[providerId]
  if (!provider) {
    provider = { entries: [] }
    credentials.providers[providerId] = provider
  }
  return provider
}

function activeEntry(provider: SavedCredentialProvider): SavedCredentialEntry | undefined {
  return provider.entries.find((entry) => entry.id === provider.activeId) ?? provider.entries[0]
}

export function getSavedCredential(providerId: string, credentialId?: string): string | undefined {
  const provider = validateProviderId(providerId)
  const stored = readCredentials().providers[provider]
  if (!stored) return undefined
  if (credentialId !== undefined) {
    const id = validateCredentialId(credentialId)
    return stored.entries.find((entry) => entry.id === id)?.apiKey
  }
  return activeEntry(stored)?.apiKey
}

export function getSavedCredentialInfo(providerId: string, credentialId?: string): SavedCredentialInfo | undefined {
  const provider = validateProviderId(providerId)
  const stored = readCredentials().providers[provider]
  if (!stored) return undefined
  const entry = credentialId !== undefined
    ? stored.entries.find((item) => item.id === validateCredentialId(credentialId))
    : activeEntry(stored)
  return entry ? toInfo(provider, stored, entry) : undefined
}

export function setSavedCredential(
  providerId: string,
  apiKey: string,
  options: SaveCredentialOptions = {},
): SavedCredentialInfo {
  const provider = validateProviderId(providerId)
  validateApiKey(apiKey)
  const credentials = readCredentials()
  const stored = getProvider(credentials, provider)
  const now = Date.now()
  const requestedLabel = cleanLabel(options.label)
  const activate = options.activate !== false

  const sameKey = stored.entries.find((entry) => entry.apiKey === apiKey)
  if (sameKey) {
    if (requestedLabel) {
      sameKey.label = nextUniqueLabel(requestedLabel, stored.entries, sameKey.id)
    }
    sameKey.updatedAt = now
    if (activate || !stored.activeId) stored.activeId = sameKey.id
    writeCredentials(credentials)
    return toInfo(provider, stored, sameKey)
  }

  if (stored.entries.length >= MAX_ENTRIES_PER_PROVIDER) {
    throw new RangeError(`Maximum de ${MAX_ENTRIES_PER_PROVIDER} clés enregistrées pour ${provider}`)
  }
  const baseLabel = requestedLabel || defaultLabel(provider)
  const label = nextUniqueLabel(baseLabel, stored.entries)
  const requestedId = typeof options.id === "string" ? options.id.trim() : ""
  const id = requestedId && !stored.entries.some((entry) => entry.id === requestedId)
    ? requestedId
    : nextCredentialId(stored)
  const entry: SavedCredentialEntry = { id, apiKey, label, createdAt: now, updatedAt: now }
  stored.entries.push(entry)
  if (activate || !stored.activeId) stored.activeId = id
  writeCredentials(credentials)
  return toInfo(provider, stored, entry)
}

export function setActiveSavedCredential(providerId: string, credentialId: string): SavedCredentialInfo {
  const provider = validateProviderId(providerId)
  const id = validateCredentialId(credentialId)
  const credentials = readCredentials()
  const stored = credentials.providers[provider]
  const entry = stored?.entries.find((item) => item.id === id)
  if (!stored || !entry) throw new Error(`Clé enregistrée introuvable pour ${provider}.`)
  stored.activeId = id
  writeCredentials(credentials)
  return toInfo(provider, stored, entry)
}

export function deleteSavedCredential(providerId: string, credentialId?: string): boolean {
  const provider = validateProviderId(providerId)
  const credentials = readCredentials()
  const stored = credentials.providers[provider]
  if (!stored) return false

  if (credentialId === undefined) {
    delete credentials.providers[provider]
    writeCredentials(credentials)
    return true
  }

  const id = validateCredentialId(credentialId)
  const index = stored.entries.findIndex((entry) => entry.id === id)
  if (index === -1) return false
  stored.entries.splice(index, 1)
  if (!stored.entries.length) {
    delete credentials.providers[provider]
  } else if (stored.activeId === id) {
    // Keep insertion order as the deterministic tie-breaker when two updates
    // land in the same millisecond (common in fast test/CLI flows).
    const next = stored.entries.reduce<SavedCredentialEntry | undefined>(
      (latest, entry) => !latest || entry.updatedAt >= latest.updatedAt ? entry : latest,
      undefined,
    )
    stored.activeId = next?.id
  }
  writeCredentials(credentials)
  return true
}

export function listSavedCredentials(providerId?: string): SavedCredentialInfo[] {
  const filter = providerId === undefined ? undefined : validateProviderId(providerId)
  const credentials = readCredentials()
  const result: SavedCredentialInfo[] = []
  for (const [provider, stored] of Object.entries(credentials.providers)) {
    if (filter && provider !== filter) continue
    for (const entry of stored.entries) result.push(toInfo(provider, stored, entry))
  }
  return result
}

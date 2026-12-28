import fs from "node:fs"
import os from "node:os"
import path from "node:path"

interface SavedCredential {
  apiKey: string
  updatedAt: number
}

type CredentialFile = Record<string, SavedCredential>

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

function validateApiKey(apiKey: string): void {
  if (typeof apiKey !== "string" || !apiKey.trim() || apiKey.length > 8192) {
    throw new TypeError("apiKey must be a non-empty string of at most 8192 characters")
  }
}

function readCredentials(): CredentialFile {
  const file = credentialsPath()
  if (!fs.existsSync(file)) return {}
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"))
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
  const result: CredentialFile = {}
  for (const [provider, value] of Object.entries(parsed)) {
    if (
      value && typeof value === "object" &&
      typeof (value as SavedCredential).apiKey === "string" &&
      typeof (value as SavedCredential).updatedAt === "number"
    ) result[provider] = value as SavedCredential
  }
  return result
}

function writeCredentials(credentials: CredentialFile): void {
  const file = credentialsPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`
  try {
    fs.writeFileSync(temporary, JSON.stringify(credentials, null, 2), { encoding: "utf8", mode: 0o600 })
    if (process.platform !== "win32") fs.chmodSync(temporary, 0o600)
    fs.renameSync(temporary, file)
    if (process.platform !== "win32") fs.chmodSync(file, 0o600)
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
  }
}

export function getSavedCredential(providerId: string): string | undefined {
  const provider = validateProviderId(providerId)
  return readCredentials()[provider]?.apiKey
}

export function setSavedCredential(providerId: string, apiKey: string): void {
  const provider = validateProviderId(providerId)
  validateApiKey(apiKey)
  const credentials = readCredentials()
  credentials[provider] = { apiKey, updatedAt: Date.now() }
  writeCredentials(credentials)
}

export function deleteSavedCredential(providerId: string): boolean {
  const provider = validateProviderId(providerId)
  const credentials = readCredentials()
  if (!(provider in credentials)) return false
  delete credentials[provider]
  writeCredentials(credentials)
  return true
}

export function listSavedCredentials(): Array<{ provider: string; updatedAt: number }> {
  return Object.entries(readCredentials()).map(([provider, credential]) => ({
    provider,
    updatedAt: credential.updatedAt,
  }))
}

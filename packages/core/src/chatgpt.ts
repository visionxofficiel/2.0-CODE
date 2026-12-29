import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import http from "node:http"
import { spawn } from "node:child_process"
import { createPublicKey, createVerify, randomUUID, randomBytes, createHash } from "node:crypto"
import { safeOAuthFallbackUrl, showOAuthLink } from "./oauth-link"

const AUTH = "https://auth.openai.com"
const API = "https://api.openai.com/v1"
const scopes = ["openid", "profile", "email", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"]
export interface ChatGPTSession {
  client_id: string; ext_agent_host_id: string; subject: string; email?: string; id_token: string
  access_token: string; refresh_token: string; expires_at: number; scopes: string[]
}

export interface ChatGPTLoginOptions {
  /** Base label for a new account (defaults to "OpenAI"; suffixes are added automatically). */
  label?: string
  /** Ask the authorization page to choose an additional account instead of hinting the current one. */
  addAccount?: boolean
  /** Activate the account after login. Defaults to true. */
  activate?: boolean
}

export interface ChatGPTAccountInfo {
  id: string
  label: string
  active: boolean
  email?: string
  expiresAt: number
  updatedAt: number
}

interface ChatGPTAccountRecord {
  id: string
  label: string
  session: ChatGPTSession
  createdAt: number
  updatedAt: number
}

interface ChatGPTAccountsFile {
  version: 1
  activeId?: string
  accounts: ChatGPTAccountRecord[]
}

const homeDirectory = () => (process.env.TWOCODE_HOME ? path.resolve(process.env.TWOCODE_HOME) : path.join(os.homedir(), ".2code"))
const accountsLocation = () => path.join(homeDirectory(), "chatgpt-accounts.json")
const legacySessionLocation = () => path.join(homeDirectory(), "chatgpt-oauth.json")
const registrationLocation = () => path.join(homeDirectory(), "chatgpt-registration.json")
const MAX_LABEL_LENGTH = 64

function atomicWrite(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600 })
    if (process.platform !== "win32") fs.chmodSync(tmp, 0o600)
    fs.renameSync(tmp, file)
    if (process.platform !== "win32") fs.chmodSync(file, 0o600)
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  }
}

function cleanLabel(value: unknown): string {
  if (typeof value !== "string") return ""
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH)
}

function sanitizeSession(value: unknown): ChatGPTSession | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  // Les anciennes sessions locales peuvent ne contenir que le jeton d'accès ; on les migre
  // sans exiger client_id, tout en gardant access_token obligatoire.
  if (typeof raw.access_token !== "string" || !raw.access_token) return undefined
  return {
    client_id: typeof raw.client_id === "string" ? raw.client_id : "",
    ext_agent_host_id: typeof raw.ext_agent_host_id === "string" ? raw.ext_agent_host_id : "",
    subject: typeof raw.subject === "string" ? raw.subject : "",
    ...(typeof raw.email === "string" && raw.email ? { email: raw.email } : {}),
    id_token: typeof raw.id_token === "string" ? raw.id_token : "",
    access_token: raw.access_token,
    refresh_token: typeof raw.refresh_token === "string" ? raw.refresh_token : "",
    expires_at: typeof raw.expires_at === "number" && Number.isFinite(raw.expires_at) ? raw.expires_at : 0,
    scopes: Array.isArray(raw.scopes) ? raw.scopes.filter((scope): scope is string => typeof scope === "string") : [],
  }
}

function nextAccountLabel(base: string, accounts: ChatGPTAccountRecord[], ignoreId?: string): string {
  const cleaned = cleanLabel(base) || "OpenAI"
  const taken = new Set(
    accounts.filter((account) => account.id !== ignoreId).map((account) => account.label.toLowerCase()),
  )
  if (!taken.has(cleaned.toLowerCase())) return cleaned
  let suffix = 2
  while (taken.has(`${cleaned} ${suffix}`.toLowerCase())) suffix++
  return `${cleaned} ${suffix}`
}

function uniqueAccountId(accounts: ChatGPTAccountRecord[]): string {
  const existing = new Set(accounts.map((account) => account.id))
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = `chatgpt_${randomUUID().slice(0, 8)}`
    if (!existing.has(candidate)) return candidate
  }
  return `chatgpt_${randomUUID()}`
}

function normalizeAccountsFile(accounts: ChatGPTAccountRecord[], activeId?: string): ChatGPTAccountsFile {
  const valid = accounts.filter((account) => account.id && sanitizeSession(account.session))
  const active = activeId && valid.some((account) => account.id === activeId) ? activeId : valid[valid.length - 1]?.id
  return { version: 1, ...(active ? { activeId: active } : {}), accounts: valid }
}

function readLegacySession(): ChatGPTSession | undefined {
  try {
    return sanitizeSession(JSON.parse(fs.readFileSync(legacySessionLocation(), "utf8")))
  } catch {
    return undefined
  }
}

function readAccounts(): ChatGPTAccountsFile {
  const file = accountsLocation()
  if (fs.existsSync(file)) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { version: 1, accounts: [] }
      const accounts: ChatGPTAccountRecord[] = []
      const seen = new Set<string>()
      if (Array.isArray(raw.accounts)) {
        for (const value of raw.accounts) {
          if (!value || typeof value !== "object" || Array.isArray(value)) continue
          const item = value as Record<string, unknown>
          const session = sanitizeSession(item.session)
          if (!session) continue
          let id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `chatgpt_${randomUUID().slice(0, 8)}`
          if (seen.has(id)) id = `chatgpt_${randomUUID().slice(0, 8)}`
          seen.add(id)
          const updatedAt = typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) ? item.updatedAt : 0
          const createdAt = typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : updatedAt
          accounts.push({
            id,
            label: cleanLabel(item.label) || `OpenAI${accounts.length ? ` ${accounts.length + 1}` : ""}`,
            session,
            createdAt,
            updatedAt,
          })
        }
      }
      return normalizeAccountsFile(accounts, typeof raw.activeId === "string" ? raw.activeId : undefined)
    } catch {
      return { version: 1, accounts: [] }
    }
  }

  // Migration transparente depuis l'ancien fichier mono-compte.
  const legacyFile = legacySessionLocation()
  if (fs.existsSync(legacyFile)) {
    const session = readLegacySession()
    if (session) {
      let updatedAt = Date.now()
      try { updatedAt = Math.floor(fs.statSync(legacyFile).mtimeMs) || updatedAt } catch { /* keep fallback */ }
      return {
        version: 1,
        activeId: "default",
        accounts: [{ id: "default", label: "OpenAI", session, createdAt: updatedAt, updatedAt }],
      }
    }
  }
  return { version: 1, accounts: [] }
}

function writeAccounts(file: ChatGPTAccountsFile): void {
  const normalized = normalizeAccountsFile(file.accounts, file.activeId)
  const location = accountsLocation()
  const legacy = legacySessionLocation()
  if (!normalized.accounts.length) {
    for (const target of [location, legacy]) {
      if (fs.existsSync(target)) fs.unlinkSync(target)
    }
    return
  }
  atomicWrite(location, JSON.stringify(normalized, null, 2))
  if (fs.existsSync(legacy)) fs.unlinkSync(legacy)
}

function activeAccount(accounts: ChatGPTAccountsFile): ChatGPTAccountRecord | undefined {
  return accounts.accounts.find((account) => account.id === accounts.activeId) ?? accounts.accounts[0]
}

function writeAccountSession(session: ChatGPTSession, options: ChatGPTLoginOptions): void {
  const file = readAccounts()
  const now = Date.now()
  const existing = session.subject
    ? file.accounts.find((account) => account.session.subject && account.session.subject === session.subject)
    : undefined
  let record: ChatGPTAccountRecord
  if (existing) {
    existing.session = session
    existing.updatedAt = now
    if (cleanLabel(options.label)) existing.label = nextAccountLabel(cleanLabel(options.label), file.accounts, existing.id)
    record = existing
  } else {
    record = {
      id: uniqueAccountId(file.accounts),
      label: nextAccountLabel(options.label ?? "OpenAI", file.accounts),
      session,
      createdAt: now,
      updatedAt: now,
    }
    file.accounts.push(record)
  }
  if (options.activate !== false || !file.activeId) file.activeId = record.id
  writeAccounts(file)
}

function updateAccountSession(accountId: string, session: ChatGPTSession): boolean {
  const file = readAccounts()
  const existing = file.accounts.find((account) => account.id === accountId)
  if (!existing) return false
  existing.session = session
  existing.updatedAt = Date.now()
  writeAccounts(file)
  return true
}

function readRegistration(): { client_id: string; ext_agent_host_id: string } | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(registrationLocation(), "utf8")) as Record<string, unknown>
    if (typeof value.client_id !== "string" || !value.client_id || value.client_id === "dynamic_agent_client" || typeof value.ext_agent_host_id !== "string" || !value.ext_agent_host_id) return undefined
    return { client_id: value.client_id, ext_agent_host_id: value.ext_agent_host_id }
  } catch { return undefined }
}
function writeRegistration(registration: { client_id: string; ext_agent_host_id: string }) {
  atomicWrite(registrationLocation(), JSON.stringify(registration))
}

export function chatGPTStatus(): boolean {
  return readAccounts().accounts.length > 0
}

export function activeChatGPTAccountId(): string | undefined {
  return readAccounts().activeId
}

export function listChatGPTAccounts(): ChatGPTAccountInfo[] {
  const file = readAccounts()
  return file.accounts.map((account) => ({
    id: account.id,
    label: account.label,
    active: account.id === file.activeId,
    ...(account.session.email ? { email: account.session.email } : {}),
    expiresAt: account.session.expires_at,
    updatedAt: account.updatedAt,
  }))
}

export function setActiveChatGPTAccount(accountId: string): boolean {
  if (typeof accountId !== "string" || !accountId.trim()) return false
  const file = readAccounts()
  const target = file.accounts.find((account) => account.id === accountId.trim())
  if (!target) return false
  file.activeId = target.id
  writeAccounts(file)
  return true
}

export async function listChatGPTModels(accountId?: string): Promise<Array<{ id: string; name: string }>> {
  const response = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${await chatGPTAccessToken(accountId)}` } })
  if (!response.ok) throw new Error(`Catalogue ChatGPT refusé (HTTP ${response.status})`)
  const body = await response.json() as { models?: Array<{ slug?: string; display_name?: string; visibility?: string }> }
  return (body.models ?? []).filter(model => model.visibility === "list" && model.slug).map(model => ({ id: model.slug!, name: model.display_name ?? model.slug! }))
}

export function readChatGPTSession(accountId?: string): ChatGPTSession | undefined {
  const file = readAccounts()
  const record = accountId !== undefined
    ? file.accounts.find((account) => account.id === accountId)
    : activeAccount(file)
  if (!record) return undefined
  return { ...record.session, scopes: [...record.session.scopes] }
}

async function revokeSession(session: ChatGPTSession | undefined): Promise<boolean> {
  if (!session?.refresh_token || !session.client_id) return false
  try {
    const discovery = await fetch(`${AUTH}/.well-known/openid-configuration`)
    if (!discovery.ok) throw new Error(`OIDC discovery failed (${discovery.status})`)
    const config = await discovery.json() as { revocation_endpoint?: string }
    if (!config.revocation_endpoint) throw new Error("OIDC revocation endpoint missing")
    const response = await fetch(config.revocation_endpoint, { method:"POST", headers:{"content-type":"application/x-www-form-urlencoded"}, body:new URLSearchParams({ token:session.refresh_token, client_id:session.client_id, token_type_hint:"refresh_token" }) })
    return response.ok
  } catch {
    return false
  }
}

export async function logoutChatGPT(accountId?: string): Promise<{ success: boolean; remoteRevoked: boolean }> {
  const file = readAccounts()
  const target = accountId !== undefined
    ? file.accounts.find((account) => account.id === accountId)
    : activeAccount(file)
  if (accountId !== undefined && !target) return { success: false, remoteRevoked: false }

  if (!target) {
    // Aucune session finalisée : nettoyer un éventuel enregistrement SIWC en attente.
    const hadRegistration = fs.existsSync(registrationLocation())
    if (hadRegistration) fs.unlinkSync(registrationLocation())
    if (fs.existsSync(legacySessionLocation())) fs.unlinkSync(legacySessionLocation())
    if (fs.existsSync(accountsLocation())) fs.unlinkSync(accountsLocation())
    return { success: hadRegistration, remoteRevoked: false }
  }

  const remoteRevoked = await revokeSession(target.session)
  const remaining = file.accounts.filter((account) => account.id !== target.id)
  const nextActive = file.activeId === target.id
    ? remaining[remaining.length - 1]?.id
    : file.activeId
  writeAccounts({ version: 1, activeId: nextActive, accounts: remaining })
  if (!remaining.length) {
    if (fs.existsSync(registrationLocation())) fs.unlinkSync(registrationLocation())
    if (fs.existsSync(legacySessionLocation())) fs.unlinkSync(legacySessionLocation())
  }
  return { success: true, remoteRevoked }
}

const b64url = (b: Buffer) => b.toString("base64url")
export function resolveOAuthClientId(requested: string, callbackIds: string[], reauth: boolean): string {
  if (callbackIds.length > 1) throw new Error("Paramètres OAuth ambigus")
  const clientId = callbackIds[0] ?? requested
  if (!clientId || clientId === "dynamic_agent_client") throw new Error("Callback sans client_id enregistré")
  if (reauth && callbackIds.length && clientId !== requested) throw new Error("client_id OAuth incohérent")
  return clientId
}

export function buildChatGPTAuthorizeURL(input: {
  clientId: string; agentName: string; host: string; redirect: string; state: string; nonce: string;
  challenge: string; idTokenHint?: string
}): URL {
  const url = new URL(`${AUTH}/api/accounts/authorize`)
  const params: Record<string, string> = {
    client_id: input.clientId,
    ext_agent_host_id: input.host,
    response_type: "code",
    redirect_uri: input.redirect,
    scope: scopes.join(" "),
    resource: API,
    state: input.state,
    nonce: input.nonce,
    code_challenge_method: "S256",
    code_challenge: input.challenge,
  }
  // SIWC accepts agent_name_hint only for dynamic first-time registration.
  if (input.clientId === "dynamic_agent_client") params.agent_name_hint = input.agentName
  if (input.idTokenHint) params.id_token_hint = input.idTokenHint
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url
}

export function oauthResponseDiagnostics(body: string): { code?: string; description?: string; requestId?: string } {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>
    const error = parsed.error && typeof parsed.error === "object" ? parsed.error as Record<string, unknown> : undefined
    const code = typeof parsed.error === "string" ? parsed.error : error?.code
    const description = error?.error_description ?? error?.message ?? parsed.error_description
    const requestId = parsed.request_id ?? parsed.requestId ?? error?.request_id
    return {
      code: typeof code === "string" && /^[a-zA-Z0-9_.-]{1,80}$/.test(code) ? code : undefined,
      description: typeof description === "string" ? description.replace(/[\r\n\t]+/g, " ").slice(0, 180) : undefined,
      requestId: typeof requestId === "string" && /^[a-zA-Z0-9_.-]{1,100}$/.test(requestId) ? requestId : undefined,
    }
  } catch {
    return {}
  }
}

export async function validateIdToken(token: string, clientId: string, nonce: string) {
  const parts = token.split("."); if (parts.length !== 3) throw new Error("ID token invalide")
  const header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString()) as { kid?: string; alg?: string }
  const claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString()) as Record<string, unknown>
  const jwks = await fetch(`${AUTH}/.well-known/jwks.json`).then(r => r.json()) as { keys: Array<Record<string, unknown>> }
  const jwk = jwks.keys.find(k => k.kid === header.kid); if (!jwk || header.alg !== "RS256") throw new Error("Signature ID token non reconnue")
  const key = createPublicKey({ key: jwk as JsonWebKey, format: "jwk" })
  const verifier = createVerify("RSA-SHA256"); verifier.update(`${parts[0]}.${parts[1]}`); verifier.end()
  if (!verifier.verify(key, Buffer.from(parts[2]!, "base64url"))) throw new Error("Signature ID token invalide")
  const audience = claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.includes(clientId))
  const azpValid = !Array.isArray(claims.aud) || claims.aud.length === 1 || claims.azp === clientId
  if (claims.iss !== AUTH || !audience || !azpValid || (claims.azp !== undefined && claims.azp !== clientId) || claims.nonce !== nonce || typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= Date.now()/1000 || typeof claims.sub !== "string" || !claims.sub) throw new Error("Claims ID token invalides")
  return claims
}

export async function loginChatGPT(agentName = "2.0-CODE", options: ChatGPTLoginOptions = {}): Promise<void> {
  const previous = readChatGPTSession()
  const registration = readRegistration()
  const hostFile = path.join(path.dirname(accountsLocation()), "chatgpt-host-id")
  fs.mkdirSync(path.dirname(hostFile), { recursive: true })
  let host = fs.existsSync(hostFile) ? fs.readFileSync(hostFile, "utf8").trim() : `urn:uuid:${randomUUID()}`
  if (!host) host = `urn:uuid:${randomUUID()}`
  if (!fs.existsSync(hostFile)) { fs.writeFileSync(hostFile, host, { mode: 0o600 }); if (process.platform !== "win32") fs.chmodSync(hostFile, 0o600) }
  const state = b64url(randomBytes(32)), nonce = b64url(randomBytes(32)), verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash("sha256").update(verifier).digest())
  const server = http.createServer(); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Callback OAuth indisponible")
  const redirect = `http://127.0.0.1:${address.port}/auth/callback`
  const requestedClientId = previous?.client_id ?? registration?.client_id ?? "dynamic_agent_client"
  const url = buildChatGPTAuthorizeURL({
    clientId: requestedClientId, agentName, host, redirect, state, nonce, challenge,
    // Pour ajouter un autre compte, ne pas pré-sélectionner le compte actif.
    idTokenHint: options.addAccount ? undefined : previous?.id_token,
  })
  showOAuthLink("ChatGPT", safeOAuthFallbackUrl(url.toString()))
  const callback = new Promise<URL>((resolve,reject) => { server.on("request", (req,res) => { const u = new URL(req.url ?? "/", redirect); if (u.pathname !== "/auth/callback") { res.writeHead(404).end(); return }; res.writeHead(200,{"content-type":"text/plain; charset=utf-8"}).end("Retour reçu. La finalisation continue dans 2.0 CODE ; fermez cette fenêtre après la confirmation dans l’application."); resolve(u) }); server.on("error", reject) })
  try {
    const child = process.platform === "win32"
      ? spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url.toString()], { detached: true, stdio: "ignore" })
      : spawn(process.platform === "darwin" ? "open" : "xdg-open", [url.toString()], { detached: true, stdio: "ignore" })
    child.once("error", () => process.stderr.write("Impossible d’ouvrir automatiquement le navigateur ; utilisez le lien affiché ci-dessus.\n"))
    child.unref()
  } catch {
    process.stderr.write("Impossible d’ouvrir automatiquement le navigateur ; utilisez le lien affiché ci-dessus.\n")
  }
  try {
    const cb = await callback; if (cb.searchParams.getAll("state").length !== 1 || cb.searchParams.get("state") !== state) throw new Error("État OAuth incorrect")
    if (cb.searchParams.has("error")) throw new Error(`Autorisation refusée (${cb.searchParams.get("error")})`)
    const code = cb.searchParams.get("code"), callbackClientIds = cb.searchParams.getAll("client_id")
    if (cb.searchParams.getAll("code").length !== 1) throw new Error("Paramètres OAuth ambigus")
    const clientId = resolveOAuthClientId(requestedClientId, callbackClientIds, requestedClientId !== "dynamic_agent_client")
    if (!code) throw new Error("Callback sans code ou client_id enregistré")
    // Keep the issued SIWC registration across a transient/invalid_grant code
    // exchange so the next authorization uses the same client_id.
    writeRegistration({ client_id: clientId, ext_agent_host_id: host })
    const response = await fetch(`${AUTH}/api/accounts/oauth/token`, { method:"POST", headers:{"content-type":"application/x-www-form-urlencoded"}, body:new URLSearchParams({ grant_type:"authorization_code", client_id:clientId, code, code_verifier:verifier, redirect_uri:redirect, resource:API }) })
    if (!response.ok) {
      const diagnostic = oauthResponseDiagnostics(await response.text())
      const details = [diagnostic.code, diagnostic.description, diagnostic.requestId ? `requête ${diagnostic.requestId}` : undefined].filter(Boolean).join(" · ")
      throw new Error(`Échange OAuth refusé (HTTP ${response.status}${details ? `, ${details}` : ""})`)
    }
    const token = await response.json() as { access_token:string; refresh_token:string; id_token:string; expires_in:number; scope:string }
    const granted = (token.scope ?? "").split(/\s+/).filter(Boolean); if (!granted.includes("chatgpt.tokens.use.direct") || !granted.includes("openid")) throw new Error("L’autorisation ChatGPT plan-usage manque")
    const claims = await validateIdToken(token.id_token, clientId, nonce)
    writeAccountSession({
      client_id: clientId,
      ext_agent_host_id: host,
      subject: String(claims.sub),
      ...(typeof claims.email === "string" ? { email: claims.email } : {}),
      id_token: token.id_token,
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expires_at: Date.now() + token.expires_in * 1000,
      scopes: granted,
    }, options)
  } finally { server.close() }
}

const refreshing = new Map<string, Promise<string>>()
export async function chatGPTAccessToken(accountId?: string): Promise<string> {
  const file = readAccounts()
  const id = accountId ?? file.activeId
  const record = id ? file.accounts.find((account) => account.id === id) : undefined
  if (!record) throw new Error("Exécutez `2code auth login chatgpt` d’abord")
  const s = record.session
  if (s.expires_at > Date.now() + 60_000) return s.access_token
  const pending = refreshing.get(record.id)
  if (pending) return pending
  const task = (async () => {
    const response = await fetch(`${AUTH}/api/accounts/oauth/token`, { method:"POST", headers:{"content-type":"application/x-www-form-urlencoded"}, body:new URLSearchParams({grant_type:"refresh_token",client_id:s.client_id,refresh_token:s.refresh_token,resource:API}) })
    if (!response.ok) throw new Error(`Renouvellement OAuth refusé (HTTP ${response.status})`)
    const token = await response.json() as { access_token?:string; refresh_token?:string; id_token?:string; expires_in?:number; scope?:string }
    if (!token.access_token || typeof token.expires_in !== "number" || !Number.isFinite(token.expires_in) || token.expires_in <= 0) throw new Error("Réponse de renouvellement OAuth invalide")
    const granted = token.scope?.split(/\s+/).filter(Boolean) ?? s.scopes
    if (!granted.includes("chatgpt.tokens.use.direct")) throw new Error("Scope ChatGPT plan-usage absent après renouvellement")
    const updated: ChatGPTSession = {
      ...s,
      access_token: token.access_token,
      refresh_token: token.refresh_token || s.refresh_token,
      id_token: token.id_token ?? s.id_token,
      expires_at: Date.now() + token.expires_in * 1000,
      scopes: granted,
    }
    updateAccountSession(record.id, updated)
    return updated.access_token
  })().finally(() => { refreshing.delete(record.id) })
  refreshing.set(record.id, task)
  return task
}

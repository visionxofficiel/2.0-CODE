import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import type { ProviderModel } from "@twocode/schema"
import { showOAuthLink } from "./oauth-link"

// Faits officiels (vérifiés le 28/12/2026) :
// - https://cyberneurova.com/docs/oauth (trois modes : clé API, clé harness, OAuth identité)
// - https://cyberneurova.com/docs/sign-in (OAuth 2.0 Authorization Code + PKCE S256)
// - https://openroute.cyberneurova.com/docs (OpenRoute, base https://openroute.cyberneurova.com/v1)
// - https://cyberneurova.com/api/ (endpoints /v1/chat/completions et /v1/models)

export const CYBERNEUROVA_PROVIDER_API = "cyberneurova"
export const CYBERNEUROVA_PROVIDER_PLAN = "cyberneurova-plan"
export const CYBERNEUROVA_ACCOUNT_PROVIDER = "cyberneurova-account"

export const CYBERNEUROVA_OPENROUTE_BASE_URL = "https://openroute.cyberneurova.com/v1"
export const CYBERNEUROVA_HARNESS_BASE_URL = "https://chat.cyberneurova.ai/api/oauth/v1"
export const CYBERNEUROVA_DEFAULT_MODEL = "cyberneurova/glm5.3"

export const CYBERNEUROVA_FALLBACK_MODELS: ProviderModel[] = [
  { id: "cyberneurova/glm5.3", name: "GLM-5.3", contextWindow: 256_000 },
  { id: "cyberneurova/kimi-k3.1", name: "Kimi K3.1", contextWindow: 256_000 },
  { id: "cyberneurova/qwen3.8-flash", name: "Qwen3.8 Flash", contextWindow: 256_000 },
  { id: "cyberneurova/qwen3.8-lite", name: "Qwen3.8 Lite", contextWindow: 120_000 },
]

export const CYBERNEUROVA_OAUTH_ENDPOINTS = {
  authorize: "https://chat.cyberneurova.ai/oauth/authorize",
  token: "https://chat.cyberneurova.ai/api/oauth/token",
  userinfo: "https://chat.cyberneurova.ai/api/oauth/userinfo",
  revoke: "https://chat.cyberneurova.ai/api/oauth/revoke",
} as const

export const CYBERNEUROVA_OAUTH_SCOPE = "profile email"

export const CYBERNEUROVA_ACCOUNT_NOTE =
  "Le compte OAuth CyberNeurova sert uniquement à l’identité (nom, e-mail, sub). Il ne donne pas accès aux modèles, au plan, aux chats ni à la facturation : une clé API OpenRoute (`2code auth login cyberneurova`) ou une clé harness (`2code auth login cyberneurova-plan`) est requise pour utiliser les modèles."

export const CYBERNEUROVA_CLIENT_ID_HELP =
  "Client ID CyberNeurova manquant. Créez une application dans le chat CyberNeurova : Settings → Developer → New App (https://chat.cyberneurova.ai/settings), enregistrez le redirect http://127.0.0.1/callback (tout port libre fonctionne, pas de client_secret embarqué nécessaire), puis définissez CYBERNEUROVA_CLIENT_ID (et éventuellement CYBERNEUROVA_CLIENT_SECRET pour le renouvellement silencieux) avant de relancer la connexion."

export class CyberNeurovaAuthError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = "CyberNeurovaAuthError"
    this.code = code
  }
}

function dataHome(): string {
  return process.env.TWOCODE_HOME ? path.resolve(process.env.TWOCODE_HOME) : path.join(os.homedir(), ".2code")
}

export function cyberNeurovaAccountPath(): string {
  return path.join(dataHome(), "cyberneurova-account.json")
}

function writeJsonPrivate(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 })
    if (process.platform !== "win32") fs.chmodSync(tmp, 0o600)
    fs.renameSync(tmp, file)
    if (process.platform !== "win32") fs.chmodSync(file, 0o600)
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  }
}

function cleanText(value: unknown, max = 180): string | undefined {
  if (typeof value !== "string") return undefined
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim()
  return cleaned ? cleaned.slice(0, max) : undefined
}

function safeOAuthError(text: string): { error?: string; description?: string } {
  try {
    const parsed = JSON.parse(text) as { error?: unknown; error_description?: unknown }
    return {
      error: cleanText(parsed.error, 80),
      description: cleanText(parsed.error_description, 180),
    }
  } catch {
    return {}
  }
}

function extractErrorCode(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const error = parsed.error
    if (error && typeof error === "object" && !Array.isArray(error)) {
      const inner = error as Record<string, unknown>
      return cleanText(inner.type, 80) ?? cleanText(inner.code, 80)
    }
    return cleanText(parsed.type, 80) ?? cleanText(parsed.code, 80)
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Configuration OAuth (jamais de client_id/client_secret inventés)
// ---------------------------------------------------------------------------

export interface CyberNeurovaOAuthClientConfig {
  clientId?: string
  clientSecret?: string
}

export function readCyberNeurovaOAuthConfig(env: Record<string, string | undefined> = process.env): CyberNeurovaOAuthClientConfig {
  const clientId = typeof env.CYBERNEUROVA_CLIENT_ID === "string" ? env.CYBERNEUROVA_CLIENT_ID.trim() : ""
  const clientSecret = typeof env.CYBERNEUROVA_CLIENT_SECRET === "string" ? env.CYBERNEUROVA_CLIENT_SECRET.trim() : ""
  return {
    ...(clientId ? { clientId } : {}),
    ...(clientSecret ? { clientSecret } : {}),
  }
}

// ---------------------------------------------------------------------------
// PKCE + state + URL d'autorisation
// ---------------------------------------------------------------------------

export interface CyberNeurovaPkce {
  verifier: string
  challenge: string
  method: "S256"
}

export function cyberNeurovaChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url")
}

export function createCyberNeurovaPkce(): CyberNeurovaPkce {
  // 32 octets aléatoires => 43 caractères base64url, dans la plage 43–128 exigée par la doc.
  const verifier = randomBytes(32).toString("base64url")
  return { verifier, challenge: cyberNeurovaChallenge(verifier), method: "S256" }
}

export function createCyberNeurovaState(): string {
  // La doc recommande au moins 16 octets aléatoires ; on en génère 32.
  return randomBytes(32).toString("base64url")
}

export interface BuildCyberNeurovaAuthorizeUrlInput {
  clientId: string
  redirectUri: string
  state: string
  codeChallenge: string
  scope?: string
  authorizeUrl?: string
}

export function buildCyberNeurovaAuthorizeUrl(input: BuildCyberNeurovaAuthorizeUrlInput): URL {
  const clientId = input.clientId.trim()
  if (!clientId) throw new CyberNeurovaAuthError("missing_client_id", CYBERNEUROVA_CLIENT_ID_HELP)
  if (!input.redirectUri.trim()) throw new CyberNeurovaAuthError("missing_redirect", "redirect_uri manquant pour OAuth CyberNeurova.")
  if (!input.state.trim()) throw new CyberNeurovaAuthError("missing_state", "state manquant pour OAuth CyberNeurova.")
  if (!input.codeChallenge.trim()) throw new CyberNeurovaAuthError("missing_challenge", "code_challenge PKCE manquant pour OAuth CyberNeurova.")
  const url = new URL(input.authorizeUrl ?? CYBERNEUROVA_OAUTH_ENDPOINTS.authorize)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", clientId)
  url.searchParams.set("redirect_uri", input.redirectUri)
  url.searchParams.set("scope", input.scope ?? CYBERNEUROVA_OAUTH_SCOPE)
  url.searchParams.set("state", input.state)
  url.searchParams.set("code_challenge", input.codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  return url
}

// ---------------------------------------------------------------------------
// Dépendances injectables (fetch, navigateur, serveur loopback)
// ---------------------------------------------------------------------------

export type CyberNeurovaBrowserOpener = (authorizeUrl: string) => void | Promise<void>

export function defaultCyberNeurovaBrowserOpener(url: string): Promise<void> {
  if (process.env.TWOCODE_NO_BROWSER === "1" || process.env.CI === "true") {
    return Promise.reject(
      new CyberNeurovaAuthError(
        "browser_unavailable",
        "Ouverture du navigateur désactivée (CI/TWOCODE_NO_BROWSER). Relancez la connexion dans une session avec navigateur.",
      ),
    )
  }
  return new Promise<void>((resolve, reject) => {
    let child: ReturnType<typeof spawn>
    if (process.platform === "win32") {
      // Pas de `cmd /c start` : les `&` de l'URL d'autorisation seraient interprétés par cmd.
      child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" })
    } else if (process.platform === "darwin") {
      child = spawn("open", [url], { detached: true, stdio: "ignore" })
    } else {
      child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" })
    }
    child.once("error", (error) => {
      reject(new CyberNeurovaAuthError("browser_unavailable", `Impossible d’ouvrir le navigateur : ${error.message}`))
    })
    child.once("spawn", () => {
      child.unref()
      resolve()
    })
  })
}

export interface CyberNeurovaLoopbackServer {
  port: number
  stop: () => void | Promise<void>
}

export type CyberNeurovaLoopbackFactory = (
  handler: (request: Request) => Response | Promise<Response>,
) => CyberNeurovaLoopbackServer | Promise<CyberNeurovaLoopbackServer>

export const defaultCyberNeurovaLoopbackFactory: CyberNeurovaLoopbackFactory = (handler) => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handler })
  const port = server.port
  if (!port) {
    server.stop(true)
    throw new CyberNeurovaAuthError("loopback_unavailable", "Impossible d’ouvrir le serveur local de retour OAuth.")
  }
  return { port, stop: () => { server.stop(true) } }
}

export interface CyberNeurovaEndpoints {
  authorize: string
  token: string
  userinfo: string
  revoke: string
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

function describeNetworkError(error: unknown, timeoutMs: number): string {
  const name = error && typeof error === "object" ? (error as { name?: unknown }).name : undefined
  if (name === "AbortError" || name === "TimeoutError") return `délai dépassé (${timeoutMs} ms)`
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/[\r\n]+/g, " ").slice(0, 200)
}

function basicAuthHeader(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString("base64")}`
}

// ---------------------------------------------------------------------------
// Identité + stockage local (fichier dédié, jamais dans la base de sessions)
// ---------------------------------------------------------------------------

export interface CyberNeurovaIdentity {
  sub: string
  name?: string
  picture?: string
  email?: string
  email_verified?: boolean
}

export interface CyberNeurovaAccountSession {
  client_id: string
  access_token: string
  refresh_token?: string
  token_type?: string
  scope?: string
  expires_at: number
  identity: CyberNeurovaIdentity
  updated_at: number
}

export interface CyberNeurovaAccountStatus {
  connected: boolean
  identity?: CyberNeurovaIdentity
  expiresAt?: number
  expired: boolean
  canRefresh: boolean
  clientIdConfigured: boolean
  modelsAccess: false
  note: string
}

function sanitizeIdentity(value: unknown): CyberNeurovaIdentity | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const sub = cleanText(raw.sub, 256)
  if (!sub) return undefined
  const name = cleanText(raw.name, 200)
  const email = cleanText(raw.email, 320)
  const picture = cleanText(raw.picture, 2048)
  return {
    sub,
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
    ...(picture ? { picture } : {}),
    ...(typeof raw.email_verified === "boolean" ? { email_verified: raw.email_verified } : {}),
  }
}

function readAccountSession(storagePath: string): CyberNeurovaAccountSession | undefined {
  try {
    if (!fs.existsSync(storagePath)) return undefined
    const parsed = JSON.parse(fs.readFileSync(storagePath, "utf8")) as Record<string, unknown>
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
    if (typeof parsed.access_token !== "string" || !parsed.access_token) return undefined
    if (typeof parsed.expires_at !== "number" || !Number.isFinite(parsed.expires_at)) return undefined
    const identity = sanitizeIdentity(parsed.identity)
    if (!identity) return undefined
    return {
      client_id: typeof parsed.client_id === "string" ? parsed.client_id : "",
      access_token: parsed.access_token,
      ...(typeof parsed.refresh_token === "string" && parsed.refresh_token ? { refresh_token: parsed.refresh_token } : {}),
      ...(typeof parsed.token_type === "string" ? { token_type: parsed.token_type } : {}),
      ...(typeof parsed.scope === "string" ? { scope: parsed.scope } : {}),
      expires_at: parsed.expires_at,
      identity,
      updated_at: typeof parsed.updated_at === "number" && Number.isFinite(parsed.updated_at) ? parsed.updated_at : 0,
    }
  } catch {
    return undefined
  }
}

function buildAccountStatus(
  session: CyberNeurovaAccountSession | undefined,
  options: { now: number; env: Record<string, string | undefined>; clientSecret?: string },
): CyberNeurovaAccountStatus {
  const envCfg = readCyberNeurovaOAuthConfig(options.env)
  const secretConfigured = Boolean((options.clientSecret ?? envCfg.clientSecret ?? "").trim())
  if (!session) {
    return {
      connected: false,
      expired: false,
      canRefresh: false,
      clientIdConfigured: Boolean(envCfg.clientId),
      modelsAccess: false,
      note: CYBERNEUROVA_ACCOUNT_NOTE,
    }
  }
  return {
    connected: true,
    identity: { ...session.identity },
    expiresAt: session.expires_at,
    expired: options.now >= session.expires_at,
    canRefresh: Boolean(session.refresh_token) && secretConfigured,
    clientIdConfigured: Boolean(envCfg.clientId || session.client_id),
    modelsAccess: false,
    note: CYBERNEUROVA_ACCOUNT_NOTE,
  }
}

export function cyberNeurovaAccountStatus(options: {
  storagePath?: string
  now?: number
  env?: Record<string, string | undefined>
} = {}): CyberNeurovaAccountStatus {
  const storagePath = options.storagePath ?? cyberNeurovaAccountPath()
  const env = options.env ?? process.env
  return buildAccountStatus(readAccountSession(storagePath), {
    now: options.now ?? Date.now(),
    env,
  })
}

function publicStatus(
  session: CyberNeurovaAccountSession | undefined,
  options: { now: number; env: Record<string, string | undefined>; clientSecret?: string },
): CyberNeurovaAccountStatus {
  return buildAccountStatus(session, options)
}

// ---------------------------------------------------------------------------
// Échange de code / refresh / userinfo / revoke
// ---------------------------------------------------------------------------

interface CyberNeurovaTokenResponse {
  access_token: string
  token_type?: string
  expires_in: number
  refresh_token?: string
  scope?: string
}

async function requestCyberNeurovaToken(params: {
  endpoints: CyberNeurovaEndpoints
  fetchImpl: typeof fetch
  timeoutMs: number
  grantType: "authorization_code" | "refresh_token"
  clientId: string
  clientSecret?: string
  code?: string
  codeVerifier?: string
  redirectUri?: string
  refreshToken?: string
}): Promise<CyberNeurovaTokenResponse> {
  const label = params.grantType === "authorization_code" ? "Échange OAuth CyberNeurova" : "Renouvellement OAuth CyberNeurova"
  const body = new URLSearchParams({ grant_type: params.grantType })
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  }
  // La doc impose client_secret_basic OU client_secret_post, jamais les deux.
  // Sans secret (CLI/desktop), le client_id est envoyé dans le corps avec PKCE S256.
  if (params.clientSecret) {
    headers.Authorization = basicAuthHeader(params.clientId, params.clientSecret)
  } else {
    body.set("client_id", params.clientId)
  }
  if (params.grantType === "authorization_code") {
    body.set("code", params.code ?? "")
    body.set("redirect_uri", params.redirectUri ?? "")
    body.set("code_verifier", params.codeVerifier ?? "")
  } else {
    body.set("refresh_token", params.refreshToken ?? "")
  }

  let response: Response
  try {
    response = await fetchWithTimeout(
      params.fetchImpl,
      params.endpoints.token,
      { method: "POST", headers, body: body.toString() },
      params.timeoutMs,
    )
  } catch (error) {
    throw new CyberNeurovaAuthError(
      "network_error",
      `Impossible de joindre le service d’authentification CyberNeurova : ${describeNetworkError(error, params.timeoutMs)}.`,
    )
  }
  if (!response.ok) {
    const info = safeOAuthError(await response.text().catch(() => ""))
    if (response.status === 400 && info.error === "invalid_grant") {
      const detail = params.grantType === "authorization_code"
        ? "code d’autorisation expiré, déjà utilisé ou invalide"
        : "session expirée ou révoquée"
      throw new CyberNeurovaAuthError(
        "invalid_grant",
        `${label} refusé (HTTP 400, invalid_grant : ${detail}). Relancez \`2code auth login cyberneurova-account\`.`,
      )
    }
    if (response.status === 401) {
      throw new CyberNeurovaAuthError(
        "invalid_client",
        `${label} refusé (HTTP 401${info.error ? `, ${info.error}` : ""}) : vérifiez CYBERNEUROVA_CLIENT_ID${params.clientSecret ? "/CYBERNEUROVA_CLIENT_SECRET" : " (et le client_secret si l’application en exige un)"}.`,
      )
    }
    if (response.status === 429) {
      throw new CyberNeurovaAuthError(
        "rate_limited",
        `${label} temporairement limité (HTTP 429) : réessayez plus tard sans relancer en boucle.`,
      )
    }
    const details = [info.error, info.description].filter(Boolean).join(" · ")
    throw new CyberNeurovaAuthError("token_error", `${label} refusé (HTTP ${response.status}${details ? `, ${details}` : ""}).`)
  }
  const data = await response.json().catch(() => undefined) as Record<string, unknown> | undefined
  if (
    !data ||
    typeof data.access_token !== "string" ||
    !data.access_token ||
    typeof data.expires_in !== "number" ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 0
  ) {
    throw new CyberNeurovaAuthError("invalid_token_response", "Réponse de jeton CyberNeurova invalide.")
  }
  return {
    access_token: data.access_token,
    expires_in: data.expires_in,
    ...(typeof data.token_type === "string" ? { token_type: data.token_type } : {}),
    ...(typeof data.refresh_token === "string" && data.refresh_token ? { refresh_token: data.refresh_token } : {}),
    ...(typeof data.scope === "string" ? { scope: data.scope } : {}),
  }
}

async function fetchCyberNeurovaIdentity(params: {
  endpoints: CyberNeurovaEndpoints
  fetchImpl: typeof fetch
  timeoutMs: number
  accessToken: string
}): Promise<CyberNeurovaIdentity> {
  let response: Response
  try {
    response = await fetchWithTimeout(
      params.fetchImpl,
      params.endpoints.userinfo,
      { method: "GET", headers: { Authorization: `Bearer ${params.accessToken}`, Accept: "application/json" } },
      params.timeoutMs,
    )
  } catch (error) {
    throw new CyberNeurovaAuthError(
      "network_error",
      `Impossible de lire le profil CyberNeurova : ${describeNetworkError(error, params.timeoutMs)}.`,
    )
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new CyberNeurovaAuthError(
        "userinfo_refused",
        `Profil CyberNeurova refusé (HTTP ${response.status}) : compte suspendu, e-mail non vérifié ou jeton invalide.`,
      )
    }
    throw new CyberNeurovaAuthError("userinfo_error", `Profil CyberNeurova indisponible (HTTP ${response.status}).`)
  }
  const data = await response.json().catch(() => undefined)
  const identity = sanitizeIdentity(data)
  if (!identity) {
    throw new CyberNeurovaAuthError("invalid_userinfo", "Profil CyberNeurova invalide (identifiant sub manquant).")
  }
  return identity
}

// ---------------------------------------------------------------------------
// Connexion compte OAuth (Authorization Code + PKCE S256, loopback)
// ---------------------------------------------------------------------------

export interface CyberNeurovaLoginOptions {
  clientId?: string
  clientSecret?: string
  endpoints?: Partial<CyberNeurovaEndpoints>
  fetchImpl?: typeof fetch
  openBrowser?: CyberNeurovaBrowserOpener
  createServer?: CyberNeurovaLoopbackFactory
  storagePath?: string
  timeoutMs?: number
  requestTimeoutMs?: number
  now?: () => number
  env?: Record<string, string | undefined>
  /** Reçoit le lien d'autorisation au lieu de l'écrire directement sur stdout (utile en TUI). */
  onOAuthLink?: (url: string) => void
  /** Reçoit l'échec d'ouverture du navigateur au lieu de l'écrire sur stderr (utile en TUI). */
  onBrowserError?: (error: Error) => void
}

const CALLBACK_HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
}

function callbackPage(title: string, message: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${message}</p></body></html>`,
    { status, headers: CALLBACK_HTML_HEADERS },
  )
}

export async function loginCyberNeurovaAccount(options: CyberNeurovaLoginOptions = {}): Promise<CyberNeurovaAccountStatus> {
  const env = options.env ?? process.env
  const envConfig = readCyberNeurovaOAuthConfig(env)
  const clientId = (options.clientId ?? envConfig.clientId ?? "").trim()
  if (!clientId) throw new CyberNeurovaAuthError("missing_client_id", CYBERNEUROVA_CLIENT_ID_HELP)
  const clientSecret = (options.clientSecret ?? envConfig.clientSecret ?? "").trim() || undefined
  const endpoints: CyberNeurovaEndpoints = { ...CYBERNEUROVA_OAUTH_ENDPOINTS, ...(options.endpoints ?? {}) }
  const fetchImpl = options.fetchImpl ?? fetch
  const openBrowser = options.openBrowser ?? defaultCyberNeurovaBrowserOpener
  const createServer = options.createServer ?? defaultCyberNeurovaLoopbackFactory
  const now = options.now ?? (() => Date.now())
  const timeoutMs = options.timeoutMs ?? 300_000
  const requestTimeoutMs = options.requestTimeoutMs ?? 15_000
  const storagePath = options.storagePath ?? cyberNeurovaAccountPath()

  const pkce = createCyberNeurovaPkce()
  const state = createCyberNeurovaState()
  let settled = false
  let resolveCallback: ((value: URL) => void) | undefined
  let rejectCallback: ((error: Error) => void) | undefined
  const callbackPromise = new Promise<URL>((resolve, reject) => {
    resolveCallback = resolve
    rejectCallback = reject
  })
  // Évite une rejection non gérée si le timeout gagne avant le callback.
  void callbackPromise.catch(() => undefined)

  const handler = (request: Request): Response => {
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return new Response("Requête invalide", { status: 400 })
    }
    if (url.pathname !== "/callback") return new Response("Introuvable", { status: 404 })
    if (request.method !== "GET") return new Response("Méthode non autorisée", { status: 405 })
    if (settled) return new Response("Cette connexion a déjà été traitée.", { status: 409 })
    // Validation stricte du state avant toute réponse positive ou échange de code.
    const states = url.searchParams.getAll("state")
    if (states.length !== 1 || states[0] !== state) {
      settled = true
      rejectCallback?.(
        new CyberNeurovaAuthError(
          "invalid_state",
          "État OAuth CyberNeurova invalide ou absent : connexion refusée. Relancez `2code auth login cyberneurova-account`.",
        ),
      )
      return callbackPage(
        "Connexion refusée",
        "L’état de sécurité (state) est invalide ou absent. Retournez dans 2.0 CODE et relancez la connexion.",
        400,
      )
    }
    const error = url.searchParams.get("error")
    if (error) {
      settled = true
      const safeError = cleanText(error, 80) ?? "erreur"
      if (safeError === "access_denied") {
        rejectCallback?.(new CyberNeurovaAuthError("access_denied", "Connexion CyberNeurova annulée (access_denied)."))
      } else {
        rejectCallback?.(new CyberNeurovaAuthError("oauth_error", `Autorisation CyberNeurova refusée (${safeError}).`))
      }
      return callbackPage("Connexion annulée", "Vous pouvez fermer cet onglet et revenir dans 2.0 CODE.")
    }
    const codes = url.searchParams.getAll("code")
    if (codes.length !== 1 || !codes[0]) {
      settled = true
      rejectCallback?.(new CyberNeurovaAuthError("missing_code", "Callback CyberNeurova sans code d’autorisation."))
      return callbackPage("Connexion incomplète", "Code d’autorisation manquant. Retournez dans 2.0 CODE et relancez la connexion.", 400)
    }
    settled = true
    resolveCallback?.(url)
    return callbackPage("Connexion reçue", "Vous pouvez fermer cet onglet et revenir dans 2.0 CODE.")
  }

  let server: CyberNeurovaLoopbackServer | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    server = await createServer(handler)
    if (!server || !Number.isInteger(server.port) || server.port <= 0) {
      throw new CyberNeurovaAuthError("loopback_unavailable", "Serveur local de retour OAuth indisponible.")
    }
    const redirectUri = `http://127.0.0.1:${server.port}/callback`
    const authorizeUrl = buildCyberNeurovaAuthorizeUrl({
      clientId,
      redirectUri,
      state,
      codeChallenge: pkce.challenge,
      scope: CYBERNEUROVA_OAUTH_SCOPE,
      authorizeUrl: endpoints.authorize,
    })
    // Ne jamais journaliser l'URL complète (elle contient state et code_challenge) en dehors
    // du canal demandé par l'appelant : la TUI l'affiche dans sa propre modale.
    const authorizeUrlString = authorizeUrl.toString()
    if (options.onOAuthLink) options.onOAuthLink(authorizeUrlString)
    else showOAuthLink("CyberNeurova", authorizeUrlString)
    try {
      await openBrowser(authorizeUrlString)
    } catch (error) {
      const browserError = error instanceof Error ? error : new Error(String(error))
      if (options.onBrowserError) options.onBrowserError(browserError)
      else process.stderr.write("Impossible d’ouvrir automatiquement le navigateur ; utilisez le lien affiché ci-dessus.\n")
    }

    const callback = await Promise.race([
      callbackPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new CyberNeurovaAuthError(
              "timeout",
              `Délai d’attente de l’autorisation CyberNeurova dépassé (${Math.max(1, Math.round(timeoutMs / 1000))} s). Relancez la connexion.`,
            ),
          )
        }, timeoutMs)
      }),
    ])

    if (callback.searchParams.getAll("state").length !== 1 || callback.searchParams.get("state") !== state) {
      throw new CyberNeurovaAuthError("invalid_state", "État OAuth CyberNeurova invalide : connexion refusée.")
    }
    if (callback.searchParams.has("error")) {
      const safeError = cleanText(callback.searchParams.get("error"), 80) ?? "erreur"
      throw new CyberNeurovaAuthError("access_denied", `Connexion CyberNeurova annulée (${safeError}).`)
    }
    const codes = callback.searchParams.getAll("code")
    if (codes.length !== 1 || !codes[0]) {
      throw new CyberNeurovaAuthError("missing_code", "Callback CyberNeurova sans code d’autorisation.")
    }
    const code = codes[0]!

    const token = await requestCyberNeurovaToken({
      endpoints,
      fetchImpl,
      timeoutMs: requestTimeoutMs,
      grantType: "authorization_code",
      clientId,
      ...(clientSecret ? { clientSecret } : {}),
      code,
      codeVerifier: pkce.verifier,
      redirectUri,
    })
    const identity = await fetchCyberNeurovaIdentity({
      endpoints,
      fetchImpl,
      timeoutMs: requestTimeoutMs,
      accessToken: token.access_token,
    })
    const timestamp = now()
    const session: CyberNeurovaAccountSession = {
      client_id: clientId,
      access_token: token.access_token,
      // Sans client_secret, pas de refresh token : il faut refaire sign-in.
      ...(clientSecret && token.refresh_token ? { refresh_token: token.refresh_token } : {}),
      ...(token.token_type ? { token_type: token.token_type } : {}),
      ...(token.scope ? { scope: token.scope } : {}),
      expires_at: timestamp + token.expires_in * 1000,
      identity,
      updated_at: timestamp,
    }
    writeJsonPrivate(storagePath, session)
    return publicStatus(session, { now: timestamp, env, clientSecret })
  } finally {
    if (timer) clearTimeout(timer)
    if (server) {
      try {
        await server.stop()
      } catch {
        // Arrêt best-effort : ne masque pas l'erreur d'origine.
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Renouvellement (nécessite le client_secret) + déconnexion
// ---------------------------------------------------------------------------

export interface CyberNeurovaRefreshOptions {
  fetchImpl?: typeof fetch
  now?: () => number
  storagePath?: string
  env?: Record<string, string | undefined>
  endpoints?: Partial<CyberNeurovaEndpoints>
  clientId?: string
  clientSecret?: string
  requestTimeoutMs?: number
}

const refreshInFlight = new Map<string, Promise<CyberNeurovaAccountStatus>>()

export async function refreshCyberNeurovaAccount(options: CyberNeurovaRefreshOptions = {}): Promise<CyberNeurovaAccountStatus> {
  const storagePath = options.storagePath ?? cyberNeurovaAccountPath()
  const existing = refreshInFlight.get(storagePath)
  if (existing) return existing
  const run = (async (): Promise<CyberNeurovaAccountStatus> => {
    const env = options.env ?? process.env
    const envConfig = readCyberNeurovaOAuthConfig(env)
    const now = options.now ?? (() => Date.now())
    const session = readAccountSession(storagePath)
    if (!session) {
      throw new CyberNeurovaAuthError("not_connected", "Aucun compte CyberNeurova connecté. Lancez `2code auth login cyberneurova-account`.")
    }
    const clientId = (options.clientId ?? session.client_id ?? envConfig.clientId ?? "").trim()
    if (!clientId) throw new CyberNeurovaAuthError("missing_client_id", CYBERNEUROVA_CLIENT_ID_HELP)
    const clientSecret = (options.clientSecret ?? envConfig.clientSecret ?? "").trim()
    if (!clientSecret) {
      throw new CyberNeurovaAuthError(
        "refresh_requires_secret",
        "Renouvellement impossible sans CYBERNEUROVA_CLIENT_SECRET : relancez `2code auth login cyberneurova-account` pour vous reconnecter.",
      )
    }
    if (!session.refresh_token) {
      throw new CyberNeurovaAuthError(
        "refresh_unavailable",
        "Aucun refresh token enregistré (connexion sans client_secret) : relancez `2code auth login cyberneurova-account`.",
      )
    }
    const endpoints: CyberNeurovaEndpoints = { ...CYBERNEUROVA_OAUTH_ENDPOINTS, ...(options.endpoints ?? {}) }
    const token = await requestCyberNeurovaToken({
      endpoints,
      fetchImpl: options.fetchImpl ?? fetch,
      timeoutMs: options.requestTimeoutMs ?? 15_000,
      grantType: "refresh_token",
      clientId,
      clientSecret,
      refreshToken: session.refresh_token,
    })
    const timestamp = now()
    const updated: CyberNeurovaAccountSession = {
      ...session,
      client_id: clientId,
      access_token: token.access_token,
      // Le refresh token tourne à chaque usage : toujours conserver le nouveau.
      ...(token.refresh_token ?? session.refresh_token ? { refresh_token: token.refresh_token ?? session.refresh_token } : {}),
      ...(token.token_type ?? session.token_type ? { token_type: token.token_type ?? session.token_type } : {}),
      ...(token.scope ?? session.scope ? { scope: token.scope ?? session.scope } : {}),
      expires_at: timestamp + token.expires_in * 1000,
      updated_at: timestamp,
    }
    writeJsonPrivate(storagePath, updated)
    return publicStatus(updated, { now: timestamp, env, clientSecret })
  })().finally(() => {
    refreshInFlight.delete(storagePath)
  })
  refreshInFlight.set(storagePath, run)
  return run
}

export interface CyberNeurovaLogoutOptions {
  fetchImpl?: typeof fetch
  storagePath?: string
  env?: Record<string, string | undefined>
  endpoints?: Partial<CyberNeurovaEndpoints>
  clientId?: string
  clientSecret?: string
  requestTimeoutMs?: number
}

export interface CyberNeurovaLogoutResult {
  success: boolean
  remoteRevoked: boolean
}

export async function logoutCyberNeurovaAccount(options: CyberNeurovaLogoutOptions = {}): Promise<CyberNeurovaLogoutResult> {
  const storagePath = options.storagePath ?? cyberNeurovaAccountPath()
  const env = options.env ?? process.env
  const session = readAccountSession(storagePath)
  if (!session) {
    // Un fichier corrompu ou incomplet ne doit pas empêcher une déconnexion locale.
    if (!fs.existsSync(storagePath)) return { success: false, remoteRevoked: false }
    try {
      fs.unlinkSync(storagePath)
    } catch {
      throw new CyberNeurovaAuthError("delete_failed", "Impossible de supprimer la session CyberNeurova locale.")
    }
    return { success: true, remoteRevoked: false }
  }
  const envConfig = readCyberNeurovaOAuthConfig(env)
  const clientId = (options.clientId ?? session.client_id ?? envConfig.clientId ?? "").trim()
  const clientSecret = (options.clientSecret ?? envConfig.clientSecret ?? "").trim()
  const endpoints: CyberNeurovaEndpoints = { ...CYBERNEUROVA_OAUTH_ENDPOINTS, ...(options.endpoints ?? {}) }
  const token = session.refresh_token || session.access_token
  let remoteRevoked = false
  // La révocation distante exige client_id + client_secret (docs sign-in, erreurs 401 invalid_client).
  if (clientId && clientSecret && token) {
    try {
      const response = await fetchWithTimeout(
        options.fetchImpl ?? fetch,
        endpoints.revoke,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
            Authorization: basicAuthHeader(clientId, clientSecret),
          },
          body: new URLSearchParams({ token }).toString(),
        },
        options.requestTimeoutMs ?? 10_000,
      )
      remoteRevoked = response.ok
      await response.text().catch(() => "")
    } catch {
      remoteRevoked = false
    }
  }
  try {
    if (fs.existsSync(storagePath)) fs.unlinkSync(storagePath)
  } catch {
    throw new CyberNeurovaAuthError("delete_failed", "Impossible de supprimer la session CyberNeurova locale.")
  }
  return { success: true, remoteRevoked }
}

// ---------------------------------------------------------------------------
// Découverte dynamique des modèles (GET /v1/models) + cache court sans secret
// ---------------------------------------------------------------------------

export interface CyberNeurovaModelsResult {
  provider: string
  mode: CyberNeurovaMode
  models: ProviderModel[]
  source: "dynamic" | "fallback"
  cached: boolean
  fetchedAt: number
  error?: string
  message?: string
}

export type CyberNeurovaMode = "api" | "plan"

export interface CyberNeurovaDiscoveryOptions {
  baseURL?: string
  apiKey?: string
  mode?: CyberNeurovaMode
  provider?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
  cacheTtlMs?: number
  now?: () => number
  bypassCache?: boolean
}

interface ModelsCacheEntry {
  models: ProviderModel[]
  source: "dynamic" | "fallback"
  fetchedAt: number
  expiresAt: number
  error?: string
  message?: string
}

const DEFAULT_MODELS_CACHE_TTL_MS = 5 * 60_000
const FAILURE_MODELS_CACHE_TTL_MS = 30_000
const modelsCache = new Map<string, ModelsCacheEntry>()

export function clearCyberNeurovaModelsCache(): void {
  modelsCache.clear()
}

export function cyberNeurovaModelsCacheKey(baseURL: string, apiKey: string): string {
  // La clé n'est jamais stockée dans le cache : seul un condensé SHA-256 sert de discriminant.
  const digest = createHash("sha256").update(apiKey).digest("hex")
  return `${baseURL.replace(/\/+$/, "")}|${digest}`
}

const NON_TEXT_MODEL_ID = /(?:^|[/_.-])(image|images|embedding|embeddings|embed|whisper|tts|speech|audio|video|rerank|moderation)(?:$|[/_.-])/i
const NON_TEXT_TYPES = new Set(["embedding", "embeddings", "image", "images", "audio", "speech", "tts", "video", "rerank", "moderation"])
const TEXT_TYPES = new Set(["chat", "llm", "language", "text", "model", "completion", "chat.completion"])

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

function declaredModelType(item: Record<string, unknown>): string | undefined {
  return typeof item.type === "string" ? item.type.trim().toLowerCase() : undefined
}

function isTextModel(item: Record<string, unknown>, id: string): boolean {
  if (NON_TEXT_MODEL_ID.test(id)) return false
  const type = declaredModelType(item)
  if (type && NON_TEXT_TYPES.has(type)) return false
  if (type && !TEXT_TYPES.has(type) && !type.includes("chat") && !type.includes("text")) return false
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

function modelDisplayName(item: Record<string, unknown>, id: string, fallback: ProviderModel[]): string {
  const explicit = cleanText(item.name, 120) ?? cleanText(item.display_name, 120)
  if (explicit) return explicit
  const known = fallback.find((model) => model.id === id)
  if (known) return known.name
  return id
}

export function parseCyberNeurovaModelsPayload(payload: unknown): { models?: ProviderModel[]; error?: string; message?: string } {
  let rawList: unknown
  if (Array.isArray(payload)) rawList = payload
  else if (payload && typeof payload === "object" && Array.isArray((payload as Record<string, unknown>).data)) {
    rawList = (payload as Record<string, unknown>).data
  } else if (payload && typeof payload === "object" && Array.isArray((payload as Record<string, unknown>).models)) {
    rawList = (payload as Record<string, unknown>).models
  } else {
    return { error: "invalid_response", message: "Réponse invalide de /models (liste « data » absente) : modèles de secours affichés." }
  }
  const seen = new Set<string>()
  const models: ProviderModel[] = []
  for (const entry of rawList as unknown[]) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
    const item = entry as Record<string, unknown>
    const id = typeof item.id === "string" ? item.id.trim() : ""
    if (!id || id.length > 200 || seen.has(id)) continue
    if (!isTextModel(item, id)) continue
    seen.add(id)
    const contextWindow = normalizedContextWindow(item)
    models.push({
      id,
      name: modelDisplayName(item, id, CYBERNEUROVA_FALLBACK_MODELS),
      ...(contextWindow ? { contextWindow } : {}),
    })
  }
  if (models.length === 0) {
    return { error: "empty", message: "Aucun modèle texte retourné par /models : modèles de secours affichés." }
  }
  return { models }
}

export function withCyberNeurovaDefaultModel(models: ProviderModel[], fallback: ProviderModel[] = CYBERNEUROVA_FALLBACK_MODELS): ProviderModel[] {
  const out = models.map((model) => ({ ...model }))
  if (out.some((model) => model.id === CYBERNEUROVA_DEFAULT_MODEL)) return out
  const defaultModel = fallback.find((model) => model.id === CYBERNEUROVA_DEFAULT_MODEL)
  if (defaultModel) out.unshift({ ...defaultModel })
  return out
}

export function mergeCyberNeurovaModels(dynamicModels: ProviderModel[], fallback: ProviderModel[] = CYBERNEUROVA_FALLBACK_MODELS): ProviderModel[] {
  const seen = new Set<string>()
  const out: ProviderModel[] = []
  for (const model of [...dynamicModels, ...fallback]) {
    if (seen.has(model.id)) continue
    seen.add(model.id)
    out.push({ ...model })
  }
  return out
}

export async function discoverCyberNeurovaModels(options: CyberNeurovaDiscoveryOptions = {}): Promise<CyberNeurovaModelsResult> {
  const mode = options.mode ?? "api"
  const provider = options.provider ?? (mode === "plan" ? CYBERNEUROVA_PROVIDER_PLAN : CYBERNEUROVA_PROVIDER_API)
  const baseURL = (options.baseURL ?? (mode === "plan" ? CYBERNEUROVA_HARNESS_BASE_URL : CYBERNEUROVA_OPENROUTE_BASE_URL)).replace(/\/+$/, "")
  const fallbackModels = CYBERNEUROVA_FALLBACK_MODELS.map((model) => ({ ...model }))
  const now = options.now ?? (() => Date.now())
  const fetchedAt = now()
  const timeoutMs = options.timeoutMs ?? 5_000
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_MODELS_CACHE_TTL_MS
  const apiKey = (options.apiKey ?? "").trim()

  const fallback = (error: string, message: string, cached = false): CyberNeurovaModelsResult => ({
    provider,
    mode,
    models: fallbackModels.map((model) => ({ ...model })),
    source: "fallback",
    cached,
    fetchedAt,
    error,
    message,
  })

  if (!apiKey) {
    return fallback("missing_key", "Aucune clé API CyberNeurova configurée : modèles de secours affichés.")
  }

  const cacheKey = cyberNeurovaModelsCacheKey(baseURL, apiKey)
  if (!options.bypassCache) {
    const hit = modelsCache.get(cacheKey)
    if (hit && hit.expiresAt > fetchedAt) {
      return {
        provider,
        mode,
        models: hit.models.map((model) => ({ ...model })),
        source: hit.source,
        cached: true,
        fetchedAt: hit.fetchedAt,
        ...(hit.error ? { error: hit.error } : {}),
        ...(hit.message ? { message: hit.message } : {}),
      }
    }
  }
  const store = (entry: Omit<ModelsCacheEntry, "expiresAt">, ttl: number): void => {
    modelsCache.set(cacheKey, { ...entry, expiresAt: now() + ttl })
  }

  let response: Response
  try {
    response = await fetchWithTimeout(
      options.fetchImpl ?? fetch,
      `${baseURL}/models`,
      { method: "GET", headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" } },
      timeoutMs,
    )
  } catch (error) {
    const message = `Impossible de joindre ${baseURL}/models (${describeNetworkError(error, timeoutMs)}) : modèles de secours affichés.`
    store({ models: fallbackModels, source: "fallback", fetchedAt, error: "network_error", message }, FAILURE_MODELS_CACHE_TTL_MS)
    return fallback("network_error", message)
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "")
    const code = extractErrorCode(bodyText.slice(0, 4096))
    let error = "http_error"
    let message: string
    if (response.status === 401 || response.status === 403) {
      error = "unauthorized"
      message = `Clé refusée par ${baseURL}/models (HTTP ${response.status}) : vérifiez la clé API OpenRoute ou la clé harness. Modèles de secours affichés.`
    } else if (response.status === 404) {
      error = "not_found"
      message = `Découverte des modèles indisponible (HTTP 404 sur ${baseURL}/models) : modèles de secours affichés.`
    } else if (response.status === 429) {
      error = "rate_limited"
      message = code === "free_tier_limit_exceeded"
        ? `Limite atteinte sur /models (HTTP 429, free_tier_limit_exceeded) : modèles de secours affichés.`
        : `Limite de débit atteinte sur /models (HTTP 429${code ? `, ${code}` : ""}) : modèles de secours affichés.`
    } else {
      message = `Découverte des modèles refusée (HTTP ${response.status}${code ? `, ${code}` : ""}) : modèles de secours affichés.`
    }
    store({ models: fallbackModels, source: "fallback", fetchedAt, error, message }, FAILURE_MODELS_CACHE_TTL_MS)
    return fallback(error, message)
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    const message = "Réponse invalide de /models (JSON illisible) : modèles de secours affichés."
    store({ models: fallbackModels, source: "fallback", fetchedAt, error: "invalid_response", message }, FAILURE_MODELS_CACHE_TTL_MS)
    return fallback("invalid_response", message)
  }
  const parsed = parseCyberNeurovaModelsPayload(payload)
  if (!parsed.models) {
    const message = parsed.message ?? "Réponse invalide de /models : modèles de secours affichés."
    const error = parsed.error ?? "invalid_response"
    store({ models: fallbackModels, source: "fallback", fetchedAt, error, message }, FAILURE_MODELS_CACHE_TTL_MS)
    return fallback(error, message)
  }
  const models = withCyberNeurovaDefaultModel(parsed.models, fallbackModels)
  store({ models, source: "dynamic", fetchedAt }, cacheTtlMs)
  return {
    provider,
    mode,
    models: models.map((model) => ({ ...model })),
    source: "dynamic",
    cached: false,
    fetchedAt,
  }
}

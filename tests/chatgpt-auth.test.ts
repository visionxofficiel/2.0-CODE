import { describe, expect, test, beforeEach, afterEach } from "bun:test"
import { generateKeyPairSync, sign } from "node:crypto"
import {
  activeChatGPTAccountId,
  buildChatGPTAuthorizeURL,
  chatGPTAccessToken,
  chatGPTStatus,
  listChatGPTAccounts,
  logoutChatGPT,
  oauthResponseDiagnostics,
  readChatGPTSession,
  resolveOAuthClientId,
  setActiveChatGPTAccount,
  validateIdToken,
} from "../packages/core/src/chatgpt"
import { safeOAuthFallbackUrl } from "../packages/core/src/oauth-link"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "mock-key", use: "sig", alg: "RS256" }
const originalFetch = globalThis.fetch

function makeToken(overrides: Record<string, unknown> = {}) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const header = encode({ alg: "RS256", kid: "mock-key" })
  const claims = encode({ iss: "https://auth.openai.com", aud: "mock-client", nonce: "mock-nonce", exp: Math.floor(Date.now() / 1000) + 300, sub: "mock-subject", ...overrides })
  const input = `${header}.${claims}`
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")}`
}

beforeEach(() => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })) as typeof fetch
})
afterEach(() => { globalThis.fetch = originalFetch })

describe("ChatGPT OAuth ID-token validation", () => {
  test("accepts a signed token with matching issuer, audience, nonce and expiry", async () => {
    await expect(validateIdToken(makeToken(), "mock-client", "mock-nonce")).resolves.toMatchObject({ sub: "mock-subject" })
  })
  test.each([
    ["issuer", { iss: "https://attacker.invalid" }],
    ["audience", { aud: "another-client" }],
    ["nonce", { nonce: "wrong-nonce" }],
    ["expiry", { exp: 1 }],
    ["authorized party", { aud: ["mock-client", "other"], azp: "other" }],
  ])("rejects invalid %s claims", async (_name, claims) => {
    await expect(validateIdToken(makeToken(claims as Record<string, unknown>), "mock-client", "mock-nonce")).rejects.toThrow()
  })
  test("rejects an unsupported signing algorithm", async () => {
    const token = makeToken()
    const [, payload, signature] = token.split(".")
    const header = Buffer.from(JSON.stringify({ alg: "none", kid: "mock-key" })).toString("base64url")
    await expect(validateIdToken(`${header}.${payload}.${signature}`, "mock-client", "mock-nonce")).rejects.toThrow()
  })
})

describe("ChatGPT OAuth lifecycle", () => {
  test("manual fallback link omits the retained ID token hint", () => {
    const safe = new URL(safeOAuthFallbackUrl("https://auth.openai.com/authorize?state=s&code_challenge=c&id_token_hint=secret"))
    expect(safe.searchParams.get("state")).toBe("s")
    expect(safe.searchParams.get("code_challenge")).toBe("c")
    expect(safe.searchParams.has("id_token_hint")).toBe(false)
  })

  test("uses SIWC authorization parameters for first sign-in and reauthorization", () => {
    const base = { agentName: "2.0-CODE", host: "urn:uuid:host", redirect: "http://127.0.0.1:1234/auth/callback", state: "state", nonce: "nonce", challenge: "challenge" }
    const first = buildChatGPTAuthorizeURL({ ...base, clientId: "dynamic_agent_client" })
    expect(first.searchParams.get("agent_name_hint")).toBe("2.0-CODE")
    expect(first.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:host")
    const returning = buildChatGPTAuthorizeURL({ ...base, clientId: "issued-client", idTokenHint: "id-token" })
    expect(returning.searchParams.has("agent_name_hint")).toBe(false)
    expect(returning.searchParams.get("id_token_hint")).toBe("id-token")
    expect(returning.searchParams.get("client_id")).toBe("issued-client")
  })

  test("extracts only safe OAuth error diagnostics", () => {
    expect(oauthResponseDiagnostics(JSON.stringify({ error: { code: "invalid_grant", error_description: "Authorization code expired" }, request_id: "req_123" })))
      .toEqual({ code: "invalid_grant", description: "Authorization code expired", requestId: "req_123" })
    expect(oauthResponseDiagnostics("not json")).toEqual({})
  })

  test("uses issued client id when reauth callback omits it; rejects mismatch", () => {
    expect(resolveOAuthClientId("issued-client", [], true)).toBe("issued-client")
    expect(() => resolveOAuthClientId("issued-client", ["other-client"], true)).toThrow("incohérent")
    expect(resolveOAuthClientId("dynamic_agent_client", ["new-issued-client"], false)).toBe("new-issued-client")
  })

  test("logout clears a pending SIWC registration without any token response", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-registration-"))
    const oldHome = process.env.TWOCODE_HOME
    process.env.TWOCODE_HOME = dir
    const file = path.join(dir, "chatgpt-registration.json")
    fs.writeFileSync(file, JSON.stringify({ client_id: "issued-client", ext_agent_host_id: "urn:uuid:host" }))
    try {
      await expect(logoutChatGPT()).resolves.toEqual({ success: true, remoteRevoked: false })
      expect(fs.existsSync(file)).toBe(false)
    } finally {
      if (oldHome === undefined) delete process.env.TWOCODE_HOME
      else process.env.TWOCODE_HOME = oldHome
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test.each([true, false])("revocation %s removes local credentials and returns token-free metadata", async (revokes) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-auth-"))
    const oldHome = process.env.TWOCODE_HOME
    process.env.TWOCODE_HOME = dir
    const file = path.join(dir, "chatgpt-oauth.json")
    fs.writeFileSync(file, JSON.stringify({ client_id:"issued-client", refresh_token:"mock-refresh", id_token:"mock-id", access_token:"mock-access" }))
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); calls.push({ url, init })
      if (url.endsWith("openid-configuration")) return new Response(JSON.stringify({ revocation_endpoint:"https://auth.openai.com/revoke" }))
      return new Response(null, { status: revokes ? 200 : 503 })
    }) as typeof fetch
    try {
      const result = await logoutChatGPT()
      expect(result).toEqual({ success:true, remoteRevoked:revokes })
      expect(JSON.stringify(result)).not.toContain("mock-")
      expect(fs.existsSync(file)).toBe(false)
      expect(calls[1]?.init?.method).toBe("POST")
      expect(calls[1]?.init?.body?.toString()).toContain("token_type_hint=refresh_token")
      expect(calls[1]?.init?.body?.toString()).toContain("client_id=issued-client")
    } finally {
      globalThis.fetch = originalFetch
      if (oldHome === undefined) delete process.env.TWOCODE_HOME
      else process.env.TWOCODE_HOME = oldHome
      fs.rmSync(dir, { recursive:true, force:true })
    }
  })
})

function accountSession(suffix: string, expiresAt = Date.now() + 600_000) {
  return {
    client_id: "issued-client",
    ext_agent_host_id: "urn:uuid:host",
    subject: `subject-${suffix}`,
    email: `${suffix}@example.test`,
    id_token: `id-token-${suffix}`,
    access_token: `access-token-${suffix}`,
    refresh_token: `refresh-token-${suffix}`,
    expires_at: expiresAt,
    scopes: ["openid", "chatgpt.tokens.use.direct"],
  }
}

function writeAccounts(dir: string, accounts: Array<{ id: string; label: string; session: ReturnType<typeof accountSession> }>, activeId?: string) {
  fs.writeFileSync(path.join(dir, "chatgpt-accounts.json"), JSON.stringify({
    version: 1,
    activeId: activeId ?? accounts[0]?.id,
    accounts: accounts.map((account, index) => ({ ...account, createdAt: index + 1, updatedAt: index + 1 })),
  }))
}

describe("ChatGPT multi-account storage", () => {
  test("migre l'ancien fichier et ne liste jamais les jetons", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-accounts-"))
    const oldHome = process.env.TWOCODE_HOME
    process.env.TWOCODE_HOME = dir
    fs.writeFileSync(path.join(dir, "chatgpt-oauth.json"), JSON.stringify(accountSession("legacy")))
    try {
      expect(chatGPTStatus()).toBe(true)
      const accounts = listChatGPTAccounts()
      expect(accounts).toHaveLength(1)
      expect(accounts[0]).toMatchObject({ id: "default", label: "OpenAI", active: true, email: "legacy@example.test" })
      const serialized = JSON.stringify(accounts)
      expect(serialized).not.toContain("access-token-legacy")
      expect(serialized).not.toContain("refresh-token-legacy")
      expect(serialized).not.toContain("id-token-legacy")
      expect(readChatGPTSession()?.access_token).toBe("access-token-legacy")
    } finally {
      if (oldHome === undefined) delete process.env.TWOCODE_HOME
      else process.env.TWOCODE_HOME = oldHome
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test("bascule entre plusieurs comptes et supprime uniquement le compte demandé", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-accounts-"))
    const oldHome = process.env.TWOCODE_HOME
    process.env.TWOCODE_HOME = dir
    writeAccounts(dir, [
      { id: "a1", label: "OpenAI", session: accountSession("one") },
      { id: "a2", label: "OpenAI 2", session: accountSession("two") },
    ], "a1")
    fs.writeFileSync(path.join(dir, "chatgpt-registration.json"), JSON.stringify({ client_id: "issued-client", ext_agent_host_id: "urn:uuid:host" }))
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.endsWith("openid-configuration")) return new Response(JSON.stringify({ revocation_endpoint: "https://auth.openai.com/revoke" }))
      return new Response(null, { status: 200 })
    }) as typeof fetch
    try {
      expect(activeChatGPTAccountId()).toBe("a1")
      expect(listChatGPTAccounts().map((account) => [account.label, account.active])).toEqual([
        ["OpenAI", true],
        ["OpenAI 2", false],
      ])
      expect(readChatGPTSession()?.access_token).toBe("access-token-one")
      expect(setActiveChatGPTAccount("a2")).toBe(true)
      expect(activeChatGPTAccountId()).toBe("a2")
      expect(readChatGPTSession()?.access_token).toBe("access-token-two")
      expect(setActiveChatGPTAccount("missing")).toBe(false)

      await expect(logoutChatGPT("a1")).resolves.toEqual({ success: true, remoteRevoked: true })
      expect(calls.at(-1)?.init?.body?.toString()).toContain("refresh-token-one")
      expect(listChatGPTAccounts().map((account) => account.label)).toEqual(["OpenAI 2"])
      expect(activeChatGPTAccountId()).toBe("a2")
      expect(fs.existsSync(path.join(dir, "chatgpt-registration.json"))).toBe(true)

      await expect(logoutChatGPT("a2")).resolves.toEqual({ success: true, remoteRevoked: true })
      expect(chatGPTStatus()).toBe(false)
      expect(listChatGPTAccounts()).toEqual([])
      expect(fs.existsSync(path.join(dir, "chatgpt-accounts.json"))).toBe(false)
      expect(fs.existsSync(path.join(dir, "chatgpt-registration.json"))).toBe(false)
    } finally {
      globalThis.fetch = originalFetch
      if (oldHome === undefined) delete process.env.TWOCODE_HOME
      else process.env.TWOCODE_HOME = oldHome
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test("le renouvellement met à jour le compte concerné sans toucher aux autres", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-accounts-"))
    const oldHome = process.env.TWOCODE_HOME
    process.env.TWOCODE_HOME = dir
    writeAccounts(dir, [
      { id: "a1", label: "OpenAI", session: accountSession("one", Date.now() - 1_000) },
      { id: "a2", label: "OpenAI 2", session: accountSession("two") },
    ], "a1")
    const requests: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      requests.push(url)
      return new Response(JSON.stringify({
        access_token: "access-token-one-refreshed",
        refresh_token: "refresh-token-one-refreshed",
        id_token: "id-token-one-refreshed",
        expires_in: 3_600,
        scope: "openid chatgpt.tokens.use.direct",
      }), { status: 200 })
    }) as typeof fetch
    try {
      await expect(chatGPTAccessToken()).resolves.toBe("access-token-one-refreshed")
      expect(requests).toEqual(["https://auth.openai.com/api/accounts/oauth/token"])
      expect(readChatGPTSession("a1")?.access_token).toBe("access-token-one-refreshed")
      expect(readChatGPTSession("a1")?.refresh_token).toBe("refresh-token-one-refreshed")
      expect(readChatGPTSession("a2")?.access_token).toBe("access-token-two")
      expect(readChatGPTSession("a2")?.refresh_token).toBe("refresh-token-two")
      const raw = JSON.parse(fs.readFileSync(path.join(dir, "chatgpt-accounts.json"), "utf8")) as { accounts: Array<{ id: string; session: { access_token: string } }> }
      expect(raw.accounts.map((account) => [account.id, account.session.access_token])).toEqual([
        ["a1", "access-token-one-refreshed"],
        ["a2", "access-token-two"],
      ])
    } finally {
      globalThis.fetch = originalFetch
      if (oldHome === undefined) delete process.env.TWOCODE_HOME
      else process.env.TWOCODE_HOME = oldHome
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

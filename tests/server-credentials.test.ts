import { afterAll, beforeAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { startServer, type RunningServer } from "../packages/server/src/index.ts"

const root = fs.mkdtempSync(path.join(os.tmpdir(), "twocode-server-credentials-"))
const home = path.join(root, "home")
const workspace = path.join(root, "workspace")
const dbPath = path.join(root, "2code.db")
const originalHome = process.env.TWOCODE_HOME
const originalCyberClientId = process.env.CYBERNEUROVA_CLIENT_ID
const originalCyberClientSecret = process.env.CYBERNEUROVA_CLIENT_SECRET
const originalFetch = globalThis.fetch
let server: RunningServer

function account(id: string, email: string, accessToken: string) {
  return {
    id,
    label: id === "a1" ? "OpenAI" : "OpenAI 2",
    createdAt: 1,
    updatedAt: 1,
    session: {
      client_id: "issued-client",
      ext_agent_host_id: "urn:uuid:host",
      subject: `subject-${id}`,
      email,
      id_token: `id-${accessToken}`,
      access_token: accessToken,
      refresh_token: `refresh-${accessToken}`,
      expires_at: Date.now() + 600_000,
      scopes: ["openid", "chatgpt.tokens.use.direct"],
    },
  }
}

beforeAll(async () => {
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(workspace, { recursive: true })
  process.env.TWOCODE_HOME = home
  delete process.env.CYBERNEUROVA_CLIENT_ID
  delete process.env.CYBERNEUROVA_CLIENT_SECRET
  fs.writeFileSync(
    path.join(workspace, ".env"),
    "CYBERNEUROVA_CLIENT_ID=cyberneurova_server_test_client\nCYBERNEUROVA_CLIENT_SECRET=cnsec_server_test_secret_not_real\n",
  )
  fs.writeFileSync(path.join(home, "chatgpt-accounts.json"), JSON.stringify({
    version: 1,
    activeId: "a1",
    accounts: [account("a1", "one@example.test", "access-one"), account("a2", "two@example.test", "access-two")],
  }))
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith("openid-configuration")) {
      return new Response(JSON.stringify({ revocation_endpoint: "https://auth.openai.com/revoke" }), { status: 200 })
    }
    if (url.startsWith("https://auth.openai.com/revoke")) return new Response(null, { status: 200 })
    if (url === "https://chat.cyberneurova.ai/api/oauth/token") {
      return Response.json({
        access_token: "cnat_server_new_access_not_real",
        refresh_token: "cnrt_server_new_refresh_not_real",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "profile email",
      })
    }
    if (url === "https://chat.cyberneurova.ai/api/oauth/revoke") return new Response(null, { status: 200 })
    if (url === "https://api.openai.com/v1/models") {
      const authorization = new Headers(init?.headers).get("authorization")
      if (authorization === "Bearer sk-discovery-one") {
        return Response.json({
          data: [
            { id: "gpt-4.1-mini", name: "GPT-4.1 mini" },
            { id: "gpt-4.1", name: "GPT-4.1" },
            { id: "text-embedding-3-small" },
            { id: "dall-e-3" },
          ],
        })
      }
      if (authorization === "Bearer sk-discovery-two") {
        return Response.json({
          data: [
            { id: "o3-mini", name: "o3-mini" },
            { id: "gpt-4.1-mini", name: "GPT-4.1 mini" },
            { id: "gpt-image-1" },
          ],
        })
      }
      return Response.json({ error: { message: "unauthorized" } }, { status: 401 })
    }
    return originalFetch(input, init)
  }) as typeof fetch
  server = await startServer({ workspace, dbPath, hostname: "127.0.0.1", port: 0 })
})

afterAll(async () => {
  globalThis.fetch = originalFetch
  if (server) await server.stop()
  if (originalHome === undefined) delete process.env.TWOCODE_HOME
  else process.env.TWOCODE_HOME = originalHome
  if (originalCyberClientId === undefined) delete process.env.CYBERNEUROVA_CLIENT_ID
  else process.env.CYBERNEUROVA_CLIENT_ID = originalCyberClientId
  if (originalCyberClientSecret === undefined) delete process.env.CYBERNEUROVA_CLIENT_SECRET
  else process.env.CYBERNEUROVA_CLIENT_SECRET = originalCyberClientSecret
  fs.rmSync(root, { recursive: true, force: true })
})

test("gère plusieurs clés API par fournisseur via l'API sans exposer les secrets", async () => {
  const post = (body: unknown) => fetch(`${server.url}/provider-credentials/openai`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const first = await post({ apiKey: "sk-first-secret" })
  expect(first.status).toBe(200)
  const firstBody = await first.json() as { connected: boolean; credential: { id: string; label: string; active: boolean } }
  expect(firstBody.connected).toBe(true)
  expect(firstBody.credential).toMatchObject({ label: "OpenAI", active: true })
  expect(JSON.stringify(firstBody)).not.toContain("sk-first-secret")

  const second = await post({ apiKey: "sk-second-secret", label: "OpenAI" })
  const secondBody = await second.json() as { credential: { id: string; label: string; active: boolean } }
  expect(secondBody.credential.label).toBe("OpenAI 2")
  expect(secondBody.credential.active).toBe(true)

  const list = await fetch(`${server.url}/provider-credentials/openai`)
  const listText = await list.text()
  expect(listText).not.toContain("sk-first-secret")
  expect(listText).not.toContain("sk-second-secret")
  const listed = JSON.parse(listText) as { credentials: Array<{ id: string; label: string; active: boolean }> }
  expect(listed.credentials.map((entry) => [entry.label, entry.active])).toEqual([
    ["OpenAI", false],
    ["OpenAI 2", true],
  ])

  const activate = await fetch(`${server.url}/provider-credentials/openai/active`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credentialId: firstBody.credential.id }),
  })
  expect(activate.status).toBe(200)
  const activeBody = await activate.json() as { activeId: string; credentials: Array<{ id: string; active: boolean }> }
  expect(activeBody.activeId).toBe(firstBody.credential.id)
  expect(activeBody.credentials.find((entry) => entry.id === firstBody.credential.id)?.active).toBe(true)

  const removeSecond = await fetch(`${server.url}/provider-credentials/openai/${secondBody.credential.id}`, { method: "DELETE" })
  expect(removeSecond.status).toBe(200)
  const removeSecondBody = await removeSecond.json() as { connected: boolean; credentials: Array<{ id: string }> }
  expect(removeSecondBody.connected).toBe(true)
  expect(removeSecondBody.credentials.map((entry) => entry.id)).toEqual([firstBody.credential.id])

  const removeLast = await fetch(`${server.url}/provider-credentials/openai/${firstBody.credential.id}`, { method: "DELETE" })
  const removeLastBody = await removeLast.json() as { connected: boolean; credentials: unknown[] }
  expect(removeLastBody.connected).toBe(false)
  expect(removeLastBody.credentials).toEqual([])
})

test("gère plusieurs comptes ChatGPT : liste, activation et suppression ciblée", async () => {
  const list = await fetch(`${server.url}/auth/chatgpt/accounts`)
  const listText = await list.text()
  expect(listText).not.toContain("access-one")
  expect(listText).not.toContain("refresh-one")
  expect(listText).not.toContain("id-access-one")
  const listed = JSON.parse(listText) as { activeId: string; accounts: Array<{ id: string; label: string; active: boolean; email?: string }> }
  expect(listed.activeId).toBe("a1")
  expect(listed.accounts.map((entry) => [entry.label, entry.email, entry.active])).toEqual([
    ["OpenAI", "one@example.test", true],
    ["OpenAI 2", "two@example.test", false],
  ])

  const activate = await fetch(`${server.url}/auth/chatgpt/accounts/active`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId: "a2" }),
  })
  expect(activate.status).toBe(200)
  const activeBody = await activate.json() as { activeId: string; accounts: Array<{ id: string; active: boolean }> }
  expect(activeBody.activeId).toBe("a2")
  expect(activeBody.accounts.find((entry) => entry.id === "a2")?.active).toBe(true)

  const missing = await fetch(`${server.url}/auth/chatgpt/accounts/active`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId: "missing" }),
  })
  expect(missing.status).toBe(404)

  const removeFirst = await fetch(`${server.url}/auth/chatgpt/accounts/a1`, { method: "DELETE" })
  expect(removeFirst.status).toBe(200)
  const removeFirstBody = await removeFirst.json() as { success: boolean; remoteRevoked: boolean; activeId: string; accounts: Array<{ id: string }> }
  expect(removeFirstBody.success).toBe(true)
  expect(removeFirstBody.remoteRevoked).toBe(true)
  expect(removeFirstBody.activeId).toBe("a2")
  expect(removeFirstBody.accounts.map((entry) => entry.id)).toEqual(["a2"])

  const removeUnknown = await fetch(`${server.url}/auth/chatgpt/accounts/missing`, { method: "DELETE" })
  expect(removeUnknown.status).toBe(404)
})

test("gère le statut, le renouvellement et la déconnexion du compte OAuth CyberNeurova via l'API", async () => {
  const accountPath = path.join(home, "cyberneurova-account.json")
  fs.writeFileSync(accountPath, JSON.stringify({
    client_id: "cyberneurova_server_test_client",
    access_token: "cnat_server_old_access_not_real",
    refresh_token: "cnrt_server_old_refresh_not_real",
    token_type: "Bearer",
    scope: "profile email",
    expires_at: Date.now() - 1000,
    identity: { sub: "server-sub", name: "Server Person", email: "server@example.invalid", email_verified: true },
    updated_at: Date.now() - 3_600_000,
  }))
  const status = await fetch(`${server.url}/auth/cyberneurova/status`)
  const statusText = await status.text()
  expect(status.status).toBe(200)
  expect(statusText).not.toContain("cnat_server_old_access_not_real")
  expect(statusText).not.toContain("cnrt_server_old_refresh_not_real")
  const statusBody = JSON.parse(statusText) as Record<string, unknown>
  expect(statusBody).toMatchObject({ connected: true, expired: true, canRefresh: true, modelsAccess: false })
  expect(statusBody).not.toHaveProperty("access_token")
  expect(statusBody).not.toHaveProperty("refresh_token")

  const refresh = await fetch(`${server.url}/auth/cyberneurova/refresh`, { method: "POST" })
  const refreshText = await refresh.text()
  expect(refresh.status).toBe(200)
  expect(refreshText).not.toContain("cnat_server_new_access_not_real")
  expect(refreshText).not.toContain("cnrt_server_new_refresh_not_real")
  const refreshBody = JSON.parse(refreshText) as { connected: boolean; expired: boolean; expiresAt: number }
  expect(refreshBody.connected).toBe(true)
  expect(refreshBody.expired).toBe(false)
  expect(refreshBody.expiresAt).toBeGreaterThan(Date.now() + 3_000_000)
  const stored = JSON.parse(fs.readFileSync(accountPath, "utf8")) as Record<string, string>
  expect(stored.access_token).toBe("cnat_server_new_access_not_real")
  expect(stored.refresh_token).toBe("cnrt_server_new_refresh_not_real")

  const logout = await fetch(`${server.url}/auth/cyberneurova/account`, { method: "DELETE" })
  const logoutBody = await logout.json() as { success: boolean; remoteRevoked: boolean; account: { connected: boolean } }
  expect(logout.status).toBe(200)
  expect(logoutBody.success).toBe(true)
  expect(logoutBody.remoteRevoked).toBe(true)
  expect(logoutBody.account.connected).toBe(false)
  expect(fs.existsSync(accountPath)).toBe(false)
})

test("découvre les modèles liés à la clé API active sans exposer de secret", async () => {
  const postKey = (apiKey: string) => fetch(`${server.url}/provider-credentials/openai`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ apiKey }),
  })

  const first = await postKey("sk-discovery-one")
  expect(first.status).toBe(200)
  const discovery = await fetch(`${server.url}/provider-credentials/openai/models?refresh=1`)
  const discoveryText = await discovery.text()
  expect(discovery.status).toBe(200)
  expect(discoveryText).not.toContain("sk-discovery-one")
  const discoveryBody = JSON.parse(discoveryText) as {
    provider: string
    source: string
    configured: boolean
    models: Array<{ id: string; name: string }>
  }
  expect(discoveryBody).toMatchObject({ provider: "openai", source: "dynamic", configured: true })
  expect(discoveryBody.models.map((model) => model.id)).toEqual(["gpt-4.1-mini", "gpt-4.1"])

  const providers = await fetch(`${server.url}/providers`)
  const providersText = await providers.text()
  expect(providersText).not.toContain("sk-discovery-one")
  const providersBody = JSON.parse(providersText) as {
    providers: Array<{ id: string; models: Array<{ id: string }>; discovery?: { source: string; cached?: boolean } }>
  }
  const openai = providersBody.providers.find((provider) => provider.id === "openai")
  expect(openai?.models.map((model) => model.id)).toEqual(["gpt-4.1-mini", "gpt-4.1"])
  expect(openai?.discovery).toMatchObject({ source: "dynamic", cached: true })

  const second = await postKey("sk-discovery-two")
  expect(second.status).toBe(200)
  const secondDiscovery = await fetch(`${server.url}/provider-credentials/openai/models?refresh=1`)
  const secondText = await secondDiscovery.text()
  expect(secondText).not.toContain("sk-discovery-two")
  const secondBody = JSON.parse(secondText) as { source: string; models: Array<{ id: string }> }
  expect(secondBody.source).toBe("dynamic")
  expect(secondBody.models.map((model) => model.id)).toEqual(["o3-mini", "gpt-4.1-mini"])
})

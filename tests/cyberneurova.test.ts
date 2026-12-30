import { afterEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  buildCyberNeurovaAuthorizeUrl,
  clearCyberNeurovaModelsCache,
  createCyberNeurovaPkce,
  cyberNeurovaAccountStatus,
  discoverCyberNeurovaModels,
  loginCyberNeurovaAccount,
  logoutCyberNeurovaAccount,
  refreshCyberNeurovaAccount,
} from "../packages/core/src/cyberneurova"

const tempDirs: string[] = []
afterEach(() => {
  clearCyberNeurovaModelsCache()
  for (const directory of tempDirs.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function tempFile() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "2code-cyberneurova-"))
  tempDirs.push(directory)
  return path.join(directory, "account.json")
}

test("creates a valid PKCE S256 pair and does not put client secret in the authorization URL", () => {
  const pkce = createCyberNeurovaPkce()
  expect(pkce.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
  expect(pkce.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(pkce.method).toBe("S256")
  const url = buildCyberNeurovaAuthorizeUrl({
    clientId: "cyberneurova_test_public_client",
    redirectUri: "http://127.0.0.1:43210/callback",
    state: "test-state-value",
    codeChallenge: pkce.challenge,
  })
  expect(url.searchParams.get("code_challenge_method")).toBe("S256")
  expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:43210/callback")
  expect(url.searchParams.has("client_secret")).toBe(false)
})

test("discovers models dynamically, filters non-text models and caches without storing the key", async () => {
  let calls = 0
  const fetchImpl: typeof fetch = async (input, init) => {
    calls++
    expect(String(input)).toBe("https://openroute.example.test/v1/models")
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer mocked-key-not-real")
    return Response.json({
      data: [
        { id: "cyberneurova/glm5.3", name: "GLM 5.3", context_length: 262144 },
        { id: "cyberneurova/embedding-test", type: "embedding" },
        { id: "cyberneurova/vision-output", architecture: { output_modalities: ["image"] } },
      ],
    })
  }
  const options = {
    baseURL: "https://openroute.example.test/v1",
    apiKey: "mocked-key-not-real",
    fetchImpl,
    now: () => 1000,
  }
  const first = await discoverCyberNeurovaModels(options)
  const second = await discoverCyberNeurovaModels(options)
  expect(first.source).toBe("dynamic")
  expect(first.models.map((model) => model.id)).toContain("cyberneurova/glm5.3")
  expect(first.models.map((model) => model.id)).not.toContain("cyberneurova/embedding-test")
  expect(first.models.map((model) => model.id)).not.toContain("cyberneurova/vision-output")
  expect(second.cached).toBe(true)
  expect(calls).toBe(1)
})

test("falls back with a safe message on HTTP auth failure without echoing the credential", async () => {
  const result = await discoverCyberNeurovaModels({
    apiKey: "mocked-secret-value-not-real",
    baseURL: "https://openroute.example.test/v1",
    bypassCache: true,
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: "auth failed" } }), { status: 401 }),
  })
  expect(result.source).toBe("fallback")
  expect(result.message).toContain("HTTP 401")
  expect(result.message).not.toContain("mocked-secret-value-not-real")
})

test("completes CyberNeurova account PKCE callback with mock HTTP and stores identity without exposing tokens", async () => {
  const storagePath = tempFile()
  let handler: ((request: Request) => Response | Promise<Response>) | undefined
  let authorizeURL: URL | undefined
  let tokenBody = ""
  let userinfoAuth = ""
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url === "https://mock.cyberneurova.test/token") {
      tokenBody = String(init?.body ?? "")
      return Response.json({
        access_token: "cnat_test-access-token-not-real",
        refresh_token: "cnrt_test-refresh-token-not-real",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "profile email",
      })
    }
    if (url === "https://mock.cyberneurova.test/userinfo") {
      userinfoAuth = new Headers(init?.headers).get("Authorization") ?? ""
      return Response.json({ sub: "account-sub-test", name: "Test Person", email: "test@example.invalid", email_verified: true })
    }
    throw new Error("unexpected mocked URL")
  }
  const login = loginCyberNeurovaAccount({
    clientId: "cyberneurova_test_public_client",
    env: { CYBERNEUROVA_CLIENT_ID: "cyberneurova_test_public_client" },
    endpoints: {
      authorize: "https://mock.cyberneurova.test/authorize",
      token: "https://mock.cyberneurova.test/token",
      userinfo: "https://mock.cyberneurova.test/userinfo",
      revoke: "https://mock.cyberneurova.test/revoke",
    },
    fetchImpl,
    storagePath,
    openBrowser: async (url) => {
      authorizeURL = new URL(url)
      const redirect = new URL(authorizeURL.searchParams.get("redirect_uri")!)
      const state = authorizeURL.searchParams.get("state")!
      queueMicrotask(() => {
        void handler?.(new Request(`${redirect}?code=mock-code-not-real&state=${encodeURIComponent(state)}`))
      })
    },
    createServer: (callback) => {
      handler = callback
      return { port: 43210, stop() {} }
    },
    timeoutMs: 1000,
    requestTimeoutMs: 1000,
    now: () => 1_700_000_000_000,
  })

  const status = await login
  expect(status.connected).toBe(true)
  expect(status.identity).toMatchObject({ sub: "account-sub-test", name: "Test Person" })
  expect(status.canRefresh).toBe(false)
  expect(authorizeURL?.searchParams.get("code_challenge_method")).toBe("S256")
  expect(tokenBody).toContain("grant_type=authorization_code")
  expect(tokenBody).toContain("code_verifier=")
  expect(tokenBody).not.toContain("client_secret")
  expect(userinfoAuth).toBe("Bearer cnat_test-access-token-not-real")

  const stored = fs.readFileSync(storagePath, "utf8")
  expect(stored).toContain("cnat_test-access-token-not-real")
  expect(status).not.toHaveProperty("access_token")
  expect(JSON.stringify(status)).not.toContain("cnat_test-access-token-not-real")
  expect(JSON.stringify(status)).not.toContain("cnrt_test-refresh-token-not-real")
})

test("routes the OAuth link and browser failure to callbacks for in-app display", async () => {
  const storagePath = tempFile()
  let handler: ((request: Request) => Response | Promise<Response>) | undefined
  let linked = ""
  let browserError = ""
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input)
    if (url === "https://mock.cyberneurova.test/token") {
      return Response.json({ access_token: "cnat_callback-token-not-real", expires_in: 3600, token_type: "Bearer" })
    }
    if (url === "https://mock.cyberneurova.test/userinfo") {
      return Response.json({ sub: "callback-sub", name: "Callback Person", email: "callback@example.invalid" })
    }
    throw new Error("unexpected mocked URL")
  }
  const status = await loginCyberNeurovaAccount({
    clientId: "cyberneurova_test_public_client",
    endpoints: {
      authorize: "https://mock.cyberneurova.test/authorize",
      token: "https://mock.cyberneurova.test/token",
      userinfo: "https://mock.cyberneurova.test/userinfo",
      revoke: "https://mock.cyberneurova.test/revoke",
    },
    fetchImpl,
    storagePath,
    openBrowser: async (url) => {
      const authorizeURL = new URL(url)
      const redirect = new URL(authorizeURL.searchParams.get("redirect_uri")!)
      const state = authorizeURL.searchParams.get("state")!
      queueMicrotask(() => {
        void handler?.(new Request(`${redirect}?code=mock-code-not-real&state=${encodeURIComponent(state)}`))
      })
      throw new Error("navigateur indisponible")
    },
    createServer: (callback) => {
      handler = callback
      return { port: 43212, stop() {} }
    },
    onOAuthLink: (url) => { linked = url },
    onBrowserError: (error) => { browserError = error.message },
    timeoutMs: 1000,
    requestTimeoutMs: 1000,
  })
  expect(status.connected).toBe(true)
  expect(new URL(linked).searchParams.get("code_challenge_method")).toBe("S256")
  expect(browserError).toContain("navigateur indisponible")
})

test("refreshes the account token with rotation and revokes it on logout without exposing tokens", async () => {
  const storagePath = tempFile()
  const now = 1_700_000_000_000
  fs.writeFileSync(storagePath, JSON.stringify({
    client_id: "cyberneurova_test_public_client",
    access_token: "cnat_old-access-not-real",
    refresh_token: "cnrt_old-refresh-not-real",
    token_type: "Bearer",
    scope: "profile email",
    expires_at: now - 1000,
    identity: { sub: "refresh-sub", name: "Refresh Person", email: "refresh@example.invalid" },
    updated_at: now - 3_600_000,
  }))
  let refreshAuthorization = ""
  let refreshBody = ""
  let revokeAuthorization = ""
  let revokeBody = ""
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url === "https://mock.cyberneurova.test/token") {
      refreshAuthorization = new Headers(init?.headers).get("Authorization") ?? ""
      refreshBody = String(init?.body ?? "")
      return Response.json({
        access_token: "cnat_new-access-not-real",
        refresh_token: "cnrt_new-refresh-not-real",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "profile email",
      })
    }
    if (url === "https://mock.cyberneurova.test/revoke") {
      revokeAuthorization = new Headers(init?.headers).get("Authorization") ?? ""
      revokeBody = String(init?.body ?? "")
      return new Response(null, { status: 200 })
    }
    throw new Error("unexpected mocked URL")
  }
  const env = { CYBERNEUROVA_CLIENT_ID: "cyberneurova_test_public_client", CYBERNEUROVA_CLIENT_SECRET: "cnsec_test-secret-not-real" }
  const endpoints = {
    authorize: "https://mock.cyberneurova.test/authorize",
    token: "https://mock.cyberneurova.test/token",
    userinfo: "https://mock.cyberneurova.test/userinfo",
    revoke: "https://mock.cyberneurova.test/revoke",
  }
  const before = cyberNeurovaAccountStatus({ storagePath, env, now })
  expect(before).toMatchObject({ connected: true, expired: true, canRefresh: true })

  const refreshed = await refreshCyberNeurovaAccount({ storagePath, env, endpoints, fetchImpl, now: () => now, requestTimeoutMs: 1000 })
  expect(refreshed).toMatchObject({ connected: true, expired: false, canRefresh: true, expiresAt: now + 3_600_000 })
  expect(JSON.stringify(refreshed)).not.toContain("cnat_new-access-not-real")
  expect(JSON.stringify(refreshed)).not.toContain("cnrt_new-refresh-not-real")
  expect(refreshAuthorization).toBe(`Basic ${Buffer.from("cyberneurova_test_public_client:cnsec_test-secret-not-real").toString("base64")}`)
  expect(refreshBody).toContain("grant_type=refresh_token")
  expect(refreshBody).toContain("refresh_token=cnrt_old-refresh-not-real")
  const stored = JSON.parse(fs.readFileSync(storagePath, "utf8")) as Record<string, string>
  expect(stored.access_token).toBe("cnat_new-access-not-real")
  expect(stored.refresh_token).toBe("cnrt_new-refresh-not-real")

  const logout = await logoutCyberNeurovaAccount({ storagePath, env, endpoints, fetchImpl, requestTimeoutMs: 1000 })
  expect(logout).toEqual({ success: true, remoteRevoked: true })
  expect(revokeAuthorization).toBe(`Basic ${Buffer.from("cyberneurova_test_public_client:cnsec_test-secret-not-real").toString("base64")}`)
  expect(revokeBody).toContain("token=cnrt_new-refresh-not-real")
  expect(fs.existsSync(storagePath)).toBe(false)
  expect(cyberNeurovaAccountStatus({ storagePath, env, now }).connected).toBe(false)
})

test("logout removes a corrupted local account file instead of leaving it stuck", async () => {
  const storagePath = tempFile()
  fs.writeFileSync(storagePath, "{not-json")
  const result = await logoutCyberNeurovaAccount({ storagePath, env: {}, fetchImpl: async () => { throw new Error("no network expected") } })
  expect(result).toEqual({ success: true, remoteRevoked: false })
  expect(fs.existsSync(storagePath)).toBe(false)
  expect(await logoutCyberNeurovaAccount({ storagePath, env: {}, fetchImpl: async () => { throw new Error("no network expected") } })).toEqual({ success: false, remoteRevoked: false })
})

test("rejects OAuth callback with invalid state before exchanging the authorization code", async () => {
  let handler: ((request: Request) => Response | Promise<Response>) | undefined
  let browserURL: URL | undefined
  let requests = 0
  const login = loginCyberNeurovaAccount({
    clientId: "cyberneurova_test_public_client",
    endpoints: {
      authorize: "https://mock.cyberneurova.test/authorize",
      token: "https://mock.cyberneurova.test/token",
      userinfo: "https://mock.cyberneurova.test/userinfo",
      revoke: "https://mock.cyberneurova.test/revoke",
    },
    fetchImpl: async () => { requests++; return Response.json({}) },
    openBrowser: async (url) => {
      browserURL = new URL(url)
      queueMicrotask(() => {
        void handler?.(new Request(`http://127.0.0.1:43211/callback?code=fake&state=wrong`))
      })
    },
    createServer: (callback) => {
      handler = callback
      return { port: 43211, stop() {} }
    },
    timeoutMs: 1000,
    requestTimeoutMs: 1000,
    storagePath: tempFile(),
  })
  await expect(login).rejects.toThrow(/OAuth CyberNeurova invalide/i)
  expect(browserURL?.searchParams.has("state")).toBe(true)
  expect(requests).toBe(0)
})

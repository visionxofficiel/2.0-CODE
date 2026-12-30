import type {
  BusEvent,
  CreateSessionInput,
  MessageInfo,
  PermissionReply,
  SessionInfo,
  ImageAttachment,
} from "@twocode/schema"

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = "ApiError"
    this.status = status
  }
}

export interface ProviderCredentialInfo {
  id: string
  provider: string
  label: string
  active: boolean
  updatedAt: number
}

export interface ChatGPTAccountInfo {
  id: string
  label: string
  active: boolean
  email?: string
  expiresAt: number
  updatedAt: number
}

export interface ConfigResponse {
  provider?: string
  providerName?: string
  model?: string
  baseURL?: string
  workspace?: string
  permissionMode?: string
  hasApiKey?: boolean
  apiKeySource?: string
  models?: { id: string; name: string }[]
  maxSteps?: number
  error?: string
}

export class ApiClient {
  readonly baseUrl: string
  readonly password?: string

  constructor(baseUrl: string, password?: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "")
    this.password = password
  }

  private buildHeaders(json: boolean): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json" }
    if (json) headers["Content-Type"] = "application/json"
    if (this.password) headers.Authorization = `Bearer ${this.password}`
    return headers
  }

  private async request<T>(method: string, route: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}${route}`, {
      method,
      headers: this.buildHeaders(body !== undefined),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) {
      let message = `HTTP ${response.status}`
      try {
        const data = (await response.json()) as { error?: string }
        if (data?.error) message = data.error
      } catch {
        const text = await response.text().catch(() => "")
        if (text) message = text.slice(0, 500)
      }
      throw new ApiError(message, response.status)
    }
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  }

  health() {
    return this.request<{ ok: boolean; name: string; version: string; workspace: string; time: string }>("GET", "/health")
  }

  getConfig() {
    return this.request<ConfigResponse>("GET", "/config")
  }

  getProviders() {
    return this.request<{
      providers: Array<{
        id: string
        name: string
        models: { id: string; name: string; contextWindow?: number }[]
        configured: boolean
        baseURL?: string
        support?: "implemented" | "custom" | "catalog-only"
        docs?: string
        discovery?: { source: "dynamic" | "fallback"; message?: string; fetchedAt?: number; cached?: boolean }
      }>
    }>("GET", "/providers")
  }

  getCyberNeurovaModels(mode: "api" | "plan" = "api", refresh = false) {
    const params = new URLSearchParams({ mode })
    if (refresh) params.set("refresh", "1")
    return this.request<{
      provider: string
      mode: "api" | "plan"
      configured: boolean
      source: "dynamic" | "fallback"
      cached: boolean
      fetchedAt: number
      error?: string
      message?: string
      models: { id: string; name: string; contextWindow?: number }[]
    }>("GET", `/providers/cyberneurova/models?${params.toString()}`)
  }

  getCyberNeurovaAuthStatus() {
    return this.request<{
      connected: boolean
      identity?: { sub: string; name?: string; email?: string; email_verified?: boolean; picture?: string }
      expiresAt?: number
      expired: boolean
      canRefresh: boolean
      clientIdConfigured: boolean
      modelsAccess: false
      note: string
    }>("GET", "/auth/cyberneurova/status")
  }

  refreshCyberNeurovaAuth() {
    return this.request<{
      connected: boolean
      identity?: { sub: string; name?: string; email?: string; email_verified?: boolean }
      expiresAt?: number
      expired: boolean
      canRefresh: boolean
      modelsAccess: false
      note: string
    }>("POST", "/auth/cyberneurova/refresh")
  }

  disconnectCyberNeurovaAccount() {
    return this.request<{ success: boolean; remoteRevoked: boolean }>("DELETE", "/auth/cyberneurova/account")
  }

  connectProvider(provider: string, apiKey: string, label?: string) {
    return this.request<{ provider: string; connected: boolean; credential?: ProviderCredentialInfo }>(
      "POST",
      `/provider-credentials/${encodeURIComponent(provider)}`,
      { apiKey, ...(label ? { label } : {}) },
    )
  }

  getProviderModels(provider: string, refresh = true) {
    return this.request<{
      provider: string
      configured: boolean
      source: "dynamic" | "fallback"
      cached?: boolean
      fetchedAt: number
      error?: string
      message?: string
      models: { id: string; name: string; contextWindow?: number }[]
    }>("GET", `/provider-credentials/${encodeURIComponent(provider)}/models${refresh ? "?refresh=1" : ""}`)
  }

  disconnectProvider(provider: string, credentialId?: string) {
    const suffix = credentialId ? `/${encodeURIComponent(credentialId)}` : ""
    return this.request<{ provider: string; connected: boolean; credentials?: ProviderCredentialInfo[] }>(
      "DELETE",
      `/provider-credentials/${encodeURIComponent(provider)}${suffix}`,
    )
  }

  getProviderCredentials(provider: string) {
    return this.request<{ provider: string; credentials: ProviderCredentialInfo[] }>(
      "GET",
      `/provider-credentials/${encodeURIComponent(provider)}`,
    )
  }

  setActiveProviderCredential(provider: string, credentialId: string) {
    return this.request<{ provider: string; activeId: string; credentials: ProviderCredentialInfo[] }>(
      "POST",
      `/provider-credentials/${encodeURIComponent(provider)}/active`,
      { credentialId },
    )
  }

  getChatGPTAccounts() {
    return this.request<{ activeId?: string; accounts: ChatGPTAccountInfo[] }>("GET", "/auth/chatgpt/accounts")
  }

  setActiveChatGPTAccount(accountId: string) {
    return this.request<{ activeId?: string; accounts: ChatGPTAccountInfo[] }>(
      "POST",
      "/auth/chatgpt/accounts/active",
      { accountId },
    )
  }

  disconnectChatGPTAccount(accountId: string) {
    return this.request<{
      success: boolean
      remoteRevoked: boolean
      activeId?: string
      accounts: ChatGPTAccountInfo[]
    }>("DELETE", `/auth/chatgpt/accounts/${encodeURIComponent(accountId)}`)
  }

  async listSessions(workspace?: string): Promise<SessionInfo[]> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""
    const data = await this.request<{ sessions: SessionInfo[] }>("GET", `/session${query}`)
    return data.sessions
  }

  getRecentPrompts(workspace?: string, limit = 100) {
    const params = new URLSearchParams({ limit: String(limit) })
    if (workspace) params.set("workspace", workspace)
    return this.request<{ prompts: string[] }>("GET", `/history/prompts?${params.toString()}`)
  }

  createSession(input: CreateSessionInput) {
    return this.request<SessionInfo>("POST", "/session", input)
  }

  getSession(sessionID: string) {
    return this.request<{ session: SessionInfo; messages: MessageInfo[] }>(
      "GET",
      `/session/${encodeURIComponent(sessionID)}`,
    )
  }

  updateSession(sessionID: string, patch: Partial<CreateSessionInput>) {
    return this.request<SessionInfo>("PATCH", `/session/${encodeURIComponent(sessionID)}`, patch)
  }

  deleteSession(sessionID: string) {
    return this.request<{ deleted: boolean }>("DELETE", `/session/${encodeURIComponent(sessionID)}`)
  }

  abortSession(sessionID: string) {
    return this.request<{ aborted: boolean }>("POST", `/session/${encodeURIComponent(sessionID)}/abort`)
  }

  undo(sessionID: string) {
    return this.request<{ path: string | null; action: "restored" | "removed" | "none" }>(
      "POST",
      `/session/${encodeURIComponent(sessionID)}/undo`,
    )
  }

  compact(sessionID: string) {
    return this.request<{ summary: string }>("POST", `/session/${encodeURIComponent(sessionID)}/compact`)
  }

  replyPermission(permissionID: string, reply: PermissionReply) {
    return this.request<{ ok: boolean }>("POST", `/permission/${encodeURIComponent(permissionID)}/reply`, { reply })
  }

  async *promptStream(sessionID: string, prompt: string, signal?: AbortSignal, attachments?: ImageAttachment[]): AsyncGenerator<BusEvent> {
    const response = await fetch(`${this.baseUrl}/session/${encodeURIComponent(sessionID)}/message`, {
      method: "POST",
      headers: {
        ...this.buildHeaders(true),
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ prompt, ...(attachments?.length ? { attachments } : {}) }),
      signal,
    })
    if (!response.ok) {
      let message = `HTTP ${response.status}`
      try {
        const data = (await response.json()) as { error?: string }
        if (data?.error) message = data.error
      } catch {
        const text = await response.text().catch(() => "")
        if (text) message = text.slice(0, 500)
      }
      throw new ApiError(message, response.status)
    }
    if (!response.body) return
    yield* this.readSse(response.body, signal)
  }

  async *eventStream(signal?: AbortSignal): AsyncGenerator<BusEvent> {
    const response = await fetch(`${this.baseUrl}/event`, {
      method: "GET",
      headers: {
        ...this.buildHeaders(false),
        Accept: "text/event-stream",
      },
      signal,
    })
    if (!response.ok || !response.body) {
      throw new ApiError(`Flux d'événements indisponible (HTTP ${response.status})`, response.status)
    }
    yield* this.readSse(response.body, signal)
  }

  private async *readSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<BusEvent> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    try {
      while (true) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let newline = buffer.indexOf("\n")
        while (newline !== -1) {
          const rawLine = buffer.slice(0, newline).replace(/\r$/, "")
          buffer = buffer.slice(newline + 1)
          newline = buffer.indexOf("\n")
          if (!rawLine || rawLine.startsWith(":") || !rawLine.startsWith("data:")) continue
          const payload = rawLine.slice(5).trim()
          if (!payload) continue
          let event: BusEvent
          try {
            event = JSON.parse(payload) as BusEvent
          } catch {
            continue
          }
          yield event
          if (event.type === "session.idle") return
        }
      }
      const tail = buffer.trim()
      if (tail.startsWith("data:")) {
        try {
          const event = JSON.parse(tail.slice(5).trim()) as BusEvent
          yield event
        } catch {
          // Ignore incomplete final event.
        }
      }
    } finally {
      try {
        reader.releaseLock()
      } catch {
        // Reader already released.
      }
      if (signal?.aborted) {
        // Best-effort cancel; stream may already be closed.
      }
    }
  }
}

export function createApi(baseUrl: string, password?: string): ApiClient {
  return new ApiClient(baseUrl, password)
}

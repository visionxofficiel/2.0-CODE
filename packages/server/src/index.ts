import path from "node:path"
import { Hono, type Context as HonoContext } from "hono"
import { Effect, ManagedRuntime, Result } from "effect"
import {
  APP_ROOT,
  Agent,
  AgentError,
  Bus,
  CYBERNEUROVA_FALLBACK_MODELS,
  CYBERNEUROVA_PROVIDER_API,
  CYBERNEUROVA_PROVIDER_PLAN,
  Database,
  Permission,
  cyberNeurovaAccountStatus,
  discoverCyberNeurovaModels,
  discoverProviderModels,
  getCachedProviderModels,
  getSavedCredential,
  logoutCyberNeurovaAccount,
  refreshCyberNeurovaAccount,
  setSavedCredential,
  deleteSavedCredential,
  listSavedCredentials,
  setActiveSavedCredential,
  activeChatGPTAccountId,
  listChatGPTAccounts,
  listChatGPTModels,
  logoutChatGPT,
  setActiveChatGPTAccount,
  listProviders,
  makeAppLayer,
  resolveConfig,
} from "@twocode/core"
import type { ResolvedConfig } from "@twocode/core"
import {
  CreateSessionInputSchema,
  PermissionReplyInputSchema,
  PromptInputSchema,
  UpdateSessionInputSchema,
  VERSION,
  type BusEvent,
} from "@twocode/schema"

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatZod(error: unknown): string {
  const issues = (error as { issues?: { path?: unknown[]; message?: string }[] }).issues
  if (!Array.isArray(issues)) return "Corps de requête invalide."
  return issues.map((issue) => `${issue.path?.join(".") || "corps"}: ${issue.message ?? "invalide"}`).join("; ")
}

async function readJson(c: HonoContext): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    return undefined
  }
}

function jsonError(c: HonoContext, message: string, status: 400 | 401 | 404 | 409 | 500 = 400) {
  return c.json({ error: message }, status)
}

const sseHeaders = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
}

async function discoverCyberNeurovaForProvider(workspace: string, providerId: string, bypassCache = false) {
  const mode = providerId === CYBERNEUROVA_PROVIDER_PLAN ? "plan" : "api"
  let config: ResolvedConfig | undefined
  try {
    config = resolveConfig({ workspace, provider: providerId })
  } catch {
    config = undefined
  }
  // La découverte déclenchée depuis /connect doit porter sur la clé active qui vient
  // d'être enregistrée, même si un fichier .env contient déjà une autre clé.
  const savedKey = getSavedCredential(providerId)
  const apiKey = savedKey ?? config?.apiKey
  const result = await discoverCyberNeurovaModels({
    mode,
    provider: providerId,
    baseURL: config?.baseURL,
    apiKey,
    bypassCache,
  })
  return { result, configured: Boolean(apiKey) }
}

async function discoverProviderModelsFor(workspace: string, providerId: string, bypassCache = false) {
  const info = listProviders(workspace).find((entry) => entry.id === providerId)
  const fallback = (error: string, message: string, models = info?.models ?? []) => ({
    provider: providerId,
    configured: info?.configured ?? false,
    source: "fallback" as const,
    cached: false,
    fetchedAt: Date.now(),
    error,
    message,
    models,
  })
  if (!info) return fallback("unknown_provider", "Fournisseur inconnu.", [])

  if (providerId === CYBERNEUROVA_PROVIDER_API || providerId === CYBERNEUROVA_PROVIDER_PLAN) {
    const { result, configured } = await discoverCyberNeurovaForProvider(workspace, providerId, bypassCache)
    return {
      provider: providerId,
      mode: providerId === CYBERNEUROVA_PROVIDER_PLAN ? "plan" : "api",
      configured,
      source: result.source,
      cached: result.cached,
      fetchedAt: result.fetchedAt,
      ...(result.error ? { error: result.error } : {}),
      ...(result.message ? { message: result.message } : {}),
      models: result.models,
    }
  }

  if (providerId === "chatgpt") {
    if (!info.configured) return fallback("not_connected", "Aucun compte ChatGPT connecté : lancez `2code auth login chatgpt`.", [])
    try {
      const models = await listChatGPTModels()
      return {
        provider: providerId,
        configured: true,
        source: "dynamic" as const,
        cached: false,
        fetchedAt: Date.now(),
        models,
      }
    } catch {
      return fallback("oauth_error", "Impossible de récupérer les modèles du compte ChatGPT actif pour le moment.", [])
    }
  }

  if (info.support === "catalog-only") {
    return fallback("catalog_only", "Fournisseur répertorié au catalogue : authentification non intégrée dans 2.0 CODE.", [])
  }
  if (!info.configured) {
    return fallback("missing_key", "Aucune clé API enregistrée pour ce fournisseur : modèles de secours affichés.")
  }

  let config: ResolvedConfig
  try {
    config = resolveConfig({ workspace, provider: providerId })
  } catch {
    return fallback("config_error", "Configuration incomplète pour ce fournisseur : modèles de secours affichés.")
  }
  // Comme pour CyberNeurova, on privilégie la clé active enregistrée dans l'app
  // pour que la liste corresponde exactement à la clé qui vient d'être ajoutée.
  const savedKey = getSavedCredential(providerId)
  const result = await discoverProviderModels({
    provider: providerId,
    baseURL: config.baseURL,
    apiKey: savedKey ?? config.apiKey,
    headers: config.headers,
    fallbackModels: info.models,
    bypassCache,
  })
  return {
    provider: providerId,
    configured: true,
    source: result.source,
    cached: result.cached,
    fetchedAt: result.fetchedAt,
    ...(result.error ? { error: result.error } : {}),
    ...(result.message ? { message: result.message } : {}),
    models: result.models,
  }
}

function cyberNeurovaProviderIdFromMode(raw: string | undefined): string | undefined {
  const mode = (raw ?? "api").trim().toLowerCase()
  if (["api", "openroute", "key"].includes(mode)) return CYBERNEUROVA_PROVIDER_API
  if (["plan", "harness", "harness-key"].includes(mode)) return CYBERNEUROVA_PROVIDER_PLAN
  return undefined
}

function createHono(workspace: string, runtime: any, password?: string): Hono {
  // Charge .env (global, application, workspace) pour les routes qui lisent process.env
  // directement, notamment l’OAuth CyberNeurova (client_id / client_secret).
  listProviders(workspace)
  const app = new Hono()
  const encoder = new TextEncoder()

  app.use("*", async (c, next) => {
    if (password && c.req.path !== "/health") {
      const auth = c.req.header("authorization") ?? ""
      const provided = auth.startsWith("Bearer ")
        ? auth.slice(7)
        : c.req.header("x-2code-password") ?? ""
      if (provided !== password) {
        return c.json({ error: "Non autorisé : mot de passe serveur requis." }, 401)
      }
    }
    await next()
  })

  app.get("/health", (c) =>
    c.json({
      ok: true,
      name: "2.0 CODE",
      version: VERSION,
      workspace,
      time: new Date().toISOString(),
    }),
  )

  app.get("/config", (c) => {
    try {
      const config = resolveConfig({ workspace })
      return c.json({
        provider: config.provider,
        providerName: config.providerName,
        model: config.model,
        baseURL: config.baseURL,
        workspace: config.workspace,
        permissionMode: config.permissionMode,
        hasApiKey: Boolean(config.apiKey),
        apiKeySource: config.apiKeySource,
        models: config.models,
        maxSteps: config.maxSteps,
      })
    } catch (error) {
      return c.json({
        provider: "gemini",
        workspace,
        error: errorText(error),
      })
    }
  })

  app.get("/providers", async (c) => {
    const providers = listProviders(workspace)
    const chatgpt = providers.find((provider) => provider.id === "chatgpt")
    if (chatgpt?.configured) {
      try {
        chatgpt.models = await listChatGPTModels()
      } catch {
        // Le reste des fournisseurs reste disponible si le catalogue ChatGPT est momentanément inaccessible.
      }
    }
    for (const provider of providers) {
      if (provider.id === CYBERNEUROVA_PROVIDER_API || provider.id === CYBERNEUROVA_PROVIDER_PLAN) {
        if (!provider.configured) continue
        try {
          const { result } = await discoverCyberNeurovaForProvider(workspace, provider.id)
          const custom = provider.models.filter(
            (model) => !CYBERNEUROVA_FALLBACK_MODELS.some((fallback) => fallback.id === model.id),
          )
          provider.models = [
            ...custom.filter((model) => !result.models.some((entry) => entry.id === model.id)),
            ...result.models,
          ]
          provider.discovery = {
            source: result.source,
            ...(result.message ? { message: result.message } : {}),
            fetchedAt: result.fetchedAt,
            cached: result.cached,
          }
        } catch {
          // Ne bloque jamais /providers : les modèles de secours du preset restent affichés.
        }
        continue
      }
      if (provider.id === "chatgpt" || !provider.configured || provider.support === "catalog-only") continue
      try {
        const config = resolveConfig({ workspace, provider: provider.id })
        const savedKey = getSavedCredential(provider.id)
        const cached = getCachedProviderModels(config.baseURL, savedKey ?? config.apiKey)
        if (cached) {
          provider.models = cached.models
          provider.discovery = {
            source: "dynamic",
            fetchedAt: cached.fetchedAt,
            cached: true,
          }
        }
      } catch {
        // Un cache absent ou une configuration incomplète ne doit pas bloquer le catalogue.
      }
    }
    return c.json({ providers })
  })

  app.get("/providers/cyberneurova/models", async (c) => {
    const providerId = cyberNeurovaProviderIdFromMode(c.req.query("mode"))
    if (!providerId) return jsonError(c, "Mode CyberNeurova inconnu (utilisez api ou plan).", 400)
    const refreshParam = (c.req.query("refresh") ?? "").toLowerCase()
    const bypassCache = refreshParam === "1" || refreshParam === "true"
    const { result, configured } = await discoverCyberNeurovaForProvider(workspace, providerId, bypassCache)
    return c.json({
      provider: providerId,
      mode: providerId === CYBERNEUROVA_PROVIDER_PLAN ? "plan" : "api",
      configured,
      source: result.source,
      cached: result.cached,
      fetchedAt: result.fetchedAt,
      ...(result.error ? { error: result.error } : {}),
      ...(result.message ? { message: result.message } : {}),
      models: result.models,
    })
  })

  app.get("/auth/cyberneurova/status", (c) => c.json(cyberNeurovaAccountStatus()))

  app.post("/auth/cyberneurova/refresh", async (c) => {
    try {
      return c.json(await refreshCyberNeurovaAccount())
    } catch (error) {
      return jsonError(c, errorText(error), 400)
    }
  })

  app.delete("/auth/cyberneurova/account", async (c) => {
    try {
      const result = await logoutCyberNeurovaAccount()
      return c.json({ ...result, account: cyberNeurovaAccountStatus() })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.get("/provider-credentials/:provider", (c) => {
    const provider = c.req.param("provider")
    try {
      return c.json({ provider, credentials: listSavedCredentials(provider) })
    } catch {
      return jsonError(c, "Impossible de lire les identifiants du fournisseur.", 400)
    }
  })

  app.get("/provider-credentials/:provider/models", async (c) => {
    const provider = c.req.param("provider")
    const info = listProviders(workspace).find((entry) => entry.id === provider)
    if (!info) return jsonError(c, "Fournisseur inconnu.", 404)
    if (info.support === "catalog-only") {
      return jsonError(c, "Fournisseur répertorié au catalogue : authentification non intégrée dans 2.0 CODE.", 400)
    }
    const refreshParam = (c.req.query("refresh") ?? "").toLowerCase()
    const bypassCache = refreshParam === "1" || refreshParam === "true"
    return c.json(await discoverProviderModelsFor(workspace, provider, bypassCache))
  })

  app.post("/provider-credentials/:provider", async (c) => {
    const body = await readJson(c)
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonError(c, "Corps de requête invalide.", 400)
    }
    const payload = body as { apiKey?: unknown; label?: unknown }
    const apiKey = payload.apiKey
    if (typeof apiKey !== "string" || apiKey.trim().length === 0 || apiKey.length > 8192) {
      return jsonError(c, "apiKey doit être une chaîne non vide de 8192 caractères maximum.", 400)
    }
    if (payload.label !== undefined && typeof payload.label !== "string") {
      return jsonError(c, "label doit être une chaîne.", 400)
    }
    const provider = c.req.param("provider")
    try {
      const providerInfo = listProviders(workspace).find((entry) => entry.id === provider)
      const label = (payload.label as string | undefined)?.trim() || providerInfo?.name || provider
      const credential = setSavedCredential(provider, apiKey, { label })
      return c.json({ provider, connected: true, credential })
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        return jsonError(c, error.message, 400)
      }
      return jsonError(c, "Impossible d'enregistrer les identifiants du fournisseur.", 500)
    }
  })

  app.post("/provider-credentials/:provider/active", async (c) => {
    const body = await readJson(c)
    const credentialId = body && typeof body === "object" && !Array.isArray(body)
      ? (body as { credentialId?: unknown }).credentialId
      : undefined
    if (typeof credentialId !== "string" || !credentialId.trim()) {
      return jsonError(c, "credentialId doit être une chaîne non vide.", 400)
    }
    const provider = c.req.param("provider")
    try {
      const active = setActiveSavedCredential(provider, credentialId)
      return c.json({ provider, activeId: active.id, credentials: listSavedCredentials(provider) })
    } catch (error) {
      const message = errorText(error)
      return jsonError(c, message, message.includes("introuvable") ? 404 : 400)
    }
  })

  app.delete("/provider-credentials/:provider/:credentialId", (c) => {
    const provider = c.req.param("provider")
    const credentialId = c.req.param("credentialId")
    try {
      const deleted = deleteSavedCredential(provider, credentialId)
      if (!deleted) return jsonError(c, "Clé enregistrée introuvable.", 404)
      const credentials = listSavedCredentials(provider)
      return c.json({ provider, connected: credentials.length > 0, deleted: credentialId, credentials })
    } catch (error) {
      if (error instanceof TypeError) return jsonError(c, error.message, 400)
      return jsonError(c, "Impossible de supprimer les identifiants du fournisseur.", 500)
    }
  })

  app.delete("/provider-credentials/:provider", async (c) => {
    const provider = c.req.param("provider")
    try {
      await deleteSavedCredential(provider)
      return c.json({ provider, connected: false })
    } catch {
      return jsonError(c, "Impossible de supprimer les identifiants du fournisseur.", 500)
    }
  })

  app.get("/auth/chatgpt/accounts", (c) => {
    return c.json({ activeId: activeChatGPTAccountId(), accounts: listChatGPTAccounts() })
  })

  app.post("/auth/chatgpt/accounts/active", async (c) => {
    const body = await readJson(c)
    const accountId = body && typeof body === "object" && !Array.isArray(body)
      ? (body as { accountId?: unknown }).accountId
      : undefined
    if (typeof accountId !== "string" || !accountId.trim()) {
      return jsonError(c, "accountId doit être une chaîne non vide.", 400)
    }
    if (!setActiveChatGPTAccount(accountId)) {
      return jsonError(c, "Compte ChatGPT introuvable.", 404)
    }
    return c.json({ activeId: activeChatGPTAccountId(), accounts: listChatGPTAccounts() })
  })

  app.delete("/auth/chatgpt/accounts/:id", async (c) => {
    try {
      const accountId = c.req.param("id")
      const result = await logoutChatGPT(accountId)
      if (!result.success) return jsonError(c, "Compte ChatGPT introuvable.", 404)
      return c.json({
        ...result,
        activeId: activeChatGPTAccountId(),
        accounts: listChatGPTAccounts(),
      })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.get("/session", async (c) => {
    try {
      const db = await runtime.runPromise(Database)
      const filterWorkspace = c.req.query("workspace")
      let sessions = db.listSessions()
      if (filterWorkspace) {
        const resolved = path.resolve(filterWorkspace)
        sessions = sessions.filter((session: { workspace: string }) => session.workspace === resolved)
      }
      return c.json({ sessions })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.get("/history/prompts", async (c) => {
    try {
      const db = await runtime.runPromise(Database)
      const rawLimit = Number(c.req.query("limit") ?? 100)
      const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(500, rawLimit)) : 100
      const workspace = c.req.query("workspace")
      const prompts = db.getRecentPrompts(limit, workspace)
      return c.json({ prompts: prompts.map((prompt: { content: string }) => prompt.content) })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.post("/session", async (c) => {
    const parsed = CreateSessionInputSchema.safeParse(await readJson(c))
    if (!parsed.success) return jsonError(c, formatZod(parsed.error), 400)
    try {
      const agent = await runtime.runPromise(Agent)
      const session = await runtime.runPromise(
        agent.createSession({ ...parsed.data, workspace: parsed.data.workspace ?? workspace }),
      )
      return c.json(session, 201)
    } catch (error) {
      return jsonError(c, errorText(error), error instanceof AgentError ? 400 : 500)
    }
  })

  app.get("/session/:id", async (c) => {
    try {
      const db = await runtime.runPromise(Database)
      const session = db.getSession(c.req.param("id"))
      if (!session) return jsonError(c, "Session introuvable.", 404)
      return c.json({ session, messages: db.getMessages(session.id) })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.get("/session/:id/messages", async (c) => {
    try {
      const db = await runtime.runPromise(Database)
      const session = db.getSession(c.req.param("id"))
      if (!session) return jsonError(c, "Session introuvable.", 404)
      return c.json({ messages: db.getMessages(session.id) })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.patch("/session/:id", async (c) => {
    const parsed = UpdateSessionInputSchema.safeParse(await readJson(c))
    if (!parsed.success) return jsonError(c, formatZod(parsed.error), 400)
    try {
      const agent = await runtime.runPromise(Agent)
      const updated = await runtime.runPromise(agent.updateSession(c.req.param("id"), parsed.data))
      if (!updated) return jsonError(c, "Session introuvable.", 404)
      return c.json(updated)
    } catch (error) {
      return jsonError(c, errorText(error), error instanceof AgentError ? 400 : 500)
    }
  })

  app.delete("/session/:id", async (c) => {
    try {
      const agent = await runtime.runPromise(Agent)
      const deleted = await runtime.runPromise(agent.deleteSession(c.req.param("id")))
      if (!deleted) return jsonError(c, "Session introuvable.", 404)
      return c.json({ deleted: true })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.post("/session/:id/abort", async (c) => {
    try {
      const sessionID = c.req.param("id")
      const db = await runtime.runPromise(Database)
      if (!db.getSession(sessionID)) return jsonError(c, "Session introuvable.", 404)
      const agent = await runtime.runPromise(Agent)
      const aborted = await runtime.runPromise(agent.abort(sessionID))
      return c.json({ aborted })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.post("/session/:id/undo", async (c) => {
    try {
      const agent = await runtime.runPromise(Agent)
      const result = await runtime.runPromise(agent.undo(c.req.param("id")))
      return c.json(result)
    } catch (error) {
      return jsonError(c, errorText(error), error instanceof AgentError ? 400 : 500)
    }
  })

  app.post("/session/:id/compact", async (c) => {
    try {
      const agent = await runtime.runPromise(Agent)
      const summary = await runtime.runPromise(agent.compact(c.req.param("id")))
      return c.json({ summary })
    } catch (error) {
      return jsonError(c, errorText(error), error instanceof AgentError ? 400 : 500)
    }
  })

  app.post("/session/:id/message", async (c) => {
    const sessionID = c.req.param("id")
    const parsed = PromptInputSchema.safeParse(await readJson(c))
    if (!parsed.success) return jsonError(c, formatZod(parsed.error), 400)
    if (!parsed.data.prompt.trim()) return jsonError(c, "Le message est vide.", 400)
    try {
      const db = await runtime.runPromise(Database)
      if (!db.getSession(sessionID)) return jsonError(c, "Session introuvable.", 404)
      const agentCheck = await runtime.runPromise(Agent)
      if (await runtime.runPromise(agentCheck.isActive(sessionID))) {
        return jsonError(c, "Cette session est déjà en cours d'exécution. Attendez ou annulez-la.", 409)
      }

      const bus = await runtime.runPromise(Bus)
      let closed = false
      let finished = false
      let unsubscribe: (() => void) | undefined
      let heartbeat: ReturnType<typeof setInterval> | undefined
      let streamController: ReadableStreamDefaultController<Uint8Array> | undefined

      const cleanup = (abortRun: boolean) => {
        if (closed) return
        closed = true
        try {
          unsubscribe?.()
        } catch {
          // Ignore.
        }
        if (heartbeat) clearInterval(heartbeat)
        if (abortRun && !finished) {
          void runtime
            .runPromise(
              Effect.gen(function* () {
                const agent = yield* Agent
                yield* agent.abort(sessionID)
              }),
            )
            .catch(() => undefined)
        }
      }

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          const send = (event: BusEvent) => {
            if (closed || !streamController) return
            try {
              streamController.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
            } catch {
              cleanup(false)
            }
          }

          unsubscribe = bus.listen((event: BusEvent) => {
            if ((event.properties as { sessionID?: string }).sessionID !== sessionID) return
            send(event)
            if (event.type === "session.idle") {
              finished = true
              closed = true
              try {
                unsubscribe?.()
              } catch {
                // Ignore.
              }
              if (heartbeat) clearInterval(heartbeat)
              try {
                streamController?.close()
              } catch {
                // Already closed.
              }
            }
          })

          heartbeat = setInterval(() => {
            if (closed || !streamController) return
            try {
              streamController.enqueue(encoder.encode(": ping\n\n"))
            } catch {
              // Stream already closed.
            }
          }, 10_000)

          const program = Effect.gen(function* () {
            const agent = yield* Agent
            const outcome = yield* Effect.result(agent.prompt(sessionID, parsed.data.prompt, parsed.data.attachments))
            if (Result.isFailure(outcome)) {
              // Agent.prompt publie déjà session.error puis session.idle (via son cleanup)
              // avant de renvoyer l'échec : ne pas dupliquer ces événements sur le bus.
            }
          })

          try {
            runtime.runFork(program)
          } catch (error) {
            void runtime
              .runPromise(
                Effect.gen(function* () {
                  const bus2 = yield* Bus
                  yield* bus2.publish({ type: "session.error", properties: { sessionID, error: errorText(error) } })
                  yield* bus2.publish({ type: "session.idle", properties: { sessionID } })
                }),
              )
              .catch(() => undefined)
          }
        },
        cancel() {
          cleanup(true)
        },
      })

      return new Response(stream, { headers: sseHeaders })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  const replyPermission = async (c: HonoContext) => {
    const permissionID = c.req.param("id")
    if (!permissionID) return jsonError(c, "Permission inconnue.", 404)
    const parsed = PermissionReplyInputSchema.safeParse(await readJson(c))
    if (!parsed.success) return jsonError(c, formatZod(parsed.error), 400)
    try {
      const permission = await runtime.runPromise(Permission)
      const ok = await runtime.runPromise(permission.reply(permissionID, parsed.data.reply))
      if (!ok) return jsonError(c, "Demande de permission introuvable ou expirée.", 404)
      return c.json({ ok: true, permissionID, reply: parsed.data.reply })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  }
  app.post("/permission/:id/reply", replyPermission)
  app.post("/permission/:id", replyPermission)

  app.get("/event", async (c) => {
    try {
      const bus = await runtime.runPromise(Bus)
      let closed = false
      let unsubscribe: (() => void) | undefined
      let heartbeat: ReturnType<typeof setInterval> | undefined
      let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          const sendRaw = (text: string) => {
            if (closed || !streamController) return
            try {
              streamController.enqueue(encoder.encode(text))
            } catch {
              closed = true
            }
          }
          sendRaw(`data: ${JSON.stringify({ type: "server.connected", properties: {} })}\n\n`)
          unsubscribe = bus.listen((event: BusEvent) => {
            sendRaw(`data: ${JSON.stringify(event)}\n\n`)
          })
          heartbeat = setInterval(() => sendRaw(": ping\n\n"), 10_000)
        },
        cancel() {
          closed = true
          try {
            unsubscribe?.()
          } catch {
            // Ignore.
          }
          if (heartbeat) clearInterval(heartbeat)
        },
      })
      return new Response(stream, { headers: sseHeaders })
    } catch (error) {
      return jsonError(c, errorText(error), 500)
    }
  })

  app.notFound((c) => c.json({ error: `Route inconnue : ${c.req.method} ${c.req.path}` }, 404))
  app.onError((error, c) => c.json({ error: errorText(error) }, 500))

  return app
}

export interface ServerOptions {
  workspace?: string
  port?: number
  hostname?: string
  dbPath?: string
  password?: string
}

export interface RunningServer {
  url: string
  port: number
  app: Hono
  stop: () => Promise<void>
}

export async function startServer(options: ServerOptions = {}): Promise<RunningServer> {
  const workspace = path.resolve(options.workspace ?? process.cwd())
  const hostname = options.hostname ?? "127.0.0.1"
  const runtime = ManagedRuntime.make(makeAppLayer(options.dbPath))
  await runtime.runPromise(Effect.void)
  const app = createHono(workspace, runtime, options.password)
  const server = Bun.serve({
    port: options.port ?? 4096,
    hostname,
    fetch: (request) => app.fetch(request),
  })
  const displayHost = hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname
  const port = server.port ?? options.port ?? 4096
  const url = `http://${displayHost}:${port}`
  return {
    url,
    port,
    app,
    stop: async () => {
      await server.stop(true)
      await runtime.dispose()
    },
  }
}

export { createHono, APP_ROOT }

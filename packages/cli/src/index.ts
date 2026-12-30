#!/usr/bin/env bun
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline"
import pc from "picocolors"
import {
  APP_ROOT,
  CYBERNEUROVA_ACCOUNT_NOTE,
  CYBERNEUROVA_ACCOUNT_PROVIDER,
  CyberNeurovaAuthError,
  ConfigError,
  PROVIDERS,
  cyberNeurovaAccountStatus,
  deleteSavedCredential,
  discoverCyberNeurovaModels,
  getModernToolStatus,
  globalDir,
  listChatGPTAccounts,
  listSavedCredentials,
  listProviders,
  loginCyberNeurovaAccount,
  logoutCyberNeurovaAccount,
  openDatabase,
  readCyberNeurovaOAuthConfig,
  refreshCyberNeurovaAccount,
  resolveConfig,
  setActiveChatGPTAccount,
  setActiveSavedCredential,
  setSavedCredential,
  streamChat,
  loginChatGPT,
  logoutChatGPT,
  type CyberNeurovaAccountStatus,
} from "@twocode/core"
import { startServer, type RunningServer } from "@twocode/server"
import {
  VERSION,
  type BusEvent,
  type PermissionReply,
  type PermissionRequest,
  type SessionInfo,
} from "@twocode/schema"
import { ApiClient, createApi } from "./client"
import { PlainRenderer, clipText, describePermission, printHelp } from "./output"

const KNOWN_COMMANDS = new Set(["run", "mini", "serve", "sessions", "doctor", "tui", "auth", "connect", "help", "version"])

function resolveTuiEntry(): string | null {
  const executableDir = path.dirname(process.execPath)
  const candidates = [
    process.env.TWOCODE_TUI_ENTRY ? path.resolve(process.env.TWOCODE_TUI_ENTRY) : undefined,
    // Exécutable compilé : <app>/2.0-code(.exe) + <app>/dist/tui/index.js.
    path.resolve(executableDir, "dist", "tui", "index.js"),
    // Compatibilité si l’exécutable est directement placé dans <app>/dist.
    path.resolve(executableDir, "tui", "index.js"),
    // Distribution compilée : <app>/dist/2code.js + <app>/dist/tui/index.js
    path.resolve(import.meta.dir, "tui", "index.js"),
    // Dépôt : packages/cli/src/index.ts -> packages/tui/dist/index.js
    path.resolve(import.meta.dir, "../../tui/dist/index.js"),
    path.resolve(APP_ROOT, "packages/tui/dist/index.js"),
  ].filter((candidate): candidate is string => Boolean(candidate))
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

interface Flags {
  provider?: string
  model?: string
  baseURL?: string
  workspace?: string
  session?: string
  server?: string
  password?: string
  port?: string
  host?: string
  maxSteps?: string
  auto?: boolean
  readonly?: boolean
  ask?: boolean
  verbose?: boolean
  json?: boolean
  help?: boolean
  versionFlag?: boolean
  ping?: boolean
  keyStdin?: boolean
  prompt?: string
  title?: string
  mode?: string
  label?: string
  add?: boolean
}

interface Parsed {
  command: string
  positionals: string[]
  flags: Flags
}

function parseArgs(argv: string[]): Parsed {
  const flags: Flags = {}
  const positionals: string[] = []
  let command = ""
  const valueFlags = new Set([
    "provider",
    "model",
    "base-url",
    "workspace",
    "session",
    "server",
    "password",
    "port",
    "host",
    "max-steps",
    "prompt",
    "title",
    "mode",
    "label",
  ])
  const boolFlags: Record<string, keyof Flags> = {
    auto: "auto",
    readonly: "readonly",
    ask: "ask",
    verbose: "verbose",
    json: "json",
    help: "help",
    version: "versionFlag",
    ping: "ping",
    "key-stdin": "keyStdin",
    add: "add",
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "-h") {
      flags.help = true
      continue
    }
    if (arg === "-v") {
      flags.versionFlag = true
      continue
    }
    if (arg === "-p") {
      const value = argv[++i]
      if (value === undefined) throw new Error("Option -p : valeur manquante")
      flags.prompt = value
      continue
    }
    if (arg.startsWith("--")) {
      let name = arg.slice(2)
      let inlineValue: string | undefined
      const eq = name.indexOf("=")
      if (eq !== -1) {
        inlineValue = name.slice(eq + 1)
        name = name.slice(0, eq)
      }
      if (name in boolFlags) {
        ;(flags as Record<string, unknown>)[boolFlags[name]] = true
        continue
      }
      if (valueFlags.has(name)) {
        const value = inlineValue ?? argv[++i]
        if (value === undefined) throw new Error(`Option --${name} : valeur manquante`)
        const key = name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
        ;(flags as Record<string, unknown>)[key] = value
        continue
      }
      throw new Error(`Option inconnue : --${name}`)
    }
    if (arg.startsWith("-") && arg.length > 1) {
      throw new Error(`Option inconnue : ${arg}`)
    }
    if (!command && KNOWN_COMMANDS.has(arg)) {
      command = arg
      continue
    }
    if (!command) {
      command = "run"
    }
    positionals.push(arg)
  }
  if (!command) command = "default"
  if (flags.auto && flags.readonly) throw new Error("--auto et --readonly sont incompatibles")
  return { command, positionals, flags }
}

function explicitPermissionMode(flags: Flags): "auto" | "readonly" | "ask" | undefined {
  if (flags.auto) return "auto"
  if (flags.readonly) return "readonly"
  if (flags.ask) return "ask"
  return undefined
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function resolveWorkspace(flags: Flags): string {
  return path.resolve(flags.workspace ?? process.cwd())
}

interface ClientSession {
  client: ApiClient
  workspace: string
  server?: RunningServer
}

async function acquireClient(flags: Flags, workspace: string): Promise<ClientSession> {
  if (flags.baseURL) process.env.TWOCODE_BASE_URL = flags.baseURL
  if (flags.server) {
    const password = flags.password ?? process.env.TWOCODE_SERVER_PASSWORD
    return { client: createApi(flags.server, password), workspace }
  }
  const server = await startServer({ workspace, port: 0 })
  return { client: createApi(server.url), workspace, server }
}

async function releaseClient(ctx: ClientSession): Promise<void> {
  if (ctx.server) await ctx.server.stop()
}

async function ensureSession(
  client: ApiClient,
  workspace: string,
  flags: Flags,
  options: { newTitle?: string; interactive?: boolean } = {},
): Promise<SessionInfo> {
  const explicitMode = explicitPermissionMode(flags)
  if (flags.session) {
    const data = await client.getSession(flags.session)
    const patch: { provider?: string; model?: string; permissionMode?: "ask" | "auto" | "readonly" } = {}
    if (flags.provider) patch.provider = flags.provider
    if (flags.model) patch.model = flags.model
    if (explicitMode) patch.permissionMode = explicitMode
    if (Object.keys(patch).length > 0) {
      return client.updateSession(flags.session, patch)
    }
    return data.session
  }
  return client.createSession({
    workspace,
    provider: flags.provider,
    model: flags.model,
    permissionMode: explicitMode,
    title: options.newTitle ?? flags.title,
  })
}

function printTable(rows: string[][], headers: string[]) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)))
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ")
  process.stdout.write(pc.bold(line(headers)) + "\n")
  for (const row of rows) process.stdout.write(line(row) + "\n")
}

// ---------------------------------------------------------------------------
// run (one-shot)
// ---------------------------------------------------------------------------
async function commandRun(parsed: Parsed): Promise<number> {
  const { flags } = parsed
  const prompt = flags.prompt ?? parsed.positionals.join(" ").trim()
  if (!prompt) {
    process.stderr.write(`${pc.red("✗ Prompt manquant.")} Utilisez : 2code run "votre demande" (ou --prompt "...")\n`)
    return 2
  }
  const workspace = resolveWorkspace(flags)
  let ctx: ClientSession | undefined
  try {
    ctx = await acquireClient(flags, workspace)
  } catch (error) {
    process.stderr.write(`${pc.red("✗ Démarrage du serveur impossible :")} ${errorText(error)}\n`)
    return 1
  }
  try {
    let session: SessionInfo
    try {
      session = await ensureSession(ctx.client, workspace, flags, { newTitle: flags.title })
    } catch (error) {
      process.stderr.write(`${pc.red("✗ Création de session impossible :")} ${errorText(error)}\n`)
      return 1
    }
    if (flags.verbose) {
      process.stdout.write(
        pc.gray(`session ${session.id} · ${session.provider}/${session.model} · ${session.permissionMode} · ${session.workspace}\n`),
      )
    }
    const renderer = new PlainRenderer({ verbose: flags.verbose })
    let hasError = false
    let aborted = false
    try {
      for await (const event of ctx.client.promptStream(session.id, prompt)) {
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(event)}\n`)
        } else {
          renderer.onEvent(event)
        }
        if (event.type === "permission.asked") {
          const request = event.properties.request
          if (!flags.json) {
            renderer.system(`Permission demandée : ${describePermission(request)}`)
            renderer.system("Mode non interactif : permission refusée. Relancez avec --auto pour l'autoriser.")
          }
          try {
            await ctx.client.replyPermission(request.id, "reject")
          } catch (error) {
            if (!flags.json) renderer.error(errorText(error))
          }
        } else if (event.type === "session.error") {
          hasError = true
        } else if (event.type === "session.aborted") {
          aborted = true
        }
      }
    } catch (error) {
      if (!flags.json) renderer.error(errorText(error))
      else process.stderr.write(`${errorText(error)}\n`)
      hasError = true
    }
    if (!flags.json) renderer.finish()
    return hasError || aborted ? 1 : 0
  } finally {
    await releaseClient(ctx)
  }
}

// ---------------------------------------------------------------------------
// mini (line REPL)
// ---------------------------------------------------------------------------
async function runMini(ctx: ClientSession, flags: Flags): Promise<number> {
  const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY)
  let session: SessionInfo
  try {
    session = await ensureSession(ctx.client, ctx.workspace, flags)
  } catch (error) {
    process.stderr.write(`${pc.red("✗ Impossible de créer/reprendre la session :")} ${errorText(error)}\n`)
    return 1
  }

  const renderer = new PlainRenderer({ verbose: flags.verbose })
  let busy = false
  let pendingResolver: ((line: string) => void) | null = null
  const lineQueue: string[] = []
  let processingQueue = false
  let currentAbort: AbortController | null = null
  let closing = false
  let inputClosed = false
  let resolveRun: (() => void) | null = null
  const runDone = new Promise<void>((resolve) => {
    resolveRun = resolve
  })

  const maybeFinish = () => {
    if (!processingQueue && !pendingResolver && (closing || (inputClosed && lineQueue.length === 0))) {
      resolveRun?.()
    }
  }

  process.stdout.write(
    `${pc.bold(pc.cyan("2.0 CODE"))} ${pc.gray("· REPL")} · ${pc.gray(`${session.provider}/${session.model}`)} · ${pc.gray(session.permissionMode)} · ${pc.gray(session.workspace)}\n`,
  )
  process.stdout.write(pc.gray(`Session ${session.id} — ${session.title}\n`))
  process.stdout.write(pc.gray("Tapez votre demande, ou /help pour les commandes.\n\n"))

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: tty,
  })

  const prompt = () => {
    if (tty && !closing) {
      process.stdout.write(`${pc.cyan("›")} `)
    }
  }

  const askLine = (query: string): Promise<string> => {
    process.stdout.write(query)
    if (lineQueue.length > 0) {
      return Promise.resolve(lineQueue.shift()!)
    }
    return new Promise((resolve) => {
      pendingResolver = resolve
    })
  }

  const refreshSession = async () => {
    try {
      const data = await ctx.client.getSession(session.id)
      session = data.session
    } catch {
      // Keep previous copy if refresh fails.
    }
  }

  const handleSlash = async (line: string): Promise<void> => {
    const [cmd, ...rest] = line.slice(1).trim().split(/\s+/)
    const arg = rest.join(" ").trim()
    switch ((cmd ?? "").toLowerCase()) {
      case "help":
        process.stdout.write(`${pc.gray(`Commandes : /help /new /sessions /session <id> /model [provider/model] /tokens /auto /readonly /ask /undo /compact /permissions /title <texte> /id /exit`)}\n`)
        break
      case "exit":
      case "quit":
        closing = true
        lineQueue.length = 0
        rl.close()
        maybeFinish()
        return
      case "new": {
        session = await ctx.client.createSession({
          workspace: ctx.workspace,
          provider: session.provider,
          model: session.model,
          permissionMode: session.permissionMode,
        })
        renderer.system(`Nouvelle session ${session.id} — ${session.title} (${session.provider}/${session.model}, ${session.permissionMode})`)
        break
      }
      case "sessions": {
        const sessions = await ctx.client.listSessions()
        if (sessions.length === 0) {
          renderer.system("Aucune session.")
        } else {
          for (const item of sessions.slice(0, 30)) {
            const marker = item.id === session.id ? pc.green("●") : " "
            const date = new Date(item.updatedAt).toLocaleString()
            process.stdout.write(
              `${marker} ${pc.bold(item.id)} ${pc.gray(`${item.provider}/${item.model} ${item.permissionMode} · ${date}`)} — ${item.title}${item.workspace !== ctx.workspace ? pc.gray(` · ${item.workspace}`) : ""}\n`,
            )
          }
        }
        break
      }
      case "session": {
        if (!arg) {
          renderer.system(`Session courante : ${session.id} — ${session.title} (${session.provider}/${session.model}, ${session.permissionMode})`)
          break
        }
        const data = await ctx.client.getSession(arg)
        session = data.session
        renderer.system(`Session reprise : ${session.id} — ${session.title} (${session.provider}/${session.model}, ${session.permissionMode}) · ${data.messages.length} message(s)`)
        break
      }
      case "model": {
        if (!arg) {
          renderer.system(`Modèle courant : ${session.provider}/${session.model}`)
          break
        }
        let provider: string | undefined
        let model = arg
        const firstSlash = arg.indexOf("/")
        if (firstSlash > 0) {
          const candidate = arg.slice(0, firstSlash)
          if (candidate in PROVIDERS) {
            provider = candidate
            model = arg.slice(firstSlash + 1)
          }
        }
        const updated = await ctx.client.updateSession(session.id, { provider, model })
        session = updated
        renderer.system(`Modèle : ${session.provider}/${session.model}`)
        break
      }
      case "tokens": {
        await refreshSession()
        renderer.system(`Tokens — entrée : ${session.inputTokens} · sortie : ${session.outputTokens} · total : ${session.inputTokens + session.outputTokens}`)
        break
      }
      case "auto":
      case "readonly":
      case "ask": {
        const mode = cmd.toLowerCase() as "auto" | "readonly" | "ask"
        session = await ctx.client.updateSession(session.id, { permissionMode: mode })
        renderer.system(`Mode permissions : ${session.permissionMode}`)
        break
      }
      case "undo": {
        const result = await ctx.client.undo(session.id)
        if (result.action === "none") renderer.system("Rien à annuler.")
        else if (result.action === "restored") renderer.system(`Fichier restauré : ${result.path}`)
        else renderer.system(`Fichier supprimé (créé par l'agent) : ${result.path}`)
        break
      }
      case "compact": {
        renderer.system("Compactage de la conversation en cours…")
        const result = await ctx.client.compact(session.id)
        renderer.system(`Conversation compactée (${result.summary.length} caractères de résumé conservés).`)
        await refreshSession()
        break
      }
      case "permissions": {
        const seconds = session.permissionMode === "auto" ? "tout autoriser" : session.permissionMode === "readonly" ? "lecture seule" : "demander avant chaque action mutative"
        renderer.system(`Permissions : ${session.permissionMode} (${seconds}). Les règles « toujours » sont mémorisées côté serveur par session et par outil.`)
        break
      }
      case "title": {
        if (!arg) {
          renderer.system(`Titre : ${session.title}`)
          break
        }
        session = await ctx.client.updateSession(session.id, { title: arg })
        renderer.system(`Titre mis à jour : ${session.title}`)
        break
      }
      case "id":
        process.stdout.write(`${session.id}\n`)
        break
      default:
        renderer.error(`Commande inconnue : /${cmd ?? ""}. Tapez /help.`)
    }
  }

  const runPrompt = async (text: string): Promise<void> => {
    busy = true
    currentAbort = new AbortController()
    const localRenderer = new PlainRenderer({ verbose: flags.verbose })
    process.stdout.write("\n")
    try {
      for await (const event of ctx.client.promptStream(session.id, text, currentAbort.signal)) {
        localRenderer.onEvent(event)
        if (event.type === "permission.asked") {
          const request = event.properties.request
          localRenderer.endLinePublic()
          process.stdout.write(`\n${pc.yellow("🔐 Permission requise")} — ${describePermission(request)}\n`)
          const raw = (await askLine("  Autoriser ? [o] une fois · [a] toujours · [N] non > ")).trim().toLowerCase()
          let decision: PermissionReply = "reject"
          if (["o", "oui", "y", "yes"].includes(raw)) decision = "once"
          else if (["a", "toujours", "always"].includes(raw)) decision = "always"
          try {
            await ctx.client.replyPermission(request.id, decision)
            if (decision === "reject") localRenderer.system("Permission refusée.")
            else if (decision === "always") localRenderer.system("Permission accordée pour toujours (session + outil).")
            else localRenderer.system("Permission accordée une fois.")
          } catch (error) {
            localRenderer.error(`Réponse de permission impossible : ${errorText(error)}`)
          }
          localRenderer.endLinePublic()
        }
        if (event.type === "session.idle") break
      }
    } catch (error) {
      if (currentAbort.signal.aborted) {
        localRenderer.system("Annulé.")
      } else {
        localRenderer.error(errorText(error))
      }
    } finally {
      localRenderer.finish()
      busy = false
      currentAbort = null
      await refreshSession()
      process.stdout.write("\n")
      prompt()
    }
  }

  const handleLine = async (line: string) => {
    const text = line.trim()
    if (!text) {
      prompt()
      return
    }
    try {
      if (text.startsWith("/")) {
        await handleSlash(text)
      } else {
        await runPrompt(text)
        return
      }
    } catch (error) {
      renderer.error(errorText(error))
    }
    prompt()
  }

  const drainQueue = async () => {
    if (processingQueue) return
    processingQueue = true
    try {
      while (lineQueue.length > 0 && !closing) {
        const nextLine = lineQueue.shift()!
        await handleLine(nextLine)
      }
    } finally {
      processingQueue = false
      maybeFinish()
    }
  }

  rl.on("line", (line) => {
    if (pendingResolver) {
      const resolve = pendingResolver
      pendingResolver = null
      resolve(line)
      maybeFinish()
      return
    }
    lineQueue.push(line)
    void drainQueue()
  })

  rl.on("SIGINT", () => {
    if (busy && currentAbort) {
      process.stdout.write("\n")
      renderer.system("Annulation demandée…")
      currentAbort.abort()
      void ctx.client.abortSession(session.id).catch(() => undefined)
      return
    }
    closing = true
    lineQueue.length = 0
    rl.close()
    maybeFinish()
  })

  rl.on("close", () => {
    // Ne pas interrompre la file : en entrée pipée, EOF peut arriver pendant
    // qu'une commande asynchrone est encore en cours et il reste des lignes à traiter.
    inputClosed = true
    if (pendingResolver) {
      const resolve = pendingResolver
      pendingResolver = null
      resolve("n")
    }
    process.stdout.write("\n")
    maybeFinish()
  })

  prompt()
  await runDone
  await refreshSession()
  return 0
}

async function commandMini(parsed: Parsed): Promise<number> {
  const workspace = resolveWorkspace(parsed.flags)
  let ctx: ClientSession | undefined
  try {
    ctx = await acquireClient(parsed.flags, workspace)
    return await runMini(ctx, parsed.flags)
  } catch (error) {
    process.stderr.write(`${pc.red("✗")} ${errorText(error)}\n`)
    return 1
  } finally {
    if (ctx) await releaseClient(ctx)
  }
}

// ---------------------------------------------------------------------------
// TUI
// ---------------------------------------------------------------------------
async function commandTui(parsed: Parsed): Promise<number> {
  const flags = parsed.flags
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return commandMini(parsed)
  }
  const workspace = resolveWorkspace(flags)
  const tuiEntry = resolveTuiEntry()
  if (!tuiEntry) {
    process.stderr.write(
      `${pc.red("✗ TUI non construite.")} Lancez « bun run build:tui » depuis ${APP_ROOT} puis réessayez.\n`,
    )
    return 1
  }
  let ctx: ClientSession | undefined
  try {
    ctx = await acquireClient(flags, workspace)
    // Charge les .env (comme le fait listProviders) pour savoir si CYBERNEUROVA_CLIENT_ID est disponible.
    listProviders(workspace)
    const tui = await import(tuiEntry)
    await tui.runTui({
      client: ctx.client,
      workspace,
      loginChatGPT: (options?: { addAccount?: boolean; label?: string }) => loginChatGPT("2.0-CODE", options),
      cyberNeurovaAccount: cyberNeurovaAccountStatus(),
      loginCyberNeurovaAccount: (options?: { onOAuthLink?: (url: string) => void; onBrowserError?: (error: Error) => void }) => loginCyberNeurovaAccount(options),
      getCyberNeurovaAccountStatus: () => cyberNeurovaAccountStatus(),
      refreshCyberNeurovaAccount: () => refreshCyberNeurovaAccount(),
      logoutCyberNeurovaAccount: async () => {
        const result = await logoutCyberNeurovaAccount()
        return { ...result, account: cyberNeurovaAccountStatus() }
      },
      cyberNeurovaOAuthConfigured: Boolean(readCyberNeurovaOAuthConfig().clientId),
      initialSessionID: flags.session,
      verbose: flags.verbose === true,
    })
    return 0
  } catch (error) {
    process.stderr.write(`${pc.red("✗ TUI :")} ${errorText(error)}\n`)
    return 1
  } finally {
    if (ctx) await releaseClient(ctx)
  }
}

// ---------------------------------------------------------------------------
// serve
// ---------------------------------------------------------------------------
async function commandServe(parsed: Parsed): Promise<number> {
  const flags = parsed.flags
  const workspace = resolveWorkspace(flags)
  if (flags.baseURL) process.env.TWOCODE_BASE_URL = flags.baseURL
  const port = flags.port ? Number(flags.port) : Number(process.env.TWOCODE_PORT ?? 4096)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    process.stderr.write(`${pc.red("✗ Port invalide :")} ${flags.port}\n`)
    return 2
  }
  const hostname = flags.host ?? "127.0.0.1"
  const password = flags.password ?? process.env.TWOCODE_SERVER_PASSWORD
  let server: RunningServer
  try {
    server = await startServer({ workspace, port, hostname, password })
  } catch (error) {
    process.stderr.write(`${pc.red("✗ Démarrage du serveur impossible :")} ${errorText(error)}\n`)
    return 1
  }
  process.stdout.write(`${pc.bold(pc.cyan("2.0 CODE"))} ${pc.gray(`serveur v${VERSION}`)}\n`)
  process.stdout.write(`  URL       : ${pc.green(server.url)}\n`)
  process.stdout.write(`  Workspace : ${workspace}\n`)
  process.stdout.write(`  Base DB   : ${path.join(globalDir(), "2code.db")}\n`)
  process.stdout.write(`  Sécurité  : ${password ? "mot de passe requis (Bearer / x-2code-password)" : pc.yellow("aucun mot de passe — écoutez uniquement en local")}\n`)
  process.stdout.write(pc.gray("  Routes : /health /config /providers /providers/cyberneurova/models /auth/cyberneurova/status /session /session/:id/message /permission/:id/reply /event\n"))
  process.stdout.write(pc.gray("Ctrl+C pour arrêter.\n"))

  await new Promise<void>((resolve) => {
    let stopping = false
    const stop = async () => {
      if (stopping) return
      stopping = true
      try {
        await server.stop()
      } finally {
        resolve()
      }
    }
    process.once("SIGINT", () => void stop())
    process.once("SIGTERM", () => void stop())
  })
  return 0
}

// ---------------------------------------------------------------------------
// sessions
// ---------------------------------------------------------------------------
async function commandSessions(parsed: Parsed): Promise<number> {
  const workspace = resolveWorkspace(parsed.flags)
  const opened = openDatabase()
  try {
    let sessions = opened.service.listSessions()
    if (parsed.flags.workspace) sessions = sessions.filter((s) => s.workspace === workspace)
    if (parsed.flags.json) {
      process.stdout.write(JSON.stringify(sessions, null, 2) + "\n")
      return 0
    }
    if (sessions.length === 0) {
      process.stdout.write(pc.gray(`Aucune session dans ${path.join(globalDir(), "2code.db")}.\n`))
      return 0
    }
    const rows = sessions.slice(0, 50).map((session) => [
      session.id,
      new Date(session.updatedAt).toLocaleString(),
      `${session.provider}/${session.model}`,
      session.permissionMode,
      String(session.inputTokens + session.outputTokens),
      session.title.slice(0, 50),
    ])
    process.stdout.write(pc.bold("Sessions 2.0 CODE") + "\n\n")
    printTable(rows, ["ID", "Dernière activité", "Modèle", "Perm.", "Tokens", "Titre"])
    if (sessions.length > 50) process.stdout.write(pc.gray(`\n… ${sessions.length - 50} session(s) plus ancienne(s) non affichée(s).\n`))
    process.stdout.write(pc.gray(`\nBase: ${opened.service.path}\nReprendre: 2code mini --session <id> ou 2code run --session <id> "…"\n`))
    return 0
  } finally {
    opened.close()
  }
}

// ---------------------------------------------------------------------------
// Connexions fournisseurs (clé API masquée au terminal)
// ---------------------------------------------------------------------------
async function promptLine(label: string): Promise<string> {
  const input = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await new Promise<string>((resolve) => input.question(label, resolve))
  } finally {
    input.close()
  }
}

type LabeledEntry = { id: string; label: string; active?: boolean; email?: string }

function matchLabeledEntry<T extends LabeledEntry>(entries: T[], selector: string): T | undefined {
  const value = selector.trim()
  if (!value) return undefined
  const byId = entries.find((entry) => entry.id === value)
  if (byId) return byId
  const byLabel = entries.filter((entry) => entry.label.toLowerCase() === value.toLowerCase())
  if (byLabel.length === 1) return byLabel[0]
  if (/^\d+$/.test(value)) {
    const index = Number(value) - 1
    if (Number.isInteger(index) && index >= 0 && index < entries.length) return entries[index]
  }
  return undefined
}

async function pickLabeledEntry<T extends LabeledEntry>(entries: T[], prompt: string): Promise<T | undefined> {
  if (!entries.length) return undefined
  if (entries.length === 1) return entries[0]
  entries.forEach((entry, index) => {
    const details = [entry.active ? "actif" : "", entry.email ?? ""].filter(Boolean).join(" · ")
    process.stdout.write(`  ${index + 1}. ${entry.label}${details ? ` (${details})` : ""}\n`)
  })
  const answer = (await promptLine(`${prompt} : `)).trim()
  return answer ? matchLabeledEntry(entries, answer) : undefined
}

async function readHidden(label: string, fromStdin: boolean): Promise<string> {
  if (fromStdin) {
    if (process.stdin.isTTY) throw new Error("--key-stdin attend une clé fournie sur stdin, pas un terminal.")
    let value = ""
    for await (const chunk of process.stdin) {
      value += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")
      if (value.length > 8192) throw new Error("Clé trop longue (8192 caractères maximum).")
    }
    return value.trim()
  }
  const stdin = process.stdin
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Saisie masquée impossible sans terminal. Utilisez `2code auth login <provider> --key-stdin`.")
  }
  readline.emitKeypressEvents(stdin)
  const previousRaw = stdin.isRaw
  let secret = ""
  process.stdout.write(label)
  stdin.setRawMode(true)
  stdin.resume()
  try {
    return await new Promise<string>((resolve, reject) => {
      const finish = (error?: Error) => {
        stdin.off("keypress", onKeypress)
        stdin.setRawMode(Boolean(previousRaw))
        process.stdout.write("\n")
        if (error) reject(error)
        else resolve(secret)
      }
      const onKeypress = (input: string, key: { name?: string; ctrl?: boolean }) => {
        if (key?.ctrl && key.name === "c") {
          finish(new Error("Connexion annulée."))
          return
        }
        if (key?.name === "return" || key?.name === "enter") {
          finish()
          return
        }
        if (key?.name === "backspace") {
          if (secret.length > 0) {
            secret = secret.slice(0, -1)
            process.stdout.write("\b \b")
          }
          return
        }
        if (input && !key?.ctrl && !/[\u0000-\u001f\u007f]/.test(input) && secret.length + input.length <= 8192) {
          secret += input
          process.stdout.write("•".repeat(input.length))
        }
      }
      stdin.on("keypress", onKeypress)
    })
  } finally {
    stdin.setRawMode(Boolean(previousRaw))
  }
}

function formatAccountRemaining(expiresAt?: number): string {
  if (!expiresAt) return ""
  const diff = expiresAt - Date.now()
  if (diff <= 0) return "jeton expiré"
  const minutes = Math.ceil(diff / 60_000)
  return minutes < 60 ? `jeton valide ~${minutes} min` : `jeton valide ~${Math.round(minutes / 60)} h`
}

function formatAccountIdentity(status: CyberNeurovaAccountStatus): string {
  const identity = status.identity
  if (!identity) return "identité inconnue"
  const name = identity.name ?? "(sans nom)"
  const email = identity.email ? ` <${identity.email}>` : ""
  return `${name}${email} · sub ${identity.sub}`
}

function cyberNeurovaModeTarget(mode: string | undefined):
  | { ok: true; target?: "cyberneurova" | "cyberneurova-plan" | "cyberneurova-account" }
  | { ok: false; message: string } {
  if (!mode) return { ok: true }
  const normalized = mode.trim().toLowerCase()
  if (["api", "key", "openroute"].includes(normalized)) return { ok: true, target: "cyberneurova" }
  if (["plan", "harness", "harness-key"].includes(normalized)) return { ok: true, target: "cyberneurova-plan" }
  if (["account", "oauth", "compte", "identity", "identite"].includes(normalized)) return { ok: true, target: CYBERNEUROVA_ACCOUNT_PROVIDER }
  return {
    ok: false,
    message: `Mode inconnu : ${mode}. Utilisez --mode api (clé OpenRoute), --mode plan (clé harness) ou --mode account (compte OAuth).`,
  }
}

async function runCyberNeurovaAccountLogin(): Promise<number> {
  try {
    const status = await loginCyberNeurovaAccount()
    const who = status.identity ? formatAccountIdentity(status) : "compte CyberNeurova"
    process.stdout.write(`${pc.green("✓")} Connecté avec CyberNeurova : ${who}\n`)
    process.stdout.write(`${pc.yellow("! Compte OAuth = identité uniquement.")} Il ne donne pas accès aux modèles, au plan, aux chats ni à la facturation.\n`)
    if (status.canRefresh) {
      process.stdout.write(pc.gray("Renouvellement possible : `2code auth refresh cyberneurova-account` (jeton jamais affiché).\n"))
    } else {
      process.stdout.write(pc.gray("Sans CYBERNEUROVA_CLIENT_SECRET, le jeton ne peut pas être renouvelé : reconnexion nécessaire à expiration (1 h).\n"))
    }
    process.stdout.write(pc.gray("Pour utiliser les modèles : `2code auth login cyberneurova` (clé API OpenRoute) ou `2code auth login cyberneurova-plan` (clé harness Pro/Pro Max).\n"))
    return 0
  } catch (error) {
    if (error instanceof CyberNeurovaAuthError && error.code === "missing_client_id") {
      process.stderr.write(`${pc.red("✗")} ${error.message}\n`)
    } else {
      process.stderr.write(`${pc.red("✗ Connexion CyberNeurova :")} ${errorText(error)}\n`)
    }
    return 1
  }
}

async function runCyberNeurovaAccountRefresh(): Promise<number> {
  try {
    const status = await refreshCyberNeurovaAccount()
    const who = status.identity ? formatAccountIdentity(status) : "compte CyberNeurova"
    const validity = status.expired ? "jeton expiré" : formatAccountRemaining(status.expiresAt)
    process.stdout.write(`${pc.green("✓")} Jeton CyberNeurova renouvelé pour ${who} — ${validity} (jeton non affiché).\n`)
    return 0
  } catch (error) {
    process.stderr.write(`${pc.red("✗ Renouvellement CyberNeurova :")} ${errorText(error)}\n`)
    return 1
  }
}

async function commandAuth(parsed: Parsed): Promise<number> {
  const subcommand = parsed.command === "connect" ? "login" : (parsed.positionals[0] ?? "status").toLowerCase()
  let explicitProvider = parsed.command === "connect" ? parsed.positionals[0] : parsed.positionals[1]
  const workspace = resolveWorkspace(parsed.flags)
  const providers = listProviders(workspace)
  const connectableProviders = providers.filter((provider) => provider.support !== "catalog-only")
  const catalogOnlyCount = providers.length - connectableProviders.length
  const saved = listSavedCredentials()

  const modeChoice = cyberNeurovaModeTarget(parsed.flags.mode)
  if (!modeChoice.ok) {
    process.stderr.write(`${pc.red("✗")} ${modeChoice.message}\n`)
    return 2
  }
  if (modeChoice.target) {
    const current = explicitProvider?.toLowerCase()
    if (!current || current === "cyberneurova") {
      explicitProvider = modeChoice.target
    } else if (current === "cyberneurova-plan" || current === CYBERNEUROVA_ACCOUNT_PROVIDER) {
      if (current !== modeChoice.target) {
        process.stderr.write(
          `${pc.red("✗")} Conflit entre « ${explicitProvider} » et --mode ${parsed.flags.mode}. Choisissez un seul mode CyberNeurova.\n`,
        )
        return 2
      }
    } else {
      process.stderr.write(`${pc.red("✗")} --mode ne s'applique qu'à CyberNeurova (fournisseur reçu : ${explicitProvider}).\n`)
      return 2
    }
  }

  if (explicitProvider?.toLowerCase() === CYBERNEUROVA_ACCOUNT_PROVIDER) {
    if (subcommand === "login") return runCyberNeurovaAccountLogin()
    if (subcommand === "refresh") return runCyberNeurovaAccountRefresh()
    if (subcommand === "logout") {
      const result = await logoutCyberNeurovaAccount()
      if (!result.success) {
        process.stdout.write("Aucun compte CyberNeurova connecté.\n")
      } else if (result.remoteRevoked) {
        process.stdout.write(`${pc.green("✓")} Compte CyberNeurova déconnecté : jeton révoqué et session locale supprimée.\n`)
      } else {
        process.stdout.write(
          `${pc.yellow("! Compte CyberNeurova supprimé localement.")} Révocation distante non effectuée (CYBERNEUROVA_CLIENT_SECRET absent ou service indisponible). Le compte CyberNeurova lui-même n'est pas déconnecté.\n`,
        )
      }
      return 0
    }
    // status/list : affiché avec les autres connexions ci-dessous.
  }

  if (subcommand === "use") {
    if (!explicitProvider) {
      process.stderr.write("Usage : 2code auth use <provider|chatgpt> [id|libellé|numéro]\n")
      return 2
    }
    if (explicitProvider.toLowerCase() === "chatgpt") {
      const accounts = listChatGPTAccounts()
      if (!accounts.length) {
        process.stderr.write(`${pc.red("✗")} Aucun compte ChatGPT connecté. Lancez \`2code auth login chatgpt\`.\n`)
        return 1
      }
      const selector = parsed.positionals[2]
      const target = selector ? matchLabeledEntry(accounts, selector) : await pickLabeledEntry(accounts, "Compte ChatGPT à activer")
      if (!target) {
        process.stderr.write(`${pc.red("✗")} Compte ChatGPT introuvable. Utilisez \`2code auth status chatgpt\` pour voir la liste.\n`)
        return 2
      }
      setActiveChatGPTAccount(target.id)
      process.stdout.write(`${pc.green("✓")} Compte ChatGPT actif : ${target.label}${target.email ? ` (${target.email})` : ""}.\n`)
      return 0
    }
    if (explicitProvider.toLowerCase() === CYBERNEUROVA_ACCOUNT_PROVIDER) {
      process.stderr.write(`${pc.red("✗")} Le compte OAuth CyberNeurova (identité) ne gère qu’une seule session.\n`)
      return 2
    }
    const entries = saved.filter((entry) => entry.provider === explicitProvider)
    if (!entries.length) {
      process.stderr.write(`${pc.red("✗")} Aucune clé enregistrée pour ${explicitProvider}. Lancez \`2code auth login ${explicitProvider}\`.\n`)
      return 1
    }
    const selector = parsed.positionals[2]
    const target = selector ? matchLabeledEntry(entries, selector) : await pickLabeledEntry(entries, "Clé à activer")
    if (!target) {
      process.stderr.write(`${pc.red("✗")} Clé introuvable pour ${explicitProvider}. Utilisez \`2code auth status\` pour voir la liste.\n`)
      return 2
    }
    setActiveSavedCredential(explicitProvider, target.id)
    process.stdout.write(`${pc.green("✓")} Clé active pour ${explicitProvider} : ${target.label}.\n`)
    return 0
  }

  if (explicitProvider?.toLowerCase() === "chatgpt" || (subcommand === "login" && parsed.positionals[1]?.toLowerCase() === "chatgpt")) {
    if (subcommand === "login") {
      try {
        await loginChatGPT("2.0-CODE", {
          ...(parsed.flags.add ? { addAccount: true } : {}),
          ...(parsed.flags.label ? { label: parsed.flags.label } : {}),
        })
        const active = listChatGPTAccounts().find((account) => account.active)
        const suffix = active ? ` — compte actif : ${active.label}${active.email ? ` (${active.email})` : ""}` : ""
        process.stdout.write(`${pc.green("✓")} Connexion ChatGPT enregistrée localement${suffix}.\n`)
        return 0
      } catch (error) {
        process.stderr.write(`${pc.red("✗ OAuth ChatGPT :")} ${errorText(error)}\n`)
        return 1
      }
    }
    if (subcommand === "status") {
      const accounts = listChatGPTAccounts()
      if (!accounts.length) {
        process.stdout.write(`ChatGPT OAuth : ${pc.gray("non connecté")} (jetons non affichés)\n`)
        return 0
      }
      process.stdout.write(`ChatGPT OAuth : ${pc.green(`${accounts.length} compte(s)`)} (jetons non affichés)\n`)
      for (const account of accounts) {
        const marker = account.active ? pc.green("●") : pc.dim("○")
        const email = account.email ? ` — ${account.email}` : ""
        process.stdout.write(`  ${marker} ${account.label}${account.active ? " (actif)" : ""}${email}\n`)
      }
      return 0
    }
    if (subcommand === "logout") {
      const accounts = listChatGPTAccounts()
      if (!accounts.length) {
        const result = await logoutChatGPT()
        if (result.success) process.stdout.write(`${pc.green("✓")} Enregistrement OAuth ChatGPT en attente supprimé.\n`)
        else process.stdout.write("Aucune session ChatGPT locale.\n")
        return 0
      }
      const selector = parsed.positionals[2]
      const target = selector
        ? matchLabeledEntry(accounts, selector)
        : accounts.length === 1
          ? accounts[0]
          : await pickLabeledEntry(accounts, "Compte ChatGPT à déconnecter")
      if (!target) {
        process.stderr.write(`${pc.red("✗")} Compte ChatGPT introuvable. Utilisez \`2code auth status chatgpt\` pour voir la liste.\n`)
        return 2
      }
      const result = await logoutChatGPT(target.id)
      if (!result.success) process.stdout.write("Aucune session ChatGPT locale.\n")
      else if (result.remoteRevoked) process.stdout.write(`${pc.green("✓")} Compte ChatGPT « ${target.label} » déconnecté : jeton révoqué et session locale supprimée.\n`)
      else process.stdout.write(`${pc.yellow("!")} Compte ChatGPT « ${target.label} » supprimé localement, mais révocation distante non confirmée. Déconnectez aussi 2.0 CODE dans les réglages ChatGPT.\n`)
      return 0
    }
  }

  if (subcommand === "status" || subcommand === "list") {
    process.stdout.write(`${pc.bold("Connexions fournisseurs")}\n`)
    const chatgptAccounts = listChatGPTAccounts()
    for (const provider of connectableProviders) {
      const entries = saved.filter((entry) => entry.provider === provider.id)
      const state = provider.id === "chatgpt"
        ? chatgptAccounts.length
          ? pc.green(`${chatgptAccounts.length} compte(s) OAuth local(aux)`)
          : pc.gray("non connecté (OAuth disponible)")
        : entries.length
          ? pc.green(entries.length === 1 ? "clé enregistrée localement" : `${entries.length} clés enregistrées localement`)
          : provider.configured
            ? pc.cyan("configuré via env/config")
            : pc.gray("non connecté")
      process.stdout.write(`  ${provider.id.padEnd(18)} ${provider.name.padEnd(48)} ${state}\n`)
      if (provider.id === "chatgpt") {
        for (const account of chatgptAccounts) {
          const marker = account.active ? pc.green("●") : pc.dim("○")
          const email = account.email ? ` — ${account.email}` : ""
          process.stdout.write(`      ${marker} ${account.label}${account.active ? " (actif)" : ""}${email}\n`)
        }
      } else {
        for (const entry of entries) {
          const marker = entry.active ? pc.green("●") : pc.dim("○")
          process.stdout.write(`      ${marker} ${entry.label}${entry.active ? " (active)" : ""}\n`)
        }
      }
    }
    const account = cyberNeurovaAccountStatus()
    const accountState = account.connected
      ? `${pc.green("connecté")} — ${formatAccountIdentity(account)} · ${
          account.expired
            ? account.canRefresh
              ? "jeton expiré (renouvellement possible)"
              : "jeton expiré (reconnexion requise)"
            : formatAccountRemaining(account.expiresAt)
        }`
      : account.clientIdConfigured
        ? pc.gray("non connecté (OAuth disponible : 2code auth login cyberneurova-account)")
        : pc.gray("non connecté (CYBERNEUROVA_CLIENT_ID requis)")
    process.stdout.write(`  ${CYBERNEUROVA_ACCOUNT_PROVIDER.padEnd(18)} ${"Compte CyberNeurova (OAuth, identité)".padEnd(48)} ${accountState}\n`)
    process.stdout.write(pc.gray("  ↳ Compte OAuth = identité uniquement (nom, e-mail, sub), aucun accès aux modèles : clé API OpenRoute ou clé harness requise.\n"))
    if (catalogOnlyCount > 0) {
      process.stdout.write(pc.gray(`${catalogOnlyCount} autres fournisseurs sont répertoriés dans le catalogue, sans authentification intégrée.\n`))
    }
    process.stdout.write(pc.gray("Les clés et jetons enregistrés ne sont jamais affichés.\n"))
    return 0
  }

  if (subcommand === "login") {
    let providerId = explicitProvider
    if (!providerId) {
      process.stdout.write(`${pc.bold("Choisir un fournisseur")}\n`)
      connectableProviders.forEach((provider, index) => process.stdout.write(`  ${index + 1}. ${provider.name} (${provider.id})\n`))
      process.stdout.write(`  ${connectableProviders.length + 1}. Compte CyberNeurova (OAuth — identité uniquement, sans accès aux modèles) (${CYBERNEUROVA_ACCOUNT_PROVIDER})\n`)
      const selected = Number((await promptLine("Numéro : ")).trim()) - 1
      providerId = selected === connectableProviders.length ? CYBERNEUROVA_ACCOUNT_PROVIDER : connectableProviders[selected]?.id
    }
    if (providerId?.toLowerCase() === CYBERNEUROVA_ACCOUNT_PROVIDER) return runCyberNeurovaAccountLogin()
    const provider = providers.find((entry) => entry.id.toLowerCase() === providerId?.toLowerCase())
    if (!provider) {
      process.stderr.write(`${pc.red("✗ Fournisseur inconnu.")} Utilisez « 2code auth list » pour voir la liste.\n`)
      return 2
    }
    if (provider.support === "catalog-only") {
      process.stderr.write(`${pc.yellow("Fournisseur répertorié, mais connexion non intégrée.")} Configurez son endpoint, son modèle et ses identifiants dans .2code.json.${provider.docs ? ` Documentation : ${provider.docs}` : ""}\n`)
      return 2
    }
    let hiddenLabel = `Clé API ${provider.name} (saisie masquée) : `
    if (provider.id === "cyberneurova") {
      process.stdout.write(`${pc.bold("CyberNeurova — clé API OpenRoute (pay-as-you-go)")}\n`)
      process.stdout.write(pc.gray("Créez une clé sur https://openroute.cyberneurova.com/account/keys (format sk-cnor-…), avec du crédit OpenRoute. Variables acceptées : OPENROUTE_API_KEY ou CYBERNEUROVA_API_KEY.\n"))
      process.stdout.write(pc.gray("Plan Pro/Pro Max : `2code auth login cyberneurova-plan`. Identité seule (sans accès aux modèles) : `2code auth login cyberneurova-account`.\n"))
      hiddenLabel = "Clé API OpenRoute (sk-cnor-…, saisie masquée) : "
    } else if (provider.id === "cyberneurova-plan") {
      process.stdout.write(`${pc.bold("CyberNeurova — clé harness (plan Pro/Pro Max)")}\n`)
      process.stdout.write(pc.gray("Créez la clé dans le chat : Settings → Developer → Create harness key (https://chat.cyberneurova.ai/settings). Base URL : https://chat.cyberneurova.ai/api/oauth/v1 ; consommation 1,5× du plan. Variable : CYBERNEUROVA_HARNESS_KEY.\n"))
      hiddenLabel = "Clé harness CyberNeurova (saisie masquée) : "
    }
    const secret = await readHidden(hiddenLabel, parsed.flags.keyStdin === true)
    try {
      const savedEntry = setSavedCredential(provider.id, secret, {
        label: parsed.flags.label?.trim() || provider.name,
      })
      process.stdout.write(
        `${pc.green("✓")} ${provider.name} connecté — clé « ${savedEntry.label} » active et stockée localement dans ${path.join(globalDir(), "credentials.json")}\n`,
      )
      if (provider.id === "cyberneurova" || provider.id === "cyberneurova-plan") {
        const discovery = await discoverCyberNeurovaModels({
          mode: provider.id === "cyberneurova-plan" ? "plan" : "api",
          provider: provider.id,
          baseURL: provider.baseURL,
          apiKey: secret,
          timeoutMs: 5_000,
        })
        if (discovery.source === "dynamic") {
          process.stdout.write(`${pc.green("✓")} Modèles découverts via /models : ${discovery.models.map((model) => model.id).join(", ")}\n`)
        } else {
          process.stdout.write(`${pc.yellow("!")} Découverte /models indisponible : ${discovery.message ?? "modèles de secours utilisés."}\n`)
          process.stdout.write(pc.gray(`Modèles de secours : ${discovery.models.map((model) => model.id).join(", ")}\n`))
        }
        if (provider.id === "cyberneurova-plan") {
          process.stdout.write(pc.gray("La clé harness est personnelle et soumise aux limites du plan CyberNeurova (Pro/Pro Max, 1,5×) ; aucun quota n'est garanti par 2.0 CODE.\n"))
        } else {
          process.stdout.write(pc.gray("Les modèles gratuits ont leur propre limite (HTTP 429 free_tier_limit_exceeded) ; un crédit épuisé renvoie HTTP 402 insufficient_credit.\n"))
        }
      } else {
        process.stdout.write(pc.gray(`Modèle(s) disponible(s) : ${provider.models.map((model) => model.id).join(", ") || "configurer .2code.json"}\n`))
      }
      return 0
    } finally {
      // Les chaînes JavaScript ne sont pas effaçables de façon garantie ; ne jamais les imprimer ni les persister ailleurs.
    }
  }

  if (subcommand === "logout") {
    const selector = parsed.positionals[2]
    let target: (typeof saved)[number] | undefined
    if (explicitProvider) {
      const entries = saved.filter((entry) => entry.provider === explicitProvider)
      if (entries.length) {
        target = selector
          ? matchLabeledEntry(entries, selector)
          : entries.length === 1
            ? entries[0]
            : await pickLabeledEntry(entries, "Clé à supprimer")
        if (!target) {
          process.stderr.write(`${pc.red("✗")} Clé introuvable pour ${explicitProvider}. Utilisez \`2code auth status\` pour voir la liste.\n`)
          return 2
        }
      } else if (!deleteSavedCredential(explicitProvider)) {
        process.stdout.write(`${explicitProvider} n'avait pas de clé enregistrée dans 2.0 CODE.\n`)
        return 0
      }
    } else if (saved.length === 1) {
      target = saved[0]
    } else if (saved.length > 1) {
      process.stdout.write(`${pc.bold("Clés stockées")}\n`)
      saved.forEach((entry, index) => {
        process.stdout.write(`  ${index + 1}. ${entry.provider} — ${entry.label}${entry.active ? " (active)" : ""}\n`)
      })
      const answer = (await promptLine("Numéro à déconnecter : ")).trim()
      target = matchLabeledEntry(saved, answer)
      if (!target) {
        process.stderr.write(`${pc.red("✗")} Choix invalide.\n`)
        return 2
      }
    }
    if (!target) {
      const account = cyberNeurovaAccountStatus()
      if (account.connected) {
        process.stderr.write(`${pc.yellow("Aucune clé enregistrée à supprimer.")} Un compte OAuth CyberNeurova est connecté : utilisez « 2code auth logout cyberneurova-account » pour le déconnecter.\n`)
      } else {
        process.stderr.write(`${pc.yellow("Aucune clé enregistrée à supprimer.")} Les variables d'environnement ne sont pas modifiées.\n`)
      }
      return 0
    }
    const providerId = target.provider
    if (!deleteSavedCredential(providerId, target.id)) {
      process.stdout.write(`${providerId} n'avait pas de clé enregistrée dans 2.0 CODE.\n`)
    } else {
      process.stdout.write(`${pc.green("✓")} Clé « ${target.label} » supprimée pour ${providerId}. Les variables .env ne sont pas modifiées.\n`)
      if (providerId === "cyberneurova" || providerId === "cyberneurova-plan") {
        process.stdout.write(pc.gray("Le compte OAuth CyberNeurova (identité) est distinct et n'est pas modifié.\n"))
      }
    }
    return 0
  }

  process.stderr.write("Usage : 2code auth login [provider|chatgpt|cyberneurova-account] [--label <nom>] [--add] [--mode api|plan|account] | auth refresh cyberneurova-account | auth use <provider|chatgpt> [id|libellé|numéro] | auth logout [provider|chatgpt|cyberneurova-account] [id|libellé|numéro] | auth status\n")
  return 2
}

// ---------------------------------------------------------------------------
// doctor
// ---------------------------------------------------------------------------
async function commandDoctor(parsed: Parsed): Promise<number> {
  const flags = parsed.flags
  const workspace = resolveWorkspace(flags)
  const lines: string[] = []
  const out = (line = "") => lines.push(line)
  out(`${pc.bold(pc.cyan("2.0 CODE"))} ${pc.gray(`v${VERSION} — diagnostic`)}`)
  out()
  out(`${pc.bold("Environnement")}`)
  out(`  Runtime     : Bun ${Bun.version} (${process.platform}/${process.arch})`)
  out(`  Workspace   : ${workspace}`)
  out(`  Projet      : ${APP_ROOT}`)
  out(`  Config home : ${globalDir()}`)
  out(`  Base SQLite : ${path.join(globalDir(), "2code.db")}`)
  out(`  Stack       : TypeScript + Bun + Effect + Hono + Drizzle/SQLite + OpenTUI/Solid`)
  const bundledDistribution =
    fs.existsSync(path.resolve(import.meta.dir, "tui", "index.js")) ||
    fs.existsSync(path.resolve(path.dirname(process.execPath), "dist", "tui", "index.js"))
  for (const pkg of ["effect", "hono", "drizzle-orm", "zod", "@opentui/core", "@opentui/solid", "solid-js"]) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(APP_ROOT, "node_modules", pkg, "package.json"), "utf8")) as { version?: string }
      out(`  ${pkg.padEnd(11)} : ${p.version ?? "?"}`)
    } catch {
      out(`  ${pkg.padEnd(11)} : ${bundledDistribution ? pc.green("inclus dans le bundle") : pc.red("absent")}`)
    }
  }
  const tuiBundle = resolveTuiEntry()
  out(`  Bundle TUI  : ${tuiBundle ? pc.green(`présent (${tuiBundle})`) : pc.yellow("absent (bun run build:tui)")}`)
  out()

  let configOk = true
  out(`${pc.bold("Configuration active")}`)
  try {
    const config = resolveConfig({
      workspace,
      provider: flags.provider,
      model: flags.model,
      baseURL: flags.baseURL,
      permissionMode: explicitPermissionMode(flags),
      maxSteps: flags.maxSteps ? Number(flags.maxSteps) : undefined,
    })
    out(`  Fournisseur : ${config.provider} (${config.providerName})`)
    out(`  Modèle      : ${config.model}`)
    out(`  Base URL    : ${config.baseURL}`)
    out(`  Clé API     : ${config.apiKey === "ollama" ? "aucune (Ollama local)" : `configurée via ${config.apiKeySource}`}`)
    out(`  Permissions : ${config.permissionMode} (défaut) · max ${config.maxSteps} étapes · timeout ${config.timeoutMs} ms`)
    out(`  Workspace   : ${config.workspace}`)
  } catch (error) {
    configOk = false
    out(`  ${pc.red(`✗ ${errorText(error)}`)}`)
  }
  out()

  out(`${pc.bold("Outils modernes")}`)
  const modern = getModernToolStatus()
  out(`  ffmpeg      : ${modern.ffmpeg ? pc.green(`présent (${modern.ffmpeg})`) : pc.yellow("absent — vidéo indisponible (winget/brew/apt install ffmpeg)")}`)
  out(`  ffprobe     : ${modern.ffprobe ? pc.green(`présent (${modern.ffprobe})`) : pc.yellow("absent — vidéo indisponible")}`)
  out(`  image_generate : ${modern.imageApiConfigured ? pc.green("clé API image configurée") : pc.gray("aucune clé (OPENAI_IMAGE_API_KEY / OPENAI_API_KEY ou auth login openai)")}`)
  out(`  computer_use : ${modern.computerUseEnabled ? pc.green("activé (TWOCODE_COMPUTER_USE)") : pc.gray("désactivé — définir TWOCODE_COMPUTER_USE=1 pour l'autoriser")}`)
  out(`  OCR         : ${modern.tesseract ? pc.green(`tesseract présent (${modern.tesseract})`) : pc.gray("tesseract absent (optionnel pour lire le texte des captures)")}`)
  out()

  out(`${pc.bold("Fournisseurs")}`)
  const providers = listProviders(workspace)
  for (const provider of providers.filter((entry) => entry.support !== "catalog-only")) {
    const status = provider.configured ? pc.green("prêt") : pc.gray("clé absente")
    out(`  ${provider.id.padEnd(18)} ${provider.name.padEnd(48)} ${status}`)
  }
  out(`  ${pc.gray(`${providers.filter((entry) => entry.support === "catalog-only").length} fournisseurs répertoriés sans authentification intégrée`)}`)
  out()

  out(`${pc.bold("CyberNeurova")}`)
  const cyberAccount = cyberNeurovaAccountStatus()
  const cyberAccountState = cyberAccount.connected
    ? `${pc.green(`connecté — ${formatAccountIdentity(cyberAccount)}`)} · ${cyberAccount.expired ? "jeton expiré" : formatAccountRemaining(cyberAccount.expiresAt)}`
    : `${pc.gray("non connecté")} · ${cyberAccount.clientIdConfigured ? "CYBERNEUROVA_CLIENT_ID configuré" : "CYBERNEUROVA_CLIENT_ID requis"}`
  out(`  Compte OAuth : ${cyberAccountState}`)
  out(pc.gray(`  ${CYBERNEUROVA_ACCOUNT_NOTE}`))
  for (const provider of providers.filter((entry) => entry.id === "cyberneurova" || entry.id === "cyberneurova-plan")) {
    if (!provider.configured) {
      out(`  ${provider.id} : ${pc.gray(`découverte /models inactive (clé absente) — ${provider.models.map((model) => model.id).join(", ")}`)}`)
      continue
    }
    try {
      const cyberConfig = resolveConfig({ workspace, provider: provider.id })
      const discovery = await discoverCyberNeurovaModels({
        mode: provider.id === "cyberneurova-plan" ? "plan" : "api",
        provider: provider.id,
        baseURL: cyberConfig.baseURL,
        apiKey: cyberConfig.apiKey,
        timeoutMs: 4_000,
      })
      out(`  ${provider.id} : ${
        discovery.source === "dynamic"
          ? pc.green(`découverte OK (${discovery.models.length} modèle(s) texte via /models)`)
          : pc.yellow("découverte indisponible — modèles de secours")
      }`)
      if (discovery.message) out(`    ${pc.gray(discovery.message)}`)
      out(`    ${pc.gray(discovery.models.map((model) => model.id).join(", "))}`)
    } catch (error) {
      out(`  ${provider.id} : ${pc.yellow(`découverte impossible (${errorText(error)}) — modèles de secours`)}`)
    }
  }
  out()

  out(`${pc.bold("Base de données")}`)
  try {
    const opened = openDatabase()
    try {
      const sessions = opened.service.listSessions()
      const messageCount = sessions.reduce((sum, s) => sum + opened.service.getMessages(s.id).length, 0)
      out(`  ${pc.green("✓")} SQLite accessible — ${sessions.length} session(s), ${messageCount} message(s)`)
    } finally {
      opened.close()
    }
  } catch (error) {
    configOk = false
    out(`  ${pc.red(`✗ ${errorText(error)}`)}`)
  }
  out()

  out(`${pc.bold("Outils")}`)
  out("  read_file, write_file, edit_file, list_dir, glob, grep, bash, update_plan, webfetch")
  out("  video_probe, video_edit, image_generate, computer_use (opt-in TWOCODE_COMPUTER_USE=1)")
  out()

  if (flags.ping) {
    out(`${pc.bold("Test du fournisseur (--ping)")}`)
    try {
      const config = resolveConfig({
        workspace,
        provider: flags.provider,
        model: flags.model,
        baseURL: flags.baseURL,
        permissionMode: explicitPermissionMode(flags),
      })
      let text = ""
      for await (const delta of streamChat({
        config,
        messages: [{ role: "user", content: "Réponds uniquement par le mot OK." }],
        tools: [],
      })) {
        if (delta.type === "text") text += delta.delta
      }
      out(`  ${pc.green("✓")} Réponse reçue : ${text.trim().slice(0, 80) || "(vide)"}`)
      out(`  Usage : entrée/sortie voir réponse complète`);
    } catch (error) {
      configOk = false
      out(`  ${pc.red(`✗ ${errorText(error)}`)}`)
    }
    out()
  }

  process.stdout.write(lines.join("\n") + "\n")
  return configOk ? 0 : 1
}

async function main(): Promise<number> {
  let parsed: Parsed
  try {
    parsed = parseArgs(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`${pc.red("✗")} ${errorText(error)}\nEssayez : 2code --help\n`)
    return 2
  }
  const { command, flags } = parsed
  if (flags.versionFlag || command === "version") {
    process.stdout.write(`2.0 CODE v${VERSION}\n`)
    return 0
  }
  if (flags.help || command === "help") {
    printHelp()
    return 0
  }
  switch (command) {
    case "run":
      return commandRun(parsed)
    case "mini":
      return commandMini(parsed)
    case "serve":
      return commandServe(parsed)
    case "sessions":
      return commandSessions(parsed)
    case "doctor":
      return commandDoctor(parsed)
    case "auth":
    case "connect":
      return commandAuth(parsed)
    case "tui":
      return commandTui(parsed)
    case "default": {
      if (flags.session) {
        if (process.stdin.isTTY && process.stdout.isTTY) return commandTui(parsed)
        return commandMini(parsed)
      }
      if (process.stdin.isTTY && process.stdout.isTTY) return commandTui(parsed)
      return commandMini(parsed)
    }
    default:
      process.stderr.write(`${pc.red("✗ Commande inconnue :")} ${command}\n`)
      return 2
  }
}

main()
  .then((code) => {
    if (code !== 0) process.exitCode = code
  })
  .catch((error) => {
    process.stderr.write(`${pc.red("✗ Erreur fatale :")} ${errorText(error)}\n`)
    process.exitCode = 1
  })

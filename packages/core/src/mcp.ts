import fs from "node:fs"
import path from "node:path"
import { z } from "zod"

export interface McpLocalServerConfig {
  type: "local"
  command: string[]
  cwd?: string
  environment?: Record<string, string>
  enabled?: boolean
  timeoutMs?: number
}

export interface McpRemoteServerConfig {
  type: "remote"
  url: string
  headers?: Record<string, string>
  enabled?: boolean
  timeoutMs?: number
}

export type McpServerConfig = McpLocalServerConfig | McpRemoteServerConfig

export interface McpTool {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export interface McpToolInfo extends McpTool {
  server: string
  /** Nom sûr et unique exposé au modèle, par exemple `mcp_github_search_issues`. */
  exposedName: string
}

export interface McpClient {
  readonly server: string
  connect(): Promise<void>
  listTools(): Promise<McpTool[]>
  callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ output: string; isError: boolean }>
  close(): Promise<void> | void
}

export interface McpToolDefinition {
  type: "function"
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface McpConfigResult {
  servers: Record<string, McpServerConfig>
  errors: string[]
}

const TIMEOUT_DEFAULT = 30_000
const MAX_OUTPUT_CHARS = 50_000
const PROTOCOL_VERSION = "2025-06-18"

const localSchema = z.object({
  type: z.literal("local"),
  command: z.array(z.string().min(1)).min(1),
  environment: z.record(z.string(), z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
  disabled: z.boolean().optional(),
  cwd: z.string().min(1).optional(),
  timeoutMs: z.number().int().min(500).max(600_000).optional(),
})

const remoteSchema = z.object({
  type: z.literal("remote"),
  url: z.string().refine((value) => {
    try {
      const parsed = new URL(value)
      return parsed.protocol === "http:" || parsed.protocol === "https:"
    } catch {
      return false
    }
  }, "URL http(s) invalide"),
  headers: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
  disabled: z.boolean().optional(),
  timeoutMs: z.number().int().min(500).max(600_000).optional(),
})

function clean(message: string, max = 500): string {
  return message.replace(/\s+/g, " ").trim().slice(0, max)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function resolveEnvReferences(value: string): { value: string; missing: string[] } {
  const missing = new Set<string>()
  const resolved = value.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => {
    const found = process.env[name]
    if (typeof found !== "string") {
      missing.add(name)
      return ""
    }
    return found
  })
  return { value: resolved, missing: [...missing] }
}

function resolveEnvironmentRecord(record: Record<string, string> | undefined) {
  if (!record) return { value: undefined as Record<string, string> | undefined, missing: [] as string[] }
  const value: Record<string, string> = {}
  const missing = new Set<string>()
  for (const [key, raw] of Object.entries(record)) {
    const resolved = resolveEnvReferences(raw)
    value[key] = resolved.value
    for (const name of resolved.missing) missing.add(name)
  }
  return { value, missing: [...missing] }
}

function readConfigFile(
  file: string,
  label: string,
  workspace: string,
  servers: Record<string, McpServerConfig>,
  errors: string[],
): void {
  let raw: string
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 1024 * 1024) {
      errors.push(`${label}: fichier ignoré (taille invalide)`)
      return
    }
    raw = fs.readFileSync(file, "utf8")
  } catch {
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    errors.push(`${label}: JSON invalide (${clean(errorText(error), 160)})`)
    return
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    errors.push(`${label}: objet JSON attendu`)
    return
  }
  const record = parsed as Record<string, unknown>
  const mcpSection = record.mcp && typeof record.mcp === "object" && !Array.isArray(record.mcp)
    ? record.mcp as Record<string, unknown>
    : undefined
  const section = record.mcpServers ?? mcpSection?.servers ?? mcpSection
  if (!section || typeof section !== "object" || Array.isArray(section)) return
  for (const [name, value] of Object.entries(section as Record<string, unknown>)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(name)) {
      errors.push(`${label}: nom de serveur invalide « ${name.slice(0, 40)} »`)
      continue
    }
    const type = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).type : undefined
    if (type === "local") {
      const result = localSchema.safeParse(value)
      if (!result.success) {
        errors.push(`${label}: serveur « ${name} » invalide (${clean(result.error.issues[0]?.message ?? "schéma")})`)
        continue
      }
      const { env, environment, enabled, disabled, cwd, ...rest } = result.data
      const mergedEnvironment = resolveEnvironmentRecord(env || environment ? { ...(env ?? {}), ...(environment ?? {}) } : undefined)
      const resolvedCommand = rest.command.map((part) => resolveEnvReferences(part))
      const missing = [...new Set([...mergedEnvironment.missing, ...resolvedCommand.flatMap((item) => item.missing)])]
      if (missing.length) {
        errors.push(`${label}: variable(s) d’environnement absente(s) pour « ${name} » : ${missing.join(", ")}`)
        delete servers[name]
        continue
      }
      if (enabled === false || disabled === true) {
        delete servers[name]
        continue
      }
      servers[name] = {
        ...rest,
        command: resolvedCommand.map((item) => item.value),
        ...(cwd ? { cwd: path.resolve(workspace, cwd) } : {}),
        ...(mergedEnvironment.value ? { environment: mergedEnvironment.value } : {}),
      }
    } else if (type === "remote") {
      const result = remoteSchema.safeParse(value)
      if (!result.success) {
        errors.push(`${label}: serveur « ${name} » invalide (${clean(result.error.issues[0]?.message ?? "schéma")})`)
        continue
      }
      const resolvedHeaders = resolveEnvironmentRecord(result.data.headers)
      if (resolvedHeaders.missing.length) {
        errors.push(`${label}: variable(s) d’environnement absente(s) pour « ${name} » : ${resolvedHeaders.missing.join(", ")}`)
        delete servers[name]
        continue
      }
      if (result.data.enabled === false || result.data.disabled === true) {
        delete servers[name]
        continue
      }
      servers[name] = { ...result.data, ...(resolvedHeaders.value ? { headers: resolvedHeaders.value } : {}) }
    } else {
      errors.push(`${label}: serveur « ${name} » ignoré (type local ou remote attendu)`)
    }
  }
}

/**
 * Charge les serveurs MCP déclarés dans `~/.2code/mcp.json` puis
 * `<workspace>/.2code/mcp.json` (le workspace remplace le global).
 * Clés acceptées : `mcp.servers` (format OpenCode courant), `mcpServers` ou `mcp`.
 */
export function loadMcpConfig(workspace: string, globalDirectory: string): McpConfigResult {
  const servers: Record<string, McpServerConfig> = {}
  const errors: string[] = []
  const resolvedWorkspace = path.resolve(workspace)
  readConfigFile(path.join(path.resolve(globalDirectory), "mcp.json"), "mcp.json global", resolvedWorkspace, servers, errors)
  readConfigFile(path.join(resolvedWorkspace, ".2code", "mcp.json"), "mcp.json workspace", resolvedWorkspace, servers, errors)
  return { servers, errors }
}

interface JsonRpcMessage {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

function rpcErrorMessage(message: JsonRpcMessage): string {
  const error = message.error
  if (!error) return "Erreur JSON-RPC inconnue"
  const code = typeof error.code === "number" ? ` (${error.code})` : ""
  return `Erreur MCP${code} : ${typeof error.message === "string" ? error.message : "échec distant"}`
}

function formatToolResult(result: unknown): { output: string; isError: boolean } {
  if (!result || typeof result !== "object") return { output: String(result ?? ""), isError: false }
  const record = result as Record<string, unknown>
  const parts: string[] = []
  if (Array.isArray(record.content)) {
    for (const block of record.content) {
      if (typeof block === "string") {
        parts.push(block)
        continue
      }
      if (!block || typeof block !== "object") continue
      const item = block as Record<string, unknown>
      if (item.type === "text" && typeof item.text === "string") parts.push(item.text)
      else if (item.type === "image") parts.push(`[image ${typeof item.mimeType === "string" ? item.mimeType : "binaire"}]`)
      else if (item.type === "audio") parts.push(`[audio ${typeof item.mimeType === "string" ? item.mimeType : "binaire"}]`)
      else if (item.type === "resource" && item.resource && typeof item.resource === "object") {
        const resource = item.resource as Record<string, unknown>
        parts.push(typeof resource.text === "string" ? resource.text : `[ressource ${typeof resource.uri === "string" ? resource.uri : ""}]`)
      } else if (item.type === "resource_link" && typeof item.uri === "string") {
        parts.push(`[ressource ${item.uri}]`)
      } else {
        parts.push(JSON.stringify(item))
      }
    }
  }
  if (parts.length === 0 && record.structuredContent !== undefined) {
    parts.push(JSON.stringify(record.structuredContent))
  }
  if (parts.length === 0 && typeof record.content === "string") parts.push(record.content)
  let output = parts.join("\n").trim() || "(sortie vide)"
  if (output.length > MAX_OUTPUT_CHARS) output = `${output.slice(0, MAX_OUTPUT_CHARS)}\n… (tronqué)`
  return { output, isError: record.isError === true }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

class StdioMcpClient implements McpClient {
  readonly server: string
  private readonly timeoutMs: number
  private readonly child: ReturnType<typeof Bun.spawn>
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  private buffer = ""
  private closed = false
  private initialized = false
  private tools: McpTool[] | undefined

  constructor(server: string, private readonly config: McpLocalServerConfig) {
    this.server = server
    this.timeoutMs = config.timeoutMs ?? TIMEOUT_DEFAULT
    // Les processus MCP sont des programmes tiers : transmettre process.env en
    // entier exposerait les clés des fournisseurs. Ne garder que l'environnement
    // minimal de lancement, puis les variables explicitement configurées.
    const environment: Record<string, string> = {}
    const allowedEnvironment = process.platform === "win32"
      ? ["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "COMSPEC"]
      : ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TERM"]
    for (const key of allowedEnvironment) {
      const value = process.env[key]
      if (typeof value === "string") environment[key] = value
    }
    Object.assign(environment, config.environment ?? {})
    try {
      this.child = Bun.spawn(config.command, {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: environment,
      cwd: config.cwd,
      windowsHide: true,
      })
    } catch (error) {
      throw new Error(`Impossible de lancer le serveur MCP « ${server} » : ${clean(errorText(error))}`)
    }
    void this.readStdout()
    void this.discardStderr()
  }

  private async readStdout(): Promise<void> {
    const stdout = this.child.stdout
    if (!stdout || typeof stdout === "number") return
    const reader = stdout.getReader()
    const decoder = new TextDecoder()
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        this.buffer += decoder.decode(value, { stream: true })
        let index: number
        while ((index = this.buffer.indexOf("\n")) >= 0) {
          const line = this.buffer.slice(0, index).replace(/\r$/, "")
          this.buffer = this.buffer.slice(index + 1)
          if (line.trim()) this.handleLine(line)
        }
      }
    } catch {
      // Le flux se termine aussi en cas d'arrêt du processus.
    }
    this.handleExit()
  }

  private async discardStderr(): Promise<void> {
    const stderr = this.child.stderr
    if (!stderr || typeof stderr === "number") return
    const reader = stderr.getReader()
    const decoder = new TextDecoder()
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        decoder.decode(value, { stream: true })
      }
    } catch {
      // Ignorer : le diagnostic principal vient du protocole.
    }
  }

  private handleLine(line: string): void {
    let message: JsonRpcMessage
    try {
      message = JSON.parse(line) as JsonRpcMessage
    } catch {
      return
    }
    if (typeof message.id !== "number") return
    const pending = this.pending.get(message.id)
    if (!pending) return
    this.pending.delete(message.id)
    clearTimeout(pending.timer)
    if (message.error) pending.reject(new Error(rpcErrorMessage(message)))
    else pending.resolve(message.result)
  }

  private handleExit(): void {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error(`Serveur MCP « ${this.server} » arrêté.`))
    }
    this.pending.clear()
  }

  private async write(message: Record<string, unknown>): Promise<void> {
    if (this.closed || !this.child.stdin || typeof this.child.stdin === "number") {
      throw new Error(`Serveur MCP « ${this.server} » non disponible.`)
    }
    try {
      this.child.stdin.write(`${JSON.stringify(message)}\n`)
      await this.child.stdin.flush()
    } catch (error) {
      throw new Error(`Écriture MCP impossible (${this.server}) : ${clean(errorText(error))}`)
    }
  }

  private request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error(`Serveur MCP « ${this.server} » arrêté.`))
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"))
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      const onAbort = () => {
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        clearTimeout(pending.timer)
        reject(new DOMException("Aborted", "AbortError"))
      }
      const timer = setTimeout(() => {
        this.pending.delete(id)
        signal?.removeEventListener("abort", onAbort)
        reject(new Error(`Délai MCP dépassé (${this.timeoutMs} ms) pour ${method} (${this.server}).`))
      }, this.timeoutMs)
      this.pending.set(id, {
        resolve: (value) => { signal?.removeEventListener("abort", onAbort); resolve(value) },
        reject: (error) => { signal?.removeEventListener("abort", onAbort); reject(error) },
        timer,
      })
      signal?.addEventListener("abort", onAbort, { once: true })
      this.write({ jsonrpc: "2.0", id, method, params }).catch((error) => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(errorText(error)))
      })
    })
  }

  private async notify(method: string, params: unknown): Promise<void> {
    await this.write({ jsonrpc: "2.0", method, params })
  }

  async connect(): Promise<void> {
    if (this.initialized) return
    await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "2.0-code", version: "0.1.0" },
    })
    await this.notify("notifications/initialized", {})
    this.initialized = true
  }

  async listTools(): Promise<McpTool[]> {
    if (this.tools) return this.tools
    if (!this.initialized) await this.connect()
    const tools: McpTool[] = []
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      const result = await this.request("tools/list", cursor ? { cursor } : {})
      const record = result && typeof result === "object" ? (result as Record<string, unknown>) : {}
      if (Array.isArray(record.tools)) {
        for (const raw of record.tools) {
          if (!raw || typeof raw !== "object") continue
          const item = raw as Record<string, unknown>
          if (typeof item.name !== "string" || !item.name) continue
          const inputSchema =
            item.inputSchema && typeof item.inputSchema === "object" && !Array.isArray(item.inputSchema)
              ? (item.inputSchema as Record<string, unknown>)
              : undefined
          tools.push({
            name: item.name,
            description: typeof item.description === "string" ? item.description : undefined,
            inputSchema,
          })
        }
      }
      cursor = typeof record.nextCursor === "string" && record.nextCursor ? record.nextCursor : undefined
      if (!cursor) break
    }
    this.tools = tools
    return tools
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ output: string; isError: boolean }> {
    const result = await this.request("tools/call", { name, arguments: args }, signal)
    return formatToolResult(result)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error(`Serveur MCP « ${this.server} » fermé.`))
    }
    this.pending.clear()
    try {
      this.child.kill()
    } catch {
      // Déjà terminé.
    }
  }
}

class RemoteMcpClient implements McpClient {
  readonly server: string
  private readonly timeoutMs: number
  private nextId = 1
  private sessionID: string | undefined
  private initialized = false
  private tools: McpTool[] | undefined
  private closed = false

  constructor(server: string, private readonly config: McpRemoteServerConfig) {
    this.server = server
    this.timeoutMs = config.timeoutMs ?? TIMEOUT_DEFAULT
  }

  private headers(expectStream: boolean): Record<string, string> {
    return {
      "Content-Type": "application/json",
      Accept: expectStream ? "application/json, text/event-stream" : "application/json",
      ...(this.config.headers ?? {}),
      ...(this.sessionID ? { "Mcp-Session-Id": this.sessionID } : {}),
    }
  }

  private async post(payload: Record<string, unknown>, expectResponse: boolean, signal?: AbortSignal): Promise<unknown> {
    let response: Response
    try {
      response = await fetch(this.config.url, {
        method: "POST",
        headers: this.headers(expectResponse),
        body: JSON.stringify(payload),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs),
      })
    } catch (error) {
      throw new Error(`Serveur MCP distant « ${this.server} » injoignable : ${clean(errorText(error))}`)
    }
    const session = response.headers.get("mcp-session-id")
    if (session) this.sessionID = session
    if (!response.ok) {
      // Ne pas répercuter le corps distant : il pourrait contenir des en-têtes
      // d'authentification recopiés par le service.
      throw new Error(`HTTP ${response.status} du serveur MCP « ${this.server} ».`)
    }
    if (!expectResponse) return undefined
    const contentType = response.headers.get("content-type") ?? ""
    if (contentType.includes("text/event-stream")) {
      return await this.readSse(response, payload.id)
    }
    const text = await response.text()
    if (!text.trim()) throw new Error(`Réponse vide du serveur MCP « ${this.server} ».`)
    let message: JsonRpcMessage
    try {
      message = JSON.parse(text) as JsonRpcMessage
    } catch {
      throw new Error(`Réponse JSON invalide du serveur MCP « ${this.server} ».`)
    }
    if (message.error) throw new Error(rpcErrorMessage(message))
    return message.result
  }

  private async readSse(response: Response, requestId: unknown): Promise<unknown> {
    if (!response.body) throw new Error(`Flux SSE absent du serveur MCP « ${this.server} ».`)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let data: string[] = []
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let index: number
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, "")
          buffer = buffer.slice(index + 1)
          if (line === "") {
            if (data.length > 0) {
              const parsed = this.parseSseData(data.join("\n"), requestId)
              if (parsed !== undefined) {
                await reader.cancel().catch(() => undefined)
                return parsed
              }
            }
            data = []
          } else if (line.startsWith("data:")) {
            data.push(line.slice(5).trimStart())
          }
        }
      }
      if (data.length > 0) {
        const parsed = this.parseSseData(data.join("\n"), requestId)
        if (parsed !== undefined) return parsed
      }
    } finally {
      reader.releaseLock()
    }
    throw new Error(`Réponse SSE incomplète du serveur MCP « ${this.server} ».`)
  }

  private parseSseData(payload: string, requestId: unknown): unknown {
    let message: JsonRpcMessage
    try {
      message = JSON.parse(payload) as JsonRpcMessage
    } catch {
      return undefined
    }
    if (message.id !== requestId) return undefined
    if (message.error) throw new Error(rpcErrorMessage(message))
    return message.result
  }

  private request(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error(`Serveur MCP « ${this.server} » fermé.`))
    const id = this.nextId++
    return this.post({ jsonrpc: "2.0", id, method, params }, true, signal)
  }

  async connect(): Promise<void> {
    if (this.initialized) return
    await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "2.0-code", version: "0.1.0" },
    })
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }, false).catch(() => undefined)
    this.initialized = true
  }

  async listTools(): Promise<McpTool[]> {
    if (this.tools) return this.tools
    if (!this.initialized) await this.connect()
    const tools: McpTool[] = []
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      const result = await this.request("tools/list", cursor ? { cursor } : {})
      const record = result && typeof result === "object" ? (result as Record<string, unknown>) : {}
      if (Array.isArray(record.tools)) {
        for (const raw of record.tools) {
          if (!raw || typeof raw !== "object") continue
          const item = raw as Record<string, unknown>
          if (typeof item.name !== "string" || !item.name) continue
          tools.push({
            name: item.name,
            description: typeof item.description === "string" ? item.description : undefined,
            inputSchema:
              item.inputSchema && typeof item.inputSchema === "object" && !Array.isArray(item.inputSchema)
                ? (item.inputSchema as Record<string, unknown>)
                : undefined,
          })
        }
      }
      cursor = typeof record.nextCursor === "string" && record.nextCursor ? record.nextCursor : undefined
      if (!cursor) break
    }
    this.tools = tools
    return tools
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ output: string; isError: boolean }> {
    const result = await this.request("tools/call", { name, arguments: args }, signal)
    return formatToolResult(result)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (!this.sessionID) return
    try {
      await fetch(this.config.url, {
        method: "DELETE",
        headers: this.headers(false),
        signal: AbortSignal.timeout(2_000),
      })
    } catch {
      // Fermeture best-effort.
    }
  }
}

function sanitizeName(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "")
  return cleaned || "tool"
}

export function exposedMcpToolName(server: string, tool: string, used?: Set<string>): string {
  const base = `mcp_${sanitizeName(server)}_${sanitizeName(tool)}`.slice(0, 60)
  if (!used) return base
  let candidate = base
  let counter = 2
  while (used.has(candidate)) {
    const suffix = `_${counter++}`
    candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`
  }
  used.add(candidate)
  return candidate
}

export interface McpManager {
  readonly tools: McpToolInfo[]
  readonly errors: Array<{ server: string; message: string }>
  definitions(): McpToolDefinition[]
  call(exposedName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ title: string; output: string; isError: boolean }>
  close(): Promise<void>
}

/**
 * Se connecte à tous les serveurs MCP activés en parallèle. Un serveur en échec
 * est isolé : les autres restent disponibles et l'erreur est exposée dans `errors`.
 */
export async function connectMcpServers(
  servers: Record<string, McpServerConfig>,
): Promise<McpManager> {
  const entries = Object.entries(servers).filter(([, config]) => config.enabled !== false)
  const clients = new Map<string, McpClient>()
  const errors: Array<{ server: string; message: string }> = []
  const connected: Array<{ server: string; client: McpClient; tools: McpTool[] }> = []

  await Promise.all(
    entries.map(async ([name, config]) => {
      let client: McpClient | undefined
      try {
        client = config.type === "local" ? new StdioMcpClient(name, config) : new RemoteMcpClient(name, config)
        await client.connect()
        const tools = await client.listTools()
        connected.push({ server: name, client, tools })
      } catch (error) {
        errors.push({ server: name, message: clean(errorText(error), 400) })
        try {
          await client?.close()
        } catch {
          // Ignorer.
        }
      }
    }),
  )

  connected.sort((a, b) => a.server.localeCompare(b.server))
  const usedNames = new Set<string>()
  const toolInfos: McpToolInfo[] = []
  const byExposed = new Map<string, { server: string; original: string }>()
  for (const entry of connected) {
    clients.set(entry.server, entry.client)
    for (const tool of entry.tools) {
      const exposedName = exposedMcpToolName(entry.server, tool.name, usedNames)
      toolInfos.push({ ...tool, server: entry.server, exposedName })
      byExposed.set(exposedName, { server: entry.server, original: tool.name })
    }
  }

  return {
    tools: toolInfos,
    errors,
    definitions(): McpToolDefinition[] {
      return toolInfos.map((tool) => ({
        type: "function",
        function: {
          name: tool.exposedName,
          description: `[MCP ${tool.server}] ${tool.description ?? tool.name}`.slice(0, 1_000),
          parameters:
            tool.inputSchema && typeof tool.inputSchema === "object"
              ? { type: "object", ...tool.inputSchema }
              : { type: "object", properties: {} },
        },
      }))
    },
    async call(exposedName, args, signal) {
      const target = byExposed.get(exposedName)
      if (!target) throw new Error(`Outil MCP inconnu : ${exposedName}`)
      const client = clients.get(target.server)
      if (!client) throw new Error(`Serveur MCP indisponible : ${target.server}`)
      const result = await client.callTool(target.original, args, signal)
      return { title: `${target.server}/${target.original}`, ...result }
    },
    async close() {
      await Promise.all(
        [...clients.values()].map(async (client) => {
          try {
            await client.close()
          } catch {
            // Fermeture best-effort.
          }
        }),
      )
      clients.clear()
    },
  }
}

import { For, Match, Show, Switch, createMemo, createSignal, onCleanup } from "solid-js"
import { decodePasteBytes, type InputRenderable, type ScrollBoxRenderable } from "@opentui/core"
import { render, useKeyboard, usePaste, useRenderer, useTerminalDimensions } from "@opentui/solid"
import { VERSION } from "@twocode/schema"
import fs from "node:fs/promises"
import fsSync from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  appendPastedSecret,
  copyText as copyTextToClipboard,
  MAX_CONNECT_SECRET_LENGTH,
  nextCtrlCState,
  readText as readTextFromClipboard,
  sanitizePastedSecret,
} from "./clipboard"
import { expandCustomCommand, loadCustomCommands } from "../../core/src/custom-commands"
import { loadSkills } from "../../core/src/skills"
import { credentialFormatHint } from "../../core/src/credential-format"

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 100_000) return `${(value / 1_000).toFixed(1)}K`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(Math.max(0, Math.round(value)))
}

function uiPreferencesFile(): string {
  const root = process.env.TWOCODE_HOME
    ? path.resolve(process.env.TWOCODE_HOME)
    : path.join(os.homedir(), ".2code")
  return path.join(root, "ui-preferences.json")
}

function readTuiLanguage(): TuiLanguage {
  try {
    const parsed = JSON.parse(fsSync.readFileSync(uiPreferencesFile(), "utf8")) as { language?: unknown }
    return parsed.language === "en" ? "en" : "fr"
  } catch {
    return "fr"
  }
}
import type {
  BusEvent,
  MessageInfo,
  PermissionReply,
  PermissionRequest,
  SessionInfo,
  Todo,
  ImageAttachment,
} from "@twocode/schema"

export interface TuiProviderModel {
  id: string
  name: string
  contextWindow?: number
}

export interface TuiProvider {
  id: string
  name: string
  configured: boolean
  models: TuiProviderModel[]
  baseURL?: string
  support?: "implemented" | "custom" | "catalog-only"
  docs?: string
  discovery?: { source: "dynamic" | "fallback"; message?: string; fetchedAt?: number; cached?: boolean }
}

export interface TuiProviderModelsResult {
  provider: string
  configured: boolean
  source: "dynamic" | "fallback"
  cached?: boolean
  fetchedAt: number
  error?: string
  message?: string
  models: TuiProviderModel[]
}

export interface TuiProviderCredential {
  id: string
  provider?: string
  label: string
  active: boolean
  updatedAt?: number
}

export interface TuiChatGPTAccount {
  id: string
  label: string
  active: boolean
  email?: string
  expiresAt?: number
  updatedAt?: number
}

export interface TuiCyberNeurovaIdentity {
  sub: string
  name?: string
  picture?: string
  email?: string
  email_verified?: boolean
}

export interface TuiCyberNeurovaAccountStatus {
  connected: boolean
  identity?: TuiCyberNeurovaIdentity
  expiresAt?: number
  expired: boolean
  canRefresh: boolean
  clientIdConfigured: boolean
  modelsAccess: false
  note: string
}

export interface TuiCyberNeurovaLoginOptions {
  onOAuthLink?: (url: string) => void
  onBrowserError?: (error: Error) => void
}

export interface TuiCyberNeurovaLogoutResult {
  success: boolean
  remoteRevoked: boolean
  account?: TuiCyberNeurovaAccountStatus
}

export interface TuiClient {
  getConfig(): Promise<{ provider?: string; model?: string; workspace?: string; error?: string; permissionMode?: string }>
  getProviders?(): Promise<{ providers: TuiProvider[] }>
  getRecentPrompts?(workspace?: string, limit?: number): Promise<{ prompts: string[] }>
  listSessions(): Promise<SessionInfo[]>
  createSession(input: {
    workspace?: string
    provider?: string
    model?: string
    permissionMode?: "ask" | "auto" | "readonly"
    title?: string
  }): Promise<SessionInfo>
  getSession(id: string): Promise<{ session: SessionInfo; messages: MessageInfo[] }>
  updateSession(
    id: string,
    patch: { title?: string; provider?: string; model?: string; permissionMode?: "ask" | "auto" | "readonly" },
  ): Promise<SessionInfo>
  abortSession(id: string): Promise<{ aborted: boolean }>
  undo(id: string): Promise<{ path: string | null; action: "restored" | "removed" | "none" }>
  compact(id: string): Promise<{ summary: string }>
  replyPermission(id: string, reply: PermissionReply): Promise<{ ok: boolean }>
  connectProvider?(provider: string, apiKey: string, label?: string): Promise<{ provider: string; connected: boolean; credential?: TuiProviderCredential }>
  getProviderModels?(provider: string, refresh?: boolean): Promise<TuiProviderModelsResult>
  disconnectProvider?(provider: string, credentialId?: string): Promise<{ provider: string; connected: boolean; credentials?: TuiProviderCredential[] }>
  getProviderCredentials?(provider: string): Promise<{ provider: string; credentials: TuiProviderCredential[] }>
  setActiveProviderCredential?(provider: string, credentialId: string): Promise<{ provider: string; activeId: string; credentials: TuiProviderCredential[] }>
  getChatGPTAccounts?(): Promise<{ activeId?: string; accounts: TuiChatGPTAccount[] }>
  setActiveChatGPTAccount?(accountId: string): Promise<{ activeId?: string; accounts: TuiChatGPTAccount[] }>
  disconnectChatGPTAccount?(accountId: string): Promise<{ success: boolean; remoteRevoked: boolean; activeId?: string; accounts: TuiChatGPTAccount[] }>
  promptStream(sessionID: string, prompt: string, signal?: AbortSignal, attachments?: ImageAttachment[]): AsyncGenerator<BusEvent>
}

export interface TuiOptions {
  client: TuiClient
  workspace: string
  loginChatGPT?: (options?: { addAccount?: boolean; label?: string }) => Promise<void>
  cyberNeurovaAccount?: TuiCyberNeurovaAccountStatus
  loginCyberNeurovaAccount?: (options?: TuiCyberNeurovaLoginOptions) => Promise<TuiCyberNeurovaAccountStatus | void>
  getCyberNeurovaAccountStatus?: () => Promise<TuiCyberNeurovaAccountStatus> | TuiCyberNeurovaAccountStatus
  refreshCyberNeurovaAccount?: () => Promise<TuiCyberNeurovaAccountStatus>
  logoutCyberNeurovaAccount?: () => Promise<TuiCyberNeurovaLogoutResult>
  cyberNeurovaOAuthConfigured?: boolean
  initialSessionID?: string
  verbose?: boolean
  copyText?: (text: string) => Promise<void>
  readText?: () => Promise<string>
}

type ItemKind = "welcome" | "user" | "assistant" | "tool" | "system" | "error"

interface Item {
  id: string
  kind: ItemKind
  text: string
  title?: string
  pending?: boolean
  isError?: boolean
  streaming?: boolean
}

type PaletteMode = "commands" | "settings" | "models" | "permissions" | "sessions" | "connect"
type TuiLanguage = "fr" | "en"

interface PaletteItem {
  id: string
  label: string
  description: string
  badge?: string
  keywords?: string
  submenu?: PaletteMode
  action: () => void | Promise<void>
}

interface ConnectRow {
  id: string
  kind: "add" | "reauth" | "credential" | "account" | "refresh" | "logout"
  label: string
  detail?: string
  active?: boolean
}

interface AppProps extends TuiOptions {}

const theme = {
  bg: "#0b0f14",
  topbar: "#0d1117",
  panel: "#0d131a",
  input: "#0f1722",
  border: "#30363d",
  borderSoft: "#21262d",
  accent: "#58a6ff",
  accentSoft: "#79c0ff",
  green: "#3fb950",
  greenBright: "#7ee787",
  amber: "#d29922",
  red: "#f85149",
  text: "#e6edf3",
  muted: "#8b949e",
  dim: "#6e7681",
  purple: "#bc8cff",
  selection: "#1f6feb",
  userBubble: "#0f1b2d",
  permissionBg: "#1a1508",
} as const

const LOGO_COLORS = ["#58a6ff", "#79c0ff", "#a5d6ff", "#7ee787", "#56d364"]

const PALETTE_TITLES: Record<PaletteMode, string> = {
  commands: "Menu des commandes",
  settings: "Settings · Language",
  models: "Choisir un modèle",
  permissions: "Mode de permissions",
  sessions: "Reprendre une session",
  connect: "Connecter un fournisseur",
}

const PALETTE_PLACEHOLDERS: Record<PaletteMode, string> = {
  commands: "Rechercher une commande…",
  settings: "Choisir une langue…",
  models: "Filtrer les fournisseurs et modèles…",
  permissions: "Filtrer les modes d'accès…",
  sessions: "Filtrer par titre, modèle ou dossier…",
  connect: "Rechercher un fournisseur…",
}

const HELP_SHORTCUTS: Array<[string, string]> = [
  ["Ctrl+P", "Menu des commandes"],
  ["Ctrl+N", "Nouvelle session"],
  ["Ctrl+O", "Reprendre session"],
  ["↑ / ↓", "Parcourir les prompts récents et restaurer le brouillon"],
  ["Ctrl+C", "Annuler / quitter"],
  ["Ctrl+Q", "Quitter"],
  ["Échap", "Fermer / annuler"],
  ["Entrée", "Envoyer le message"],
  ["Coller", "Collage texte géré par le terminal (souvent Ctrl+V)"],
  ["Copier", "Sélection et raccourci gérés par le terminal"],
  ["/", "Commandes du champ"],
]

const HELP_COMMANDS: Array<[string, string]> = [
  ["/options", "Menu des commandes"],
  ["/connect [fournisseur]", "Gérer les connexions de fournisseurs"],
  ["/new", "Nouvelle session"],
  ["/sessions", "Choisir une session"],
  ["/session [id]", "Courante / charger"],
  ["/model [p/m]", "Courant / changer"],
  ["/permissions", "Mode de permissions"],
  ["/auto /ask /readonly", "Changer le mode"],
  ["/undo", "Annuler une modification"],
  ["/compact", "Résumer la conversation"],
  ["/tokens", "Consommation de tokens"],
  ["/title [texte]", "Titre de la session"],
  ["/id", "Copier l’identifiant de session"],
  ["/export", "Copier la transcription"],
  ["/abort", "Annuler l'exécution"],
  ["/exit", "Quitter"],
]

const HELP_FOOTER = "Tapez / dans le champ · Ctrl+P ouvre le menu · Échap ou Entrée pour fermer"

let itemCounter = 0
function localID(prefix: string): string {
  itemCounter++
  return `${prefix}-${Date.now()}-${itemCounter}`
}

function clip(text: string, max: number): string {
  if (max <= 1) return ""
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}

type MarkdownBlock = { kind: "prose"; text: string } | { kind: "code"; language: string; text: string }

export function markdownBlocks(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  const fence = /^\s*```([^\n`]*)\n([\s\S]*?)^\s*```\s*$/gm
  let cursor = 0
  for (const match of source.matchAll(fence)) {
    const start = match.index ?? 0
    const before = source.slice(cursor, start)
    if (before.trim()) blocks.push({ kind: "prose", text: cleanMarkdown(before.trimEnd()) })
    blocks.push({ kind: "code", language: match[1].trim(), text: match[2].replace(/\n$/, "") })
    cursor = start + match[0].length
  }
  const tail = source.slice(cursor)
  if (tail.trim()) blocks.push({ kind: "prose", text: cleanMarkdown(tail.trimStart()) })
  return blocks.length ? blocks : [{ kind: "prose", text: cleanMarkdown(source) }]
}

function cleanMarkdown(text: string): string {
  return text.split("\n").map((line) => line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*[-*+]\s+/, "• ")
    .replace(/^\s*>\s?/, "│ ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, "$1$2")
    .replace(/\*(.+?)\*|_(.+?)_/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)"))
    .join("\n")
}

function toolPreview(tool: string, input: Record<string, unknown>): string {
  if (tool === "read_file" || tool === "write_file" || tool === "edit_file" || tool === "list_dir") {
    return String(input.path ?? ".")
  }
  if (tool === "glob" || tool === "grep") {
    return `${String(input.pattern ?? "")}${input.path ? ` · ${String(input.path)}` : ""}`
  }
  if (tool === "bash") return String(input.command ?? "")
  if (tool === "webfetch") return String(input.url ?? "")
  if (tool === "update_plan") return `${Array.isArray(input.todos) ? input.todos.length : 0} tâche(s)`
  try {
    return JSON.stringify(input)
  } catch {
    return tool
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function planSummary(todos: Todo[]): string {
  if (todos.length === 0) return ""
  const done = todos.filter((todo) => todo.status === "completed").length
  const active = todos.find((todo) => todo.status === "in_progress")
  return ` · plan ${done}/${todos.length}${active ? ` — ${active.content.slice(0, 30)}` : ""}`
}

function permissionLabel(mode: string | undefined): string {
  if (mode === "auto") return "Automatique"
  if (mode === "readonly") return "Lecture seule"
  if (mode === "ask") return "Demander"
  return mode ?? "—"
}

function permissionColor(mode: string | undefined): string {
  if (mode === "auto") return theme.amber
  if (mode === "readonly") return theme.accentSoft
  return theme.green
}

function formatCyberNeurovaRemaining(expiresAt?: number): string {
  if (!expiresAt) return ""
  const diff = expiresAt - Date.now()
  if (diff <= 0) return "jeton expiré"
  const minutes = Math.ceil(diff / 60_000)
  return minutes < 60 ? `valide ~${minutes} min` : `valide ~${Math.round(minutes / 60)} h`
}

function cyberNeurovaIdentityLabel(status?: TuiCyberNeurovaAccountStatus): string {
  const identity = status?.identity
  if (!identity) return "Compte CyberNeurova"
  const name = identity.name ?? "(sans nom)"
  return identity.email ? `${name} <${identity.email}>` : name
}

function cyberNeurovaAccountDetail(status?: TuiCyberNeurovaAccountStatus): string {
  if (!status?.connected) return ""
  const identity = status.identity
  const parts = [`sub ${identity?.sub ?? "inconnu"}`]
  if (status.expired) {
    parts.push(status.canRefresh ? "jeton expiré (renouvellement possible)" : "jeton expiré (reconnexion requise)")
  } else if (status.expiresAt) {
    parts.push(formatCyberNeurovaRemaining(status.expiresAt))
  }
  if (!status.canRefresh) parts.push("renouvellement indisponible")
  return parts.filter(Boolean).join(" · ")
}

function spanStyle(color: string) {
  return { style: { fg: color } as Record<string, unknown> }
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
}

function paletteMatches(item: PaletteItem, query: string): boolean {
  const needle = normalizeText(query).trim()
  if (!needle) return true
  const haystack = normalizeText([item.label, item.description, item.badge ?? "", item.keywords ?? ""].join(" "))
  return needle.split(/\s+/).every((part) => haystack.includes(part))
}

function messagesToItems(messages: MessageInfo[]): Item[] {
  const out: Item[] = []
  for (const message of messages) {
    if (message.role === "user") {
      out.push({ id: message.id, kind: "user", text: message.content })
    } else if (message.role === "assistant") {
      if (message.content.trim()) {
        out.push({ id: message.id, kind: "assistant", text: message.content })
      }
    } else {
      out.push({
        id: message.id,
        kind: "tool",
        title: message.name ?? "tool",
        text: clip(message.content, 8000),
        pending: false,
        isError: false,
      })
    }
  }
  return out
}

export function App(props: AppProps) {
  const renderer = useRenderer()
  const dimensions = useTerminalDimensions()

  const [items, setItems] = createSignal<Item[]>([])
  const [session, setSession] = createSignal<SessionInfo | null>(null)
  const [input, setInput] = createSignal("")
  const [stagedImages, setStagedImages] = createSignal<Array<ImageAttachment & { size: number }>>([])
  const [busy, setBusy] = createSignal(false)
  const [status, setStatus] = createSignal("Initialisation…")
  const [activeAgent, setActiveAgent] = createSignal("")
  const [agentProgress, setAgentProgress] = createSignal("")
  const [permission, setPermission] = createSignal<PermissionRequest | null>(null)
  const [todos, setTodos] = createSignal<Todo[]>([])
  const [configWarning, setConfigWarning] = createSignal("")
  const [landingNotice, setLandingNotice] = createSignal("")
  const [language, setLanguage] = createSignal<TuiLanguage>(readTuiLanguage())

  const [paletteOpen, setPaletteOpen] = createSignal(false)
  const [paletteMode, setPaletteMode] = createSignal<PaletteMode>("commands")
  const [paletteQuery, setPaletteQuery] = createSignal("")
  const [paletteIndex, setPaletteIndex] = createSignal(0)
  const [paletteError, setPaletteError] = createSignal("")
  const [helpOpen, setHelpOpen] = createSignal(false)
  const [connectOpen, setConnectOpen] = createSignal(false)
  const [connectTarget, setConnectTarget] = createSignal<TuiProvider | null>(null)
  const [connectSecret, setConnectSecret] = createSignal("")
  const [connectSaving, setConnectSaving] = createSignal(false)
  const [connectOAuthRunning, setConnectOAuthRunning] = createSignal(false)
  const [connectOAuthUrl, setConnectOAuthUrl] = createSignal("")
  const [connectCredentials, setConnectCredentials] = createSignal<TuiProviderCredential[]>([])
  const [connectAccounts, setConnectAccounts] = createSignal<TuiChatGPTAccount[]>([])
  const [cyberNeurovaAccount, setCyberNeurovaAccount] = createSignal<TuiCyberNeurovaAccountStatus | undefined>(props.cyberNeurovaAccount)
  const [connectSelection, setConnectSelection] = createSignal(0)
  const [connectDeleteArmed, setConnectDeleteArmed] = createSignal(false)
  const [connectNotice, setConnectNotice] = createSignal("")
  const [connectStage, setConnectStage] = createSignal<"input" | "models">("input")
  const [connectModels, setConnectModels] = createSignal<TuiProviderModel[]>([])
  const [connectModelsSource, setConnectModelsSource] = createSignal<"dynamic" | "fallback" | null>(null)
  const [connectModelsMessage, setConnectModelsMessage] = createSignal("")
  const [connectModelsLoading, setConnectModelsLoading] = createSignal(false)
  const [connectModelFilter, setConnectModelFilter] = createSignal("")
  const [connectModelSelection, setConnectModelSelection] = createSignal(0)

  const [providers, setProviders] = createSignal<TuiProvider[]>([])
  const [providersLoaded, setProvidersLoaded] = createSignal(false)
  const [providersLoading, setProvidersLoading] = createSignal(false)
  const [sessions, setSessions] = createSignal<SessionInfo[]>([])
  const [sessionsLoaded, setSessionsLoaded] = createSignal(false)
  const [sessionsLoading, setSessionsLoading] = createSignal(false)

  let scrollRef: ScrollBoxRenderable | undefined
  let inputRef: InputRenderable | undefined
  let paletteInputRef: InputRenderable | undefined
  let abortController: AbortController | null = null
  const promptHistory: string[] = []
  let historyIndex = -1
  let historyDraft = ""
  let historyDraftCursor = 0
  let ctrlCCount = 0
  let lastCtrlCAt = 0
  let connectRequestId = 0

  // -------------------------------------------------------------------------
  // Dimensions et thème adaptatif
  // -------------------------------------------------------------------------
  const width = () => dimensions().width
  const height = () => dimensions().height
  const useBigLogo = () => width() >= 70 && height() >= 24
  const landingPanelWidth = () => Math.max(16, Math.min(80, width() - 4))
  const landingContentWidth = () => Math.max(8, landingPanelWidth() - 4)
  const paletteWidth = () => Math.max(30, Math.min(84, width() - 4))
  const paletteContentWidth = () => Math.max(10, paletteWidth() - 4)
  const helpPanelWidth = () => Math.max(40, Math.min(90, width() - 2))
  const helpContentWidth = () => Math.max(20, helpPanelWidth() - 4)
  const helpLeftWidth = () => Math.max(26, Math.floor((helpContentWidth() - 2) * 0.42))
  const paletteMaxRows = () => Math.max(3, Math.min(9, height() - 13))

  const hasConversation = createMemo(() => items().length > 0)
  const visibleItems = createMemo(() => {
    return items().filter((item) => item.kind !== "assistant" || item.text || item.streaming)
  })

  const statusColor = () => {
    if (busy()) return theme.accent
    if (/erreur|requis|incompl|échec/i.test(status())) return theme.amber
    return theme.green
  }

  // -------------------------------------------------------------------------
  // Transcript et notifications
  // -------------------------------------------------------------------------
  const scrollToBottom = () => {
    try {
      scrollRef?.scrollTo?.(Infinity)
    } catch {
      // Le défilement collant prend le relais si le défilement manuel échoue.
    }
  }

  const pushItem = (item: Omit<Item, "id"> & { id?: string }): string => {
    const id = item.id ?? localID(item.kind)
    const complete: Item = { ...item, id }
    setItems((previous) => [...previous.slice(-500), complete])
    queueMicrotask(scrollToBottom)
    return id
  }

  const updateItem = (id: string, patch: Partial<Item>) => {
    setItems((previous) => previous.map((item) => (item.id === id ? { ...item, ...patch } : item)))
    queueMicrotask(scrollToBottom)
  }

  const patchById = (id: string, updater: (item: Item) => Item) => {
    setItems((previous) => previous.map((item) => (item.id === id ? updater(item) : item)))
    queueMicrotask(scrollToBottom)
  }

  const system = (text: string) => pushItem({ kind: "system", text })
  const errorItem = (text: string) => pushItem({ kind: "error", text })

  const announce = (text: string) => {
    if (items().length > 0) system(text)
    else setLandingNotice(text)
  }

  const showError = (text: string) => {
    if (items().length > 0) errorItem(text)
    else setConfigWarning(text)
  }

  const reportError = (error: unknown) => {
    const text = errorText(error)
    setStatus("Erreur")
    showError(text)
  }

  const requireCurrent = (): SessionInfo => {
    const current = session()
    if (!current) {
      throw new Error("Aucune session active — configurez votre fournisseur dans .env puis relancez 2code.")
    }
    return current
  }

  const notifyBusy = () => {
    setStatus("Exécution en cours — patientez ou Ctrl+C pour annuler")
  }

  // -------------------------------------------------------------------------
  // Sessions, fournisseurs et actions
  // -------------------------------------------------------------------------
  const refreshSession = async () => {
    const current = session()
    if (!current) return
    try {
      const data = await props.client.getSession(current.id)
      setSession(data.session)
      setTodos(data.session.todos)
    } catch {
      // Conserver l'instantané courant en cas d'erreur transitoire.
    }
  }

  const loadSession = async (sessionID: string) => {
    const data = await props.client.getSession(sessionID)
    setSession(data.session)
    setTodos(data.session.todos)
    setItems(messagesToItems(data.messages))
    setPermission(null)
    setConfigWarning("")
    setLandingNotice("")
    setStatus("Prêt")
    setInput("")
  }

  const createFreshSession = async (template?: SessionInfo | null) => {
    const created = await props.client.createSession({
      workspace: props.workspace,
      provider: template?.provider,
      model: template?.model,
      permissionMode: template?.permissionMode,
    })
    setSession(created)
    setTodos(created.todos)
    setItems([])
    setPermission(null)
    setConfigWarning("")
    setLandingNotice("")
    setStatus("Prêt")
    setInput("")
    return created
  }

  const ensureProviders = async (force = false) => {
    if (providersLoading()) return
    if (providersLoaded() && !force) return
    if (!props.client.getProviders) {
      setProvidersLoaded(true)
      return
    }
    setProvidersLoading(true)
    try {
      const data = await props.client.getProviders()
      setProviders(data.providers)
      setProvidersLoaded(true)
    } catch (error) {
      if (paletteMode() === "models") setPaletteError(errorText(error))
    } finally {
      setProvidersLoading(false)
    }
  }

  const refreshConnectionState = async () => {
    setProvidersLoaded(false)
    await ensureProviders(true)
    const config = await props.client.getConfig().catch(() => undefined)
    if (!session() && config && !config.error) setConfigWarning("")
  }

  const resetConnectModelState = () => {
    setConnectStage("input")
    setConnectModels([])
    setConnectModelsSource(null)
    setConnectModelsMessage("")
    setConnectModelsLoading(false)
    setConnectModelFilter("")
    setConnectModelSelection(0)
  }

  const connectFilteredModels = (): TuiProviderModel[] => {
    const terms = connectModelFilter().toLowerCase().split(/\s+/).filter(Boolean)
    const all = connectModels()
    if (!terms.length) return all
    return all.filter((model) => {
      const haystack = `${model.name} ${model.id}`.toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
  }

  const connectModelWindow = () => {
    const list = connectFilteredModels()
    if (!list.length) return { start: 0, rows: [] as TuiProviderModel[] }
    const maxRows = Math.max(3, Math.min(9, height() - 18))
    const selection = Math.max(0, Math.min(connectModelSelection(), list.length - 1))
    let start = Math.max(0, selection - Math.floor(maxRows / 2))
    if (start + maxRows > list.length) start = Math.max(0, list.length - maxRows)
    return { start, rows: list.slice(start, start + maxRows) }
  }

  const selectedConnectModel = (): TuiProviderModel | undefined => {
    const list = connectFilteredModels()
    if (!list.length) return undefined
    return list[Math.max(0, Math.min(connectModelSelection(), list.length - 1))]
  }

  const moveConnectModelSelection = (delta: number) => {
    const length = connectFilteredModels().length
    if (!length) return
    setConnectModelSelection((current) => (Math.max(0, Math.min(current, length - 1)) + delta + length) % length)
  }

  const beginProviderConnection = (provider: TuiProvider) => {
    if (provider.support === "catalog-only") {
      const endpoint = providers().find((entry) => entry.id === provider.id)
      const docs = provider.docs ? ` Documentation: ${provider.docs}` : ""
      system(`${provider.name} est répertorié dans le catalogue, mais son authentification n’est pas intégrée. Configurez-le dans .2code.json (endpoint, modèle et clé) avant utilisation.${endpoint?.baseURL ? ` Endpoint catalogué : ${endpoint.baseURL}.` : ""}${docs}`)
      setPaletteOpen(false)
      setPaletteQuery("")
      focusComposer()
      return
    }
    setPaletteOpen(false)
    setPaletteQuery("")
    connectRequestId += 1
    resetConnectModelState()
    setConnectTarget(provider)
    setConnectSecret("")
    setConnectCredentials([])
    setConnectAccounts([])
    setConnectOAuthUrl("")
    setConnectSelection(0)
    setConnectDeleteArmed(false)
    setConnectNotice("")
    setConnectOpen(true)
    void loadConnectEntries(provider)
  }

  const cyberNeurovaAccountId = "cyberneurova-account"
  const providerAuthKind = (provider: TuiProvider | null): "chatgpt" | "cyberneurova-account" | "key" => {
    const id = provider?.id.toLowerCase()
    if (id === "chatgpt") return "chatgpt"
    if (id === cyberNeurovaAccountId) return "cyberneurova-account"
    return "key"
  }
  const cyberNeurovaAccountReady = () => Boolean(props.cyberNeurovaOAuthConfigured && props.loginCyberNeurovaAccount)
  const cyberNeurovaAccountProvider = (): TuiProvider => ({
    id: cyberNeurovaAccountId,
    name: "Compte CyberNeurova (OAuth)",
    configured: false,
    models: [],
    support: "implemented",
  })

  const connectRows = (): ConnectRow[] => {
    const kind = providerAuthKind(connectTarget())
    if (kind === "chatgpt") {
      const accounts = connectAccounts()
      const rows: ConnectRow[] = [{ id: "__add", kind: "add", label: "＋ Ajouter un compte" }]
      if (accounts.length) rows.push({ id: "__reauth", kind: "reauth", label: "↻ Reconnecter le compte actif" })
      for (const account of accounts) {
        rows.push({
          id: account.id,
          kind: "account",
          label: `${account.label}${account.active ? " (actif)" : ""}`,
          ...(account.email ? { detail: account.email } : {}),
          active: account.active,
        })
      }
      return rows
    }
    if (kind === "cyberneurova-account") {
      if (!cyberNeurovaAccountReady()) return []
      const status = cyberNeurovaAccount()
      if (!status?.connected) {
        return [{ id: "__login", kind: "add", label: "＋ Se connecter avec CyberNeurova" }]
      }
      const rows: ConnectRow[] = [{ id: "__login", kind: "reauth", label: "↻ Se reconnecter avec CyberNeurova" }]
      if (status.canRefresh) {
        rows.push({
          id: "__refresh",
          kind: "refresh",
          label: `⟳ Rafraîchir le jeton${status.expired ? " (expiré)" : ""}`,
        })
      }
      rows.push({ id: "__logout", kind: "logout", label: "Se déconnecter de ce compte" })
      return rows
    }
    if (kind === "key") {
      const rows: ConnectRow[] = [{ id: "__add", kind: "add", label: "＋ Ajouter une clé" }]
      for (const entry of connectCredentials()) {
        rows.push({
          id: entry.id,
          kind: "credential",
          label: `${entry.label}${entry.active ? " (active)" : ""}`,
          active: entry.active,
        })
      }
      return rows
    }
    return []
  }

  const visibleConnectRows = () => {
    const rows = connectRows()
    const selection = connectSelection()
    const maxRows = 8
    if (rows.length <= maxRows) return rows.map((row, index) => ({ row, index }))
    const start = Math.max(0, Math.min(selection - Math.floor(maxRows / 2), rows.length - maxRows))
    return rows.slice(start, start + maxRows).map((row, offset) => ({ row, index: start + offset }))
  }

  const selectedConnectRow = () => connectRows()[connectSelection()]

  const moveConnectSelection = (delta: number) => {
    const rows = connectRows()
    if (!rows.length) return
    setConnectDeleteArmed(false)
    setConnectSelection((current) => (current + delta + rows.length) % rows.length)
  }

  const loadConnectEntries = async (provider: TuiProvider) => {
    const kind = providerAuthKind(provider)
    setConnectDeleteArmed(false)
    setConnectOAuthUrl("")
    if (kind === "cyberneurova-account") {
      if (props.getCyberNeurovaAccountStatus) {
        try {
          setCyberNeurovaAccount(await props.getCyberNeurovaAccountStatus())
        } catch (error) {
          setConnectNotice(errorText(error))
        }
      }
      setConnectSelection(0)
      return
    }
    if (kind === "chatgpt") {
      if (!props.client.getChatGPTAccounts) {
        setConnectAccounts([])
        setConnectSelection(0)
        return
      }
      try {
        const data = await props.client.getChatGPTAccounts()
        setConnectAccounts(data.accounts ?? [])
      } catch (error) {
        setConnectAccounts([])
        setConnectNotice(errorText(error))
      }
      setConnectSelection(0)
      return
    }
    if (kind === "key") {
      if (!props.client.getProviderCredentials) {
        setConnectCredentials([])
        setConnectSelection(0)
        return
      }
      try {
        const data = await props.client.getProviderCredentials(provider.id)
        setConnectCredentials(data.credentials ?? [])
      } catch (error) {
        setConnectCredentials([])
        setConnectNotice(errorText(error))
      }
      setConnectSelection(0)
    }
  }

  const loginCyberNeurovaAccountFromTui = async () => {
    if (connectOAuthRunning()) return
    if (!props.cyberNeurovaOAuthConfigured) {
      setStatus("CYBERNEUROVA_CLIENT_ID requis pour la connexion compte CyberNeurova")
      return
    }
    if (!props.loginCyberNeurovaAccount) {
      reportError(new Error("La connexion compte CyberNeurova n’est pas disponible dans ce client. Utilisez `2code auth login cyberneurova-account`."))
      return
    }
    setConnectOAuthRunning(true)
    setConnectOAuthUrl("")
    setConnectDeleteArmed(false)
    setConnectNotice("")
    setStatus("En attente de l’autorisation CyberNeurova dans le navigateur…")
    try {
      const result = await props.loginCyberNeurovaAccount({
        onOAuthLink: (url) => setConnectOAuthUrl(url),
        onBrowserError: (error) => setConnectNotice(`Ouverture automatique impossible : ${errorText(error)}. Copiez le lien de secours ci-dessous avec Y.`),
      })
      let next = result
      if (!next && props.getCyberNeurovaAccountStatus) {
        next = await props.getCyberNeurovaAccountStatus()
      }
      if (next) setCyberNeurovaAccount(next)
      setConnectOpen(false)
      setConnectTarget(null)
      setConnectOAuthUrl("")
      await refreshConnectionState()
      announce("Compte CyberNeurova connecté (identité uniquement, jetons non affichés). Ce compte ne donne pas accès aux modèles : ajoutez une clé OpenRoute ou harness via /connect.")
    } catch (error) {
      const message = errorText(error)
      setConnectNotice(message)
      reportError(new Error(message))
      setStatus("Connexion CyberNeurova échouée")
    } finally {
      setConnectOAuthRunning(false)
      focusComposer()
    }
  }

  const copyCyberNeurovaOAuthLink = async () => {
    const url = connectOAuthUrl()
    if (!url) {
      setConnectNotice("Aucun lien de secours disponible pour le moment.")
      return
    }
    try {
      await (props.copyText ?? copyTextToClipboard)(url)
      setConnectNotice("Lien de secours CyberNeurova copié dans le presse-papiers.")
    } catch (error) {
      setConnectNotice(`Copie impossible : ${errorText(error)}`)
    }
  }

  const refreshCyberNeurovaAccountFromTui = async () => {
    if (connectOAuthRunning()) return
    if (!props.refreshCyberNeurovaAccount) {
      setConnectNotice("Le renouvellement CyberNeurova n’est pas disponible dans ce client. Utilisez `2code auth refresh cyberneurova-account`.")
      return
    }
    setConnectOAuthRunning(true)
    setConnectDeleteArmed(false)
    setStatus("Renouvellement du jeton CyberNeurova…")
    try {
      const status = await props.refreshCyberNeurovaAccount()
      setCyberNeurovaAccount(status)
      const message = "Jeton CyberNeurova renouvelé (jeton non affiché)."
      setConnectNotice(message)
      await refreshConnectionState()
      announce(`${message} Identité : ${cyberNeurovaIdentityLabel(status)}.`)
    } catch (error) {
      const message = errorText(error)
      setConnectNotice(message)
      reportError(new Error(message))
    } finally {
      setConnectOAuthRunning(false)
      setStatus("Prêt")
      focusComposer()
    }
  }

  const logoutCyberNeurovaAccountFromTui = async () => {
    if (connectOAuthRunning()) return
    if (!props.logoutCyberNeurovaAccount) {
      setConnectNotice("La déconnexion CyberNeurova n’est pas disponible dans ce client. Utilisez `2code auth logout cyberneurova-account`.")
      return
    }
    setConnectOAuthRunning(true)
    setConnectDeleteArmed(false)
    setStatus("Déconnexion du compte CyberNeurova…")
    try {
      const result = await props.logoutCyberNeurovaAccount()
      let next = result.account
      if (!next && props.getCyberNeurovaAccountStatus) next = await props.getCyberNeurovaAccountStatus()
      if (next) {
        setCyberNeurovaAccount(next)
      } else if (result.success) {
        setCyberNeurovaAccount({
          connected: false,
          expired: false,
          canRefresh: false,
          clientIdConfigured: Boolean(props.cyberNeurovaOAuthConfigured),
          modelsAccess: false,
          note: "",
        })
      }
      setConnectSelection(0)
      setConnectOAuthUrl("")
      const message = !result.success
        ? "Aucun compte CyberNeurova connecté."
        : result.remoteRevoked
          ? "Compte CyberNeurova déconnecté : jeton révoqué et session locale supprimée."
          : "Compte CyberNeurova supprimé localement ; révocation distante non confirmée (jeton peut-être encore actif côté CyberNeurova)."
      setConnectNotice(message)
      await refreshConnectionState()
      announce(message)
    } catch (error) {
      const message = errorText(error)
      setConnectNotice(message)
      reportError(new Error(message))
    } finally {
      setConnectOAuthRunning(false)
      setStatus("Prêt")
      focusComposer()
    }
  }

  const loginChatGPTFromTui = async (options?: { addAccount?: boolean; label?: string }) => {
    if (connectOAuthRunning()) return
    if (!props.loginChatGPT) {
      reportError(new Error("Le login OAuth n’est pas disponible dans ce client."))
      return
    }
    setConnectOAuthRunning(true)
    setStatus("En attente de l’autorisation ChatGPT dans le navigateur…")
    try {
      await props.loginChatGPT(options)
      setConnectOpen(false)
      setConnectTarget(null)
      await refreshConnectionState()
      announce("Connexion ChatGPT autorisée. Choisissez ChatGPT et son modèle dans le menu « Changer de modèle ».")
    } catch (error) {
      reportError(new Error(errorText(error)))
      setStatus("Connexion ChatGPT échouée")
    } finally {
      setConnectOAuthRunning(false)
      focusComposer()
    }
  }

  const activateChatGPTAccount = async (accountId: string, label: string) => {
    if (!props.client.setActiveChatGPTAccount) {
      reportError(new Error("La sélection de compte ChatGPT n’est pas disponible dans ce client."))
      return
    }
    try {
      const data = await props.client.setActiveChatGPTAccount(accountId)
      setConnectAccounts(data.accounts ?? [])
      setConnectNotice(`Compte actif : ${label}.`)
      await refreshConnectionState()
      announce(`Compte ChatGPT actif : ${label}.`)
    } catch (error) {
      setConnectNotice(errorText(error))
      reportError(new Error(errorText(error)))
    }
  }

  const activateProviderCredential = async (provider: TuiProvider, credentialId: string, label: string) => {
    if (!props.client.setActiveProviderCredential) {
      reportError(new Error("La sélection de clé API n’est pas disponible dans ce client."))
      return
    }
    try {
      const data = await props.client.setActiveProviderCredential(provider.id, credentialId)
      setConnectCredentials(data.credentials ?? [])
      setConnectNotice(`Clé active : ${label}.`)
      await refreshConnectionState()
      announce(`Clé active pour ${provider.name} : ${label}.`)
    } catch (error) {
      setConnectNotice(errorText(error))
      reportError(new Error(errorText(error)))
    }
  }

  const deleteSelectedConnectEntry = async () => {
    const provider = connectTarget()
    const row = selectedConnectRow()
    if (!provider || !row) return
    const kind = providerAuthKind(provider)
    if (row.kind !== "credential" && row.kind !== "account") {
      setConnectNotice("Sélectionnez un compte ou une clé enregistrée à supprimer.")
      return
    }
    if (!connectDeleteArmed()) {
      setConnectDeleteArmed(true)
      setConnectNotice(`Appuyez à nouveau sur Ctrl+D pour supprimer « ${row.label} »${kind === "chatgpt" ? " (révocation distante tentée)" : ""}.`)
      return
    }
    setConnectDeleteArmed(false)
    try {
      if (kind === "chatgpt") {
        if (!props.client.disconnectChatGPTAccount) {
          reportError(new Error("La suppression de compte ChatGPT n’est pas disponible dans ce client."))
          return
        }
        const data = await props.client.disconnectChatGPTAccount(row.id)
        setConnectAccounts(data.accounts ?? [])
        setConnectSelection(0)
        setConnectNotice(`Compte ChatGPT supprimé : ${row.label}.`)
        await refreshConnectionState()
        announce(`Compte ChatGPT supprimé : ${row.label}.`)
      } else {
        if (!props.client.disconnectProvider) {
          reportError(new Error("La suppression de clé API n’est pas disponible dans ce client."))
          return
        }
        const data = await props.client.disconnectProvider(provider.id, row.id)
        setConnectCredentials(data.credentials ?? [])
        setConnectSelection(0)
        setConnectNotice(`Clé supprimée : ${row.label}.`)
        await refreshConnectionState()
        announce(`Clé supprimée pour ${provider.name} : ${row.label}.`)
      }
    } catch (error) {
      setConnectNotice(errorText(error))
      reportError(new Error(errorText(error)))
    }
  }

  let clipboardReadPending = false

  const pasteSecretIntoConnect = (raw: string): boolean => {
    const cleaned = sanitizePastedSecret(raw)
    if (!cleaned) {
      setConnectNotice("Rien à coller : presse-papiers vide.")
      return false
    }
    const result = appendPastedSecret(connectSecret(), cleaned)
    if (result.accepted === 0) {
      setConnectNotice(`Limite de ${MAX_CONNECT_SECRET_LENGTH} caractères atteinte.`)
      return false
    }
    setConnectSecret(result.value)
    setConnectDeleteArmed(false)
    setConnectNotice(
      result.truncated
        ? `Clé collée (limite de ${MAX_CONNECT_SECRET_LENGTH} caractères atteinte).`
        : "Clé collée dans le champ masqué.",
    )
    return true
  }

  const pasteConnectSecretFromClipboard = async () => {
    if (clipboardReadPending) return
    const target = connectTarget()
    if (!connectOpen() || !target || providerAuthKind(target) !== "key" || connectStage() !== "input") return
    clipboardReadPending = true
    try {
      const text = await (props.readText ?? readTextFromClipboard)()
      if (!connectOpen() || connectTarget()?.id !== target.id) return
      if (providerAuthKind(connectTarget()) !== "key" || connectStage() !== "input") return
      pasteSecretIntoConnect(text)
    } catch (error) {
      if (connectOpen() && connectTarget()?.id === target.id) {
        setConnectNotice(`Collage impossible : ${errorText(error)}`)
      }
    } finally {
      clipboardReadPending = false
    }
  }

  const cancelProviderConnection = () => {
    connectRequestId += 1
    setConnectSaving(false)
    resetConnectModelState()
    setConnectSecret("")
    setConnectCredentials([])
    setConnectAccounts([])
    setConnectOAuthUrl("")
    setConnectSelection(0)
    setConnectDeleteArmed(false)
    setConnectNotice("")
    setConnectTarget(null)
    setConnectOpen(false)
    focusComposer()
  }

  const loadConnectModels = async (provider: TuiProvider, requestId: number) => {
    setConnectModelsLoading(true)
    try {
      if (!props.client.getProviderModels) {
        const fallback = providers().find((entry) => entry.id === provider.id)?.models ?? []
        if (requestId !== connectRequestId) return
        setConnectModels(fallback)
        setConnectModelsSource("fallback")
        setConnectModelsMessage(
          fallback.length
            ? "Liste présélectionnée du fournisseur : la découverte dynamique n’est pas disponible dans ce client."
            : "Découverte dynamique indisponible dans ce client.",
        )
        return
      }
      const result = await props.client.getProviderModels(provider.id, true)
      if (requestId !== connectRequestId) return
      const dynamic = result.source === "dynamic" && result.models.length > 0
      setConnectModels(result.models)
      setConnectModelsSource(dynamic ? "dynamic" : "fallback")
      setConnectModelsMessage(result.message ?? result.error ?? "")
      if (dynamic) {
        setProviders((previous) =>
          previous.map((entry) =>
            entry.id === provider.id
              ? {
                  ...entry,
                  configured: true,
                  models: result.models,
                  discovery: {
                    source: "dynamic",
                    fetchedAt: result.fetchedAt,
                    ...(result.message ? { message: result.message } : {}),
                  },
                }
              : entry,
          ),
        )
      }
      setConnectModelFilter("")
      setConnectModelSelection(0)
    } catch (error) {
      if (requestId !== connectRequestId) return
      const fallback = providers().find((entry) => entry.id === provider.id)?.models ?? []
      setConnectModels(fallback)
      setConnectModelsSource("fallback")
      setConnectModelsMessage(
        `Découverte des modèles impossible : ${errorText(error)}${fallback.length ? " Liste présélectionnée affichée." : ""}`,
      )
      setConnectModelFilter("")
      setConnectModelSelection(0)
    } finally {
      if (requestId === connectRequestId) setConnectModelsLoading(false)
    }
  }

  const saveProviderConnection = async () => {
    const target = connectTarget()
    const secret = connectSecret()
    if (!target || !secret || connectSaving() || connectModelsLoading()) return
    const formatHint = credentialFormatHint(target.id, secret.trim())
    if (formatHint) setConnectNotice(formatHint)
    if (!props.client.connectProvider) {
      setConnectSecret("")
      setConnectOpen(false)
      reportError(new Error("Le client connecté ne permet pas de gérer les clés. Lancez `2code auth login`."))
      return
    }
    const requestId = connectRequestId + 1
    connectRequestId = requestId
    setConnectSaving(true)
    try {
      const result = await props.client.connectProvider(target.id, secret)
      if (requestId !== connectRequestId) return
      setConnectSecret("")
      setConnectDeleteArmed(false)
      setConnectNotice(formatHint ?? "")
      setConnectModels([])
      setConnectModelsSource(null)
      setConnectModelsMessage("")
      setConnectModelFilter("")
      setConnectModelSelection(0)
      setConnectStage("models")
      const label = result.credential?.label
      announce(`${target.name} connecté${label ? ` — clé « ${label} » active` : ""}.`)
      setConnectSaving(false)
      await loadConnectModels(target, requestId)
      if (requestId === connectRequestId) await refreshConnectionState().catch(() => undefined)
    } catch (error) {
      if (requestId !== connectRequestId) return
      const message = errorText(error).split(secret).join("[clé masquée]")
      connectRequestId += 1
      setConnectSecret("")
      resetConnectModelState()
      setConnectTarget(null)
      setConnectOpen(false)
      reportError(new Error(message))
      focusComposer()
    } finally {
      if (requestId === connectRequestId) {
        setConnectSaving(false)
        setConnectModelsLoading(false)
      }
    }
  }

  const ensureSessions = async (force = false) => {
    if (sessionsLoading()) return
    if (sessionsLoaded() && !force) return
    setSessionsLoading(true)
    try {
      const list = await props.client.listSessions()
      setSessions(list)
      setSessionsLoaded(true)
    } catch (error) {
      if (paletteMode() === "sessions") setPaletteError(errorText(error))
    } finally {
      setSessionsLoading(false)
    }
  }

  const switchModel = async (provider?: string, model?: string) => {
    const current = requireCurrent()
    if (busy()) {
      notifyBusy()
      return current
    }
    const updated = await props.client.updateSession(current.id, { provider, model })
    setSession(updated)
    announce(`Modèle : ${updated.provider}/${updated.model}`)
    return updated
  }

  const selectConnectModel = async (model: TuiProviderModel) => {
    const target = connectTarget()
    if (!target) return
    if (busy()) {
      notifyBusy()
      return
    }
    try {
      await switchModel(target.id, model.id)
      connectRequestId += 1
      setConnectTarget(null)
      setConnectOpen(false)
      resetConnectModelState()
      setConnectSecret("")
      setConnectDeleteArmed(false)
      setConnectNotice("")
      await refreshConnectionState().catch(() => undefined)
      focusComposer()
    } catch (error) {
      const message = errorText(error)
      setConnectNotice(message)
      reportError(new Error(message))
    }
  }

  const switchPermission = async (mode: "ask" | "auto" | "readonly") => {
    const current = requireCurrent()
    if (busy()) {
      notifyBusy()
      return current
    }
    const updated = await props.client.updateSession(current.id, { permissionMode: mode })
    setSession(updated)
    announce(`Mode permissions : ${permissionLabel(updated.permissionMode)} (${updated.permissionMode})`)
    return updated
  }

  const performUndo = async () => {
    const current = requireCurrent()
    if (busy()) {
      notifyBusy()
      return
    }
    setBusy(true)
    setStatus("Annulation de la dernière modification…")
    try {
      const result = await props.client.undo(current.id)
      if (result.action === "none") announce("Rien à annuler.")
      else if (result.action === "restored") announce(`Fichier restauré : ${result.path}`)
      else announce(`Fichier supprimé (créé par l'agent) : ${result.path}`)
    } finally {
      setBusy(false)
      setStatus("Prêt")
    }
  }

  const performCompact = async () => {
    const current = requireCurrent()
    if (busy()) {
      notifyBusy()
      return
    }
    setBusy(true)
    setStatus("Compactage de la conversation…")
    try {
      const result = await props.client.compact(current.id)
      setLandingNotice("")
      setItems([
        {
          id: localID("system"),
          kind: "system",
          text: `Conversation compactée.\n${clip(result.summary, 4000)}`,
        },
      ])
      await refreshSession()
      setStatus("Prêt")
    } finally {
      setBusy(false)
    }
  }

  const quickNewSession = async () => {
    if (busy()) {
      notifyBusy()
      return
    }
    try {
      await createFreshSession(session())
    } catch (error) {
      reportError(error)
    }
  }

  const openSession = async (sessionID: string) => {
    if (busy()) {
      notifyBusy()
      return
    }
    await loadSession(sessionID)
  }

  // -------------------------------------------------------------------------
  // Menu des commandes (Ctrl+P) et palette
  // -------------------------------------------------------------------------
  const commandItems = (): PaletteItem[] => {
    const current = session()
    const builtins: PaletteItem[] = [
      {
        id: "settings",
        label: "Settings",
        description: language() === "fr" ? "Langue et préférences de l’interface." : "Language and interface preferences.",
        badge: "⚙",
        keywords: "settings paramètres langue language preferences",
        submenu: "settings",
        action: () => undefined,
      },
      {
        id: "new",
        label: "Nouvelle session",
        description: "Ouvrir une conversation vierge dans ce dossier.",
        badge: "Ctrl+N",
        keywords: "new reset vierge recommencer",
        action: () => quickNewSession(),
      },
      {
        id: "sessions",
        label: "Reprendre une session",
        description: "Rechercher dans les conversations enregistrées et en ouvrir une.",
        badge: "Ctrl+O",
        keywords: "search rechercher sessions historique reprendre charger",
        submenu: "sessions",
        action: () => undefined,
      },
      {
        id: "model",
        label: "Changer de modèle",
        description: current
          ? `Modèle actuel : ${current.provider}/${current.model}.`
          : "Choisir un fournisseur et un modèle.",
        badge: current ? `${current.provider}/${current.model}` : "Modèle",
        keywords: "model modele provider fournisseur",
        submenu: "models",
        action: () => undefined,
      },
      {
        id: "connect",
        label: "Connecter un fournisseur",
        description: "Enregistrer une clé API sans l'afficher ni la placer dans l'historique shell.",
        badge: "/connect",
        keywords: "connect login auth api key fournisseur connexion",
        submenu: "connect",
        action: () => undefined,
      },
      {
        id: "permissions",
        label: "Permissions",
        description: "Demander, automatique ou lecture seule.",
        badge: current ? permissionLabel(current.permissionMode) : "Accès",
        keywords: "permissions acces mode auto readonly ask",
        submenu: "permissions",
        action: () => undefined,
      },
      {
        id: "compact",
        label: "Compacter la conversation",
        description: "Résumer l'historique pour libérer du contexte.",
        badge: "/compact",
        keywords: "compact resume resume contexte",
        action: () => performCompact(),
      },
      {
        id: "undo",
        label: "Annuler la dernière modification",
        description: "Restaurer un fichier modifié par l'agent.",
        badge: "/undo",
        keywords: "undo annuler restaurer fichier",
        action: () => performUndo(),
      },
      {
        id: "help",
        label: "Aide et raccourcis",
        description: "Afficher les commandes, raccourcis clavier et outils.",
        badge: "?",
        keywords: "help aide raccourcis commandes",
        action: () => setHelpOpen(true),
      },
      {
        id: "docs",
        label: "Documentation officielle",
        description: "Afficher l’adresse de la documentation officielle.",
        badge: "Docs",
        keywords: "open docs documentation guide",
        action: () => system("Documentation officielle : https://visionxofficiel.github.io/2.0-CODE/docs.html"),
      },
      {
        id: "prompt",
        label: "Aller au prompt",
        description: "Fermer le menu et placer le curseur dans le champ de prompt.",
        badge: "Prompt",
        keywords: "prompt input composer focus",
        action: () => focusComposer(),
      },
      {
        id: "usage",
        label: "Statistiques d’utilisation",
        description: "Afficher les tokens cumulés de la session (pas le quota du fournisseur).",
        badge: "/tokens",
        keywords: "usage statistics tokens consommation statistiques",
        action: async () => {
          await refreshSession()
          const latest = session()
          if (!latest) {
            announce("Aucune session active à mesurer.")
            return
          }
          announce(`Tokens cumulés — entrée : ${latest.inputTokens} · sortie : ${latest.outputTokens} · total : ${latest.inputTokens + latest.outputTokens}. Ce n’est pas le quota fournisseur.`)
        },
      },
      {
        id: "skills",
        label: "Skills / compétences",
        description: "Lister les skills locales disponibles pour l’agent.",
        badge: "Skills",
        keywords: "skills skill competences capabilities",
        action: () => {
          const globalDirectory = process.env.TWOCODE_HOME
            ? path.resolve(process.env.TWOCODE_HOME)
            : path.join(os.homedir(), ".2code")
          const available = loadSkills(props.workspace, globalDirectory)
          announce(available.length
            ? `Skills disponibles : ${available.map((skill) => `${skill.name} (${skill.source})`).join(", ")}`
            : "Aucun skill local trouvé. Ajoutez-les dans .2code/skills/<nom>/SKILL.md ou ~/.2code/skills/<nom>/SKILL.md.")
        },
      },
      {
        id: "quit",
        label: "Quitter 2.0 CODE",
        description: "Fermer l'application.",
        badge: "Ctrl+Q",
        keywords: "quit exit fermer",
        action: () => renderer.destroy(),
      },
    ]
    const globalDirectory = process.env.TWOCODE_HOME
      ? path.resolve(process.env.TWOCODE_HOME)
      : path.join(os.homedir(), ".2code")
    const custom = loadCustomCommands(props.workspace, globalDirectory).map((command): PaletteItem => ({
      id: `custom:${command.name}`,
      label: `/${command.name}`,
      description: command.description || `Commande personnalisée (${command.source === "workspace" ? "workspace" : "globale"})`,
      badge: command.source === "workspace" ? "projet" : "globale",
      keywords: `${command.name} ${command.description} custom commande personnalisée`,
      action: async () => {
        if (busy()) {
          notifyBusy()
          return
        }
        if (command.template.includes("$ARGUMENTS") || /\$[1-9]\b/.test(command.template)) {
          setInput(`/${command.name} `)
          focusComposer()
          return
        }
        await sendPrompt(expandCustomCommand(command, ""))
      },
    }))
    return [...builtins, ...custom]
  }

  const settingsItems = (): PaletteItem[] => ([
    {
      id: "language",
      label: language() === "fr" ? "Langue / Language" : "Language / Langue",
      description: language() === "fr" ? "Choisir la langue de l’interface TUI." : "Choose the TUI interface language.",
      badge: language() === "fr" ? "Français" : "English",
      keywords: "language langue locale français french english anglais",
      submenu: "settings",
      action: () => undefined,
    },
    {
      id: "language:fr",
      label: "Français",
      description: language() === "fr" ? "Langue sélectionnée." : "Switch the interface language to French.",
      badge: language() === "fr" ? "✓" : "FR",
      keywords: "language langue français french",
      action: () => { void setTuiLanguage("fr") },
    },
    {
      id: "language:en",
      label: "English",
      description: language() === "en" ? "Selected language." : "Switch the interface language to English.",
      badge: language() === "en" ? "✓" : "EN",
      keywords: "language langue english anglais",
      action: () => { void setTuiLanguage("en") },
    },
  ])

  const modelItems = (): PaletteItem[] => {
    const current = session()
    const out: PaletteItem[] = []
    for (const provider of providers()) {
      if (provider.support === "catalog-only") continue
      const discoveryNote = provider.discovery
        ? provider.discovery.source === "dynamic"
          ? " · modèles dynamiques"
          : provider.discovery.cached ? " · modèles de secours (cache)" : " · modèles de secours"
        : ""
      for (const model of provider.models) {
        const isCurrent = current?.provider === provider.id && current?.model === model.id
        out.push({
          id: `model:${provider.id}/${model.id}`,
          label: model.name,
          badge: `${provider.id}/${model.id}`,
          description: `${provider.name}${provider.configured ? " · prêt" : " · clé API absente"}${discoveryNote}${isCurrent ? " · modèle actuel" : ""}`,
          keywords: `${provider.id} ${provider.name} ${model.id} ${model.name}`,
          action: async () => {
            if (isCurrent) return
            await switchModel(provider.id, model.id)
          },
        })
      }
    }
    return out
  }

  const permissionItems = (): PaletteItem[] => {
    const current = session()?.permissionMode
    const options: Array<{ mode: "ask" | "auto" | "readonly"; label: string; description: string }> = [
      {
        mode: "ask",
        label: "Demander",
        description: "Confirmer avant chaque action mutative : écriture, édition, bash.",
      },
      {
        mode: "auto",
        label: "Automatique",
        description: "Autoriser directement tous les outils dans ce workspace.",
      },
      {
        mode: "readonly",
        label: "Lecture seule",
        description: "Refuser les outils mutatifs et désactiver /undo.",
      },
    ]
    return options.map((option) => ({
      id: `permission:${option.mode}`,
      label: option.label,
      badge: option.mode === current ? "actuel" : option.mode,
      description: option.description,
      keywords: `permissions ${option.mode} ${option.label}`,
      action: async () => {
        if (current === option.mode) return
        await switchPermission(option.mode)
      },
    }))
  }

  const sessionItems = (): PaletteItem[] => {
    const currentID = session()?.id
    return sessions().map((entry) => ({
      id: `session:${entry.id}`,
      label: entry.title || "Sans titre",
      badge: entry.id === currentID ? "actuelle" : new Date(entry.updatedAt).toLocaleDateString(),
      description: `${entry.provider}/${entry.model} · ${permissionLabel(entry.permissionMode)} · ${entry.workspace}`,
      keywords: `${entry.id} ${entry.title} ${entry.workspace} ${entry.provider} ${entry.model}`,
      action: async () => {
        if (entry.id === currentID) return
        await openSession(entry.id)
      },
    }))
  }

  const connectItems = (): PaletteItem[] => {
    const items: PaletteItem[] = providers().map((provider) => {
      const id = provider.id.toLowerCase()
      const chatGPT = id === "chatgpt"
      const openAI = id === "openai"
      const cyberApi = id === "cyberneurova"
      const cyberPlan = id === "cyberneurova-plan"
      const discovery = provider.discovery
      const discoveryNote = discovery
        ? discovery.source === "dynamic"
          ? " · modèles dynamiques /models"
          : ` · modèles de secours${discovery.cached ? " (cache)" : ""}`
        : ""
      return {
        id: `connect:${provider.id}`,
        label: chatGPT ? "Compte ChatGPT (OAuth SIWC)" : openAI ? "OpenAI (clé API)" : provider.name,
        badge: provider.support === "catalog-only" ? "catalogue" : provider.configured ? "connecté" : chatGPT ? "compte requis" : "clé absente",
        description: chatGPT
          ? "Connexion avec un compte ChatGPT dans le navigateur · expérimental"
          : cyberApi
            ? `Clé API OpenRoute pay-as-you-go (sk-cnor-…) · https://openroute.cyberneurova.com/v1${discoveryNote}${discovery?.source === "fallback" && discovery.message ? ` · ${discovery.message}` : ""}`
            : cyberPlan
              ? `Clé harness du plan Pro/Pro Max (consommation 1,5×) · https://chat.cyberneurova.ai/api/oauth/v1${discoveryNote}${discovery?.source === "fallback" && discovery.message ? ` · ${discovery.message}` : ""}`
              : provider.support === "catalog-only"
                ? `Répertorié · authentification non intégrée${provider.docs ? ` · ${provider.docs}` : ""}`
                : openAI
                  ? "API OpenAI · nécessite une clé API, pas un login ChatGPT"
                  : provider.models.length
                    ? `${provider.id} · ${provider.models.length} modèle(s) connu(s)`
                    : `${provider.id} · compatible OpenAI à configurer dans .2code.json`,
        keywords: `connect login account compte oauth siwc ${provider.id} ${provider.name} ${provider.models.slice(0, 40).map((model) => model.id).join(" ")}`,
        action: () => beginProviderConnection(provider),
      }
    })
    const account = cyberNeurovaAccount()
    const accountReady = cyberNeurovaAccountReady()
    items.push({
      id: `connect:${cyberNeurovaAccountId}`,
      label: account?.connected
        ? `Compte CyberNeurova (OAuth) — ${cyberNeurovaIdentityLabel(account)}`
        : "Se connecter avec CyberNeurova (compte OAuth)",
      badge: !accountReady ? "client_id requis" : account?.connected ? "connecté" : "compte OAuth",
      description: !accountReady
        ? "CYBERNEUROVA_CLIENT_ID manquant · Settings → Developer → New App, redirect http://127.0.0.1/callback · identité seule"
        : account?.connected
          ? `${cyberNeurovaAccountDetail(account)} · identité uniquement, aucun accès aux modèles (clé OpenRoute ou harness requise)`
          : "OAuth 2.0 + PKCE dans le navigateur · identité uniquement, aucun accès aux modèles (clé requise)",
      keywords: "connect login account compte oauth cyberneurova identite identité se connecter sign in refresh logout déconnexion",
      action: () => beginProviderConnection(cyberNeurovaAccountProvider()),
    })
    return items
  }

  const rawPaletteItems = createMemo<PaletteItem[]>(() => {
    switch (paletteMode()) {
      case "commands":
        return commandItems()
      case "settings":
        return settingsItems()
      case "models":
        return modelItems()
      case "permissions":
        return permissionItems()
      case "sessions":
        return sessionItems()
      case "connect":
        return connectItems()
    }
  })

  const filteredPaletteItems = createMemo(() => {
    const query = paletteQuery()
    return rawPaletteItems().filter((item) => paletteMatches(item, query))
  })

  const paletteSelection = () => {
    const length = filteredPaletteItems().length
    if (length === 0) return 0
    return Math.max(0, Math.min(paletteIndex(), length - 1))
  }

  const selectedItem = () => filteredPaletteItems()[paletteSelection()]

  const paletteRows = createMemo(() => {
    const list = filteredPaletteItems()
    const max = paletteMaxRows()
    const selection = paletteSelection()
    const start = Math.max(0, Math.min(selection - Math.floor(max / 2), list.length - max))
    return list.slice(start, start + max).map((item, offset) => ({ item, index: start + offset }))
  })

  const paletteLoading = () =>
    ((paletteMode() === "models" || paletteMode() === "connect") && providersLoading()) ||
    (paletteMode() === "sessions" && sessionsLoading())

  const paletteFooterHint = () =>
    language() === "en"
      ? `↑↓ navigate · Enter select · Esc ${paletteMode() === "commands" ? "close" : "back"}`
      : `↑↓ naviguer · Entrée choisir · Échap ${paletteMode() === "commands" ? "fermer" : "retour"}`

  const paletteTitle = () => language() === "en"
    ? ({ commands: "Commands", settings: "Settings · Language", models: "Choose a model", permissions: "Permissions", sessions: "Open a session", connect: "Connect a provider" } as const)[paletteMode()]
    : PALETTE_TITLES[paletteMode()]

  const palettePlaceholder = () => language() === "en"
    ? ({ commands: "Search commands…", settings: "Choose a language…", models: "Filter providers and models…", permissions: "Filter access modes…", sessions: "Filter by title, model or folder…", connect: "Search providers…" } as const)[paletteMode()]
    : PALETTE_PLACEHOLDERS[paletteMode()]

  const focusComposer = () => {
    queueMicrotask(() => {
      if (paletteOpen() || helpOpen()) return
      const node = inputRef
      if (node && !node.isDestroyed) {
        try {
          node.focus?.()
        } catch {
          // Le champ a été démonté entre-temps.
        }
      }
    })
  }

  const openPalette = (mode: PaletteMode = "commands") => {
    setHelpOpen(false)
    setPaletteMode(mode)
    setPaletteQuery("")
    // Keep the previously first operational command preselected; Settings is
    // the first row and remains one ArrowUp away, without shifting old flows.
    setPaletteIndex(mode === "commands" ? 1 : 0)
    setPaletteError("")
    setPaletteOpen(true)
    if (mode === "models" || mode === "connect") void ensureProviders(true)
    if (mode === "sessions") void ensureSessions(true)
  }

  const closePalette = () => {
    setPaletteOpen(false)
    setPaletteQuery("")
    setPaletteIndex(0)
    setPaletteError("")
    focusComposer()
  }

  const setTuiLanguage = async (next: TuiLanguage) => {
    setLanguage(next)
    const file = uiPreferencesFile()
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, JSON.stringify({ language: next }, null, 2), "utf8")
    announce(next === "fr" ? "Langue de l’interface : français." : "Interface language: English.")
  }

  const showPaletteMode = (mode: PaletteMode) => {
    setPaletteMode(mode)
    setPaletteQuery("")
    setPaletteIndex(0)
    setPaletteError("")
    if (mode === "models" || mode === "connect") void ensureProviders(true)
    if (mode === "sessions") void ensureSessions(true)
  }

  const paletteBack = () => {
    if (paletteMode() !== "commands") showPaletteMode("commands")
    else closePalette()
  }

  const movePalette = (delta: number) => {
    const length = filteredPaletteItems().length
    if (length === 0) return
    setPaletteIndex((paletteSelection() + delta + length) % length)
  }

  const executePaletteItem = (item: PaletteItem | undefined) => {
    if (!item) return
    if (item.submenu) {
      showPaletteMode(item.submenu)
      return
    }
    setPaletteOpen(false)
    setPaletteQuery("")
    setPaletteIndex(0)
    setPaletteError("")
    void Promise.resolve()
      .then(() => item.action())
      .catch((error) => reportError(error))
      .finally(() => {
        if (!paletteOpen() && !helpOpen()) focusComposer()
      })
  }

  const executePaletteSelection = () => executePaletteItem(selectedItem())

  const closeHelp = () => {
    setHelpOpen(false)
    focusComposer()
  }

  // -------------------------------------------------------------------------
  // Cycle de vie et focus
  // -------------------------------------------------------------------------
  const bindInput = (node: InputRenderable) => {
    inputRef = node
    if (node) {
      queueMicrotask(() => {
        if (inputRef !== node || paletteOpen() || helpOpen() || node.isDestroyed) return
        try {
          node.focus?.()
        } catch {
          // Le champ a été démonté entre-temps.
        }
      })
    }
  }

  const bindPaletteInput = (node: InputRenderable) => {
    paletteInputRef = node
    if (node) {
      queueMicrotask(() => {
        if (paletteInputRef !== node || !paletteOpen() || node.isDestroyed) return
        try {
          node.focus?.()
        } catch {
          // Le champ a été démonté entre-temps.
        }
      })
    }
  }

  // Queue bootstrap independently of Solid's mount-effect scheduler. OpenTUI's
  // deterministic test renderer intentionally doesn't run mount effects unless
  // it is actively rendering, while terminal startup can safely begin on the
  // next microtask after the component has established its signals.
  queueMicrotask(() => {
    void (async () => {
    void ensureProviders()
    try {
      if (props.client.getRecentPrompts) {
        try {
          const recent = await props.client.getRecentPrompts(props.workspace, 100)
          promptHistory.splice(0, promptHistory.length, ...recent.prompts.slice(0, 100).reverse())
        } catch {
          // Recent prompts are an enhancement; sessions stay usable if history loading fails.
        }
      }
      if (props.initialSessionID) {
        await loadSession(props.initialSessionID)
      } else {
        const config = await props.client.getConfig().catch(() => undefined)
        try {
          await createFreshSession()
          if (config?.error) {
            setConfigWarning(`Configuration : ${config.error}`)
            setStatus("Configuration incomplète")
          } else {
            setStatus("Prêt")
          }
        } catch (error) {
          setConfigWarning(config?.error ?? errorText(error))
          setStatus("Configuration requise")
        }
      }
      focusComposer()
    } catch (error) {
      setConfigWarning(errorText(error))
      setStatus("Erreur de démarrage")
      focusComposer()
    }
    })()
  })

  onCleanup(() => {
    abortController?.abort()
  })

  const abortCurrent = () => {
    if (!abortController) return
    system("Annulation demandée…")
    abortController.abort()
    const current = session()
    if (current) void props.client.abortSession(current.id).catch(() => undefined)
  }

  const handleIdleCtrlC = async () => {
    const now = Date.now()
    const result = nextCtrlCState(ctrlCCount, lastCtrlCAt, now)
    ctrlCCount = result.count
    lastCtrlCAt = now
    if (result.action === "quit") {
      renderer.destroy()
      return
    }
    if (result.action === "copy") {
      const lastAnswer = [...items()].reverse().find((item) => item.kind === "assistant" && item.text.trim())
      if (!lastAnswer) {
        setStatus("Aucune réponse à copier · Ctrl+C 2 fois de plus rapidement pour quitter")
        return
      }
      try {
        await (props.copyText ?? copyTextToClipboard)(lastAnswer.text)
        setStatus("Réponse copiée · Ctrl+C 2 fois de plus rapidement pour quitter")
      } catch (error) {
        setStatus(`Copie impossible : ${errorText(error)} · Ctrl+C 2 fois de plus rapidement pour quitter`)
      }
      return
    }
    setStatus("Encore Ctrl+C pour quitter")
  }

  // -------------------------------------------------------------------------
  // Raccourcis clavier
  // -------------------------------------------------------------------------
  usePaste((event) => {
    if (!connectOpen()) return
    const target = connectTarget()
    if (!target || providerAuthKind(target) !== "key") return
    event.preventDefault()
    event.stopPropagation()
    if (event.metadata?.kind === "binary") {
      if (connectStage() === "input") setConnectNotice("Collage binaire ignoré : collez une clé texte.")
      return
    }
    if (connectStage() === "models") {
      if (connectModelsLoading()) return
      const text = sanitizePastedSecret(decodePasteBytes(event.bytes)).slice(0, 120)
      if (text) {
        setConnectModelFilter((value) => (value + text).slice(0, 120))
        setConnectModelSelection(0)
      }
      return
    }
    pasteSecretIntoConnect(decodePasteBytes(event.bytes))
  })

  useKeyboard((key) => {
    const ctrl = Boolean(key.ctrl || key.meta)
    const name = String(key.name ?? "").toLowerCase()
    // Some terminal/test input backends report Ctrl+P as its control byte.
    const ctrlP = (ctrl && name === "p") || key.sequence === "\u0010"
    const pasteShortcut = ((key.ctrl || key.meta || key.super) && name === "v") || key.sequence === "\u0016"

    if (connectOpen()) {
      key.preventDefault()
      if (name === "escape" || (ctrl && name === "c")) {
        cancelProviderConnection()
        return
      }
      const authKind = providerAuthKind(connectTarget())
      if (authKind === "key" && connectStage() === "models") {
        if (connectModelsLoading()) return
        if (name === "up") {
          moveConnectModelSelection(-1)
          return
        }
        if (name === "down") {
          moveConnectModelSelection(1)
          return
        }
        if (name === "return" || name === "enter") {
          const model = selectedConnectModel()
          if (model) void selectConnectModel(model)
          else if (connectModels().length === 0) cancelProviderConnection()
          return
        }
        if (name === "backspace") {
          setConnectModelFilter((value) => value.slice(0, -1))
          setConnectModelSelection(0)
          return
        }
        if (!ctrl && !key.meta && key.sequence && !/[\u0000-\u001f\u007f]/.test(key.sequence)) {
          setConnectModelFilter((value) => (value + key.sequence).slice(0, 120))
          setConnectModelSelection(0)
        }
        return
      }
      if (authKind === "key" && pasteShortcut && !key.repeated) {
        setConnectDeleteArmed(false)
        void pasteConnectSecretFromClipboard()
        return
      }
      if (authKind === "chatgpt") {
        if (name === "up") {
          moveConnectSelection(-1)
          return
        }
        if (name === "down") {
          moveConnectSelection(1)
          return
        }
        if (ctrl && name === "d") {
          void deleteSelectedConnectEntry()
          return
        }
        if ((name === "return" || name === "enter") && !connectOAuthRunning()) {
          const row = selectedConnectRow()
          if (!row || row.kind === "add") void loginChatGPTFromTui({ addAccount: true })
          else if (row.kind === "reauth") void loginChatGPTFromTui()
          else if (row.kind === "account") {
            if (row.active) setConnectNotice(`« ${row.label} » est déjà le compte actif.`)
            else void activateChatGPTAccount(row.id, row.label)
          }
        }
        return
      }
      if (authKind === "cyberneurova-account") {
        if (name === "up") {
          moveConnectSelection(-1)
          return
        }
        if (name === "down") {
          moveConnectSelection(1)
          return
        }
        if (!ctrl && !key.meta && name === "y") {
          void copyCyberNeurovaOAuthLink()
          return
        }
        if ((name === "return" || name === "enter") && !connectOAuthRunning()) {
          const row = selectedConnectRow()
          if (!row) return
          if (row.kind === "add" || row.kind === "reauth") {
            setConnectDeleteArmed(false)
            void loginCyberNeurovaAccountFromTui()
          } else if (row.kind === "refresh") {
            setConnectDeleteArmed(false)
            void refreshCyberNeurovaAccountFromTui()
          } else if (row.kind === "logout") {
            if (!connectDeleteArmed()) {
              setConnectDeleteArmed(true)
              setConnectNotice("Appuyez à nouveau sur Entrée pour déconnecter ce compte CyberNeurova.")
            } else {
              setConnectDeleteArmed(false)
              void logoutCyberNeurovaAccountFromTui()
            }
          }
        }
        return
      }
      if (name === "up") {
        moveConnectSelection(-1)
        return
      }
      if (name === "down") {
        moveConnectSelection(1)
        return
      }
      if (ctrl && name === "d") {
        void deleteSelectedConnectEntry()
        return
      }
      if (name === "return" || name === "enter") {
        if (connectSecret().trim()) {
          void saveProviderConnection()
        } else {
          const provider = connectTarget()
          const row = selectedConnectRow()
          if (provider && row?.kind === "credential") void activateProviderCredential(provider, row.id, row.label)
        }
        return
      }
      if (name === "backspace") {
        setConnectSecret((value) => value.slice(0, -1))
        setConnectDeleteArmed(false)
        return
      }
      if (!ctrl && !key.meta && key.sequence && !/[\u0000-\u001f\u007f]/.test(key.sequence)) {
        setConnectSecret((value) => (value.length + key.sequence.length <= MAX_CONNECT_SECRET_LENGTH ? value + key.sequence : value))
        setConnectDeleteArmed(false)
      }
      return
    }

    // History navigation belongs only to the focused composer, never a palette
    // or another input. Keep the live draft and caret for the return trip.
    if (!paletteOpen() && !helpOpen() && !connectOpen() && inputRef && (inputRef as any).focused) {
      if (name === "up" && promptHistory.length) {
        key.preventDefault()
        if (historyIndex === -1) {
          historyDraft = input()
          historyDraftCursor = inputRef.cursorOffset
          historyIndex = promptHistory.length
        }
        if (historyIndex > 0) historyIndex--
        setInput(promptHistory[historyIndex] ?? "")
        queueMicrotask(() => {
          if (inputRef && !inputRef.isDestroyed) inputRef.cursorOffset = input().length
        })
        return
      }
      if (name === "down" && historyIndex !== -1) {
        key.preventDefault()
        historyIndex = Math.min(promptHistory.length, historyIndex + 1)
        const value = historyIndex === promptHistory.length ? historyDraft : promptHistory[historyIndex] ?? ""
        setInput(value)
        queueMicrotask(() => {
          if (inputRef && !inputRef.isDestroyed) inputRef.cursorOffset = historyIndex === promptHistory.length ? historyDraftCursor : value.length
        })
        if (historyIndex === promptHistory.length) historyIndex = -1
        return
      }
    }

    if (paletteOpen()) {
      if (ctrlP) {
        key.preventDefault()
        closePalette()
        return
      }
      if (ctrl && name === "c") {
        key.preventDefault()
        closePalette()
        return
      }
      if (name === "escape") {
        key.preventDefault()
        paletteBack()
        return
      }
      if (name === "up") {
        key.preventDefault()
        movePalette(-1)
        return
      }
      if (name === "down") {
        key.preventDefault()
        movePalette(1)
        return
      }
      if (name === "tab") {
        key.preventDefault()
        movePalette(key.shift ? -1 : 1)
        return
      }
      return
    }

    if (helpOpen()) {
      if ((ctrl && name === "q") || name === "escape" || name === "return" || name === "enter" || (ctrl && name === "c")) {
        key.preventDefault()
        if (ctrl && name === "q") renderer.destroy()
        else closeHelp()
      }
      return
    }

    if (ctrlP) {
      key.preventDefault()
      if (permission()) {
        setStatus("Permission requise — répondez o (une fois), a (toujours) ou n (non)")
        return
      }
      openPalette("commands")
      return
    }

    if (ctrl && name === "q") {
      key.preventDefault()
      renderer.destroy()
      return
    }

    if (ctrl && name === "n") {
      key.preventDefault()
      if (permission()) {
        setStatus("Permission requise — répondez o / a / n avant de changer de session")
        return
      }
      void quickNewSession()
      return
    }

    if (ctrl && name === "o") {
      key.preventDefault()
      if (permission()) {
        setStatus("Permission requise — répondez o / a / n avant de changer de session")
        return
      }
      if (busy()) {
        notifyBusy()
        return
      }
      openPalette("sessions")
      return
    }

    if (ctrl && (name === "c" || name === "escape")) {
      if (busy()) {
        abortCurrent()
      } else if (permission()) {
        setPermission(null)
        setStatus("Prêt")
      } else if (ctrl && name === "c") {
        key.preventDefault()
        void handleIdleCtrlC()
      } else {
        renderer.destroy()
      }
      return
    }

    if (name === "escape" && busy()) {
      key.preventDefault()
      abortCurrent()
    }
  })

  // -------------------------------------------------------------------------
  // Permission et événements serveur
  // -------------------------------------------------------------------------
  const handlePermissionAnswer = async (raw: string) => {
    const request = permission()
    if (!request) return
    const answer = raw.trim().toLowerCase()
    let reply: PermissionReply | null = null
    if (["o", "oui", "y", "yes"].includes(answer)) reply = "once"
    else if (["a", "toujours", "always"].includes(answer)) reply = "always"
    else if (["n", "non", "no", ""].includes(answer)) reply = "reject"
    if (!reply) {
      setStatus("Répondez o (une fois), a (toujours) ou n (non)")
      return
    }
    setPermission(null)
    setInput("")
    setStatus(reply === "reject" ? "Permission refusée" : "Permission accordée")
    try {
      await props.client.replyPermission(request.id, reply)
      system(
        reply === "reject"
          ? "Permission refusée."
          : reply === "always"
            ? "Permission accordée pour toujours (session + outil)."
            : "Permission accordée une fois.",
      )
    } catch (error) {
      errorItem(`Réponse de permission impossible : ${errorText(error)}`)
    }
  }

  const handleEvent = (event: BusEvent) => {
    // Keep agent progress transient rather than adding it to the transcript.
    if ((event as { type: string }).type === "agent.progress") {
      const progress = event as unknown as { properties?: { message?: string } }
      setAgentProgress(progress.properties?.message?.trim() ?? "")
      return
    }
    switch (event.type) {
      case "message.started": {
        setStatus("Réflexion…")
        break
      }
      case "reasoning.delta": {
        // Private model reasoning is intentionally not added to the transcript.
        break
      }
      case "message.delta": {
        const id = event.properties.messageID
        const existing = items().find((item) => item.id === id)
        if (existing) {
          patchById(id, (item) => ({ ...item, text: item.text + event.properties.delta, streaming: true }))
        } else {
          pushItem({ id, kind: "assistant", text: event.properties.delta, streaming: true })
        }
        setStatus("Réponse…")
        break
      }
      case "message.completed": {
        const message = event.properties.message
        const existing = items().find((item) => item.id === message.id)
        if (existing) {
          patchById(message.id, (item) => ({ ...item, text: message.content, streaming: false }))
        } else if (message.content.trim()) {
          pushItem({ id: message.id, kind: "assistant", text: message.content })
        } else if (message.toolCalls && message.toolCalls.length > 0) {
          // Les cartes d'outils montrent déjà ce qui s'est passé ; pas de bulle vide.
        }
        break
      }
      case "tool.started": {
        const id = `tool:${event.properties.toolCallID}`
        const preview = toolPreview(event.properties.tool, event.properties.input)
        const existing = items().find((item) => item.id === id)
        if (existing) {
          updateItem(id, { title: event.properties.tool, text: clip(preview, 220), pending: true })
        } else {
          pushItem({ id, kind: "tool", title: event.properties.tool, text: clip(preview, 220), pending: true })
        }
        setStatus(`Outil : ${event.properties.tool}`)
        break
      }
      case "tool.completed": {
        const id = `tool:${event.properties.toolCallID}`
        const title = event.properties.title
          ? `${event.properties.tool} · ${event.properties.title}`
          : event.properties.tool
        const text = clip(event.properties.output.trim(), 8000)
        const existing = items().find((item) => item.id === id)
        if (existing) {
          updateItem(id, { title, text, pending: false, isError: event.properties.isError })
        } else {
          pushItem({
            id,
            kind: "tool",
            title,
            text,
            pending: false,
            isError: event.properties.isError,
          })
        }
        setStatus("Réflexion…")
        break
      }
      case "permission.asked": {
        if (paletteOpen()) setPaletteOpen(false)
        if (helpOpen()) setHelpOpen(false)
        setPermission(event.properties.request)
        setStatus("Permission requise — répondez o / a / n")
        focusComposer()
        break
      }
      case "permission.replied": {
        const request = permission()
        if (request && request.id === event.properties.permissionID) {
          setPermission(null)
        }
        break
      }
      case "todo.updated": {
        setTodos(event.properties.todos)
        break
      }
      case "agent.status": {
        const agent = `Agent ${event.properties.role} · ${event.properties.provider}/${event.properties.model}`
        if (event.properties.status === "active") {
          setActiveAgent(agent)
        } else {
          setActiveAgent("")
          setAgentProgress("")
        }
        break
      }
      case "agent.review": {
        if (event.properties.outcome === "approved") {
          system(`Contrôle qualité approuvé · ${event.properties.provider}/${event.properties.model}`)
        } else if (event.properties.outcome === "revised") {
          system(`Contrôle qualité : correction appliquée (${event.properties.issueCount} point(s)).`)
        } else {
          system(event.properties.message ?? "Contrôle qualité indisponible ; réponse laissée non vérifiée.")
        }
        break
      }
      case "session.updated": {
        const current = session()
        if (current && current.id === event.properties.session.id) {
          setSession(event.properties.session)
        }
        break
      }
      case "session.error": {
        errorItem(event.properties.error)
        setStatus("Erreur")
        break
      }
      case "session.aborted": {
        system("Exécution annulée.")
        setStatus("Annulé")
        break
      }
      case "session.compacted": {
        system("Conversation compactée.")
        break
      }
      default:
        break
    }
  }

  const sendPrompt = async (text: string) => {
    const current = session()
    if (!current || busy()) return
    setInput("")
    setPermission(null)
    setLandingNotice("")
    setConfigWarning("")
    setBusy(true)
    setStatus("Envoi…")
    abortController = new AbortController()
    const attachments = stagedImages()
    setStagedImages([])
    pushItem({ kind: "user", text: attachments.length ? `${text}\n${attachments.map((item) => `Image : ${item.name} (${formatBytes(item.size)})`).join("\n")}` : text })
    try {
      for await (const event of props.client.promptStream(current.id, text, abortController.signal, attachments.map(({ name, mimeType, data }) => ({ name, mimeType, data })))) {
        handleEvent(event)
        if (event.type === "session.idle") break
      }
    } catch (error) {
      if (abortController?.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        system("Annulé.")
      } else {
        errorItem(errorText(error))
        setStatus("Erreur")
      }
    } finally {
      for (const item of items()) {
        if (item.streaming) updateItem(item.id, { streaming: false })
      }
      abortController = null
      setBusy(false)
      setPermission(null)
      setStatus((previous) => (previous === "Erreur" ? previous : "Prêt"))
      await refreshSession()
      focusComposer()
    }
  }

  // -------------------------------------------------------------------------
  // Commandes slash
  // -------------------------------------------------------------------------
  const handleSlash = async (text: string) => {
    const [cmdRaw, ...rest] = text.slice(1).trim().split(/\s+/)
    const cmd = (cmdRaw ?? "").toLowerCase()
    const arg = rest.join(" ").trim()

    if (!cmd) {
      openPalette("commands")
      return
    }
    if (cmd === "help") {
      setPaletteOpen(false)
      setHelpOpen(true)
      return
    }
    if (cmd === "exit" || cmd === "quit") {
      renderer.destroy()
      return
    }
    if (cmd === "options" || cmd === "option" || cmd === "menu" || cmd === "palette") {
      openPalette("commands")
      return
    }
    if (cmd === "connect" || cmd === "connections") {
      await ensureProviders(true)
      if (arg) {
        const normalizedArg = arg.toLowerCase()
        if (normalizedArg === cyberNeurovaAccountId || normalizedArg === "cyberneurova-compte") {
          beginProviderConnection(cyberNeurovaAccountProvider())
          return
        }
        const target = providers().find(
          (provider) => provider.id.toLowerCase() === normalizedArg || provider.name.toLowerCase() === normalizedArg,
        )
        if (!target) {
          reportError(new Error(`Fournisseur inconnu : ${arg}. Ouvrez /connect pour voir la liste.`))
          return
        }
        beginProviderConnection(target)
      } else {
        openPalette("connect")
      }
      return
    }
    if (cmd === "new") {
      await quickNewSession()
      return
    }

    const current = session()
    if (!current) {
      setConfigWarning("Aucune session active — configurez votre fournisseur dans .env puis relancez 2code (ou utilisez /new).")
      setStatus("Configuration requise")
      return
    }

    switch (cmd) {
      case "attach": {
        if (busy()) { notifyBusy(); break }
        if (!arg) { announce("Usage : /attach <chemin> · /attach clear pour retirer les images en attente."); break }
        if (arg.toLowerCase() === "clear") { setStagedImages([]); announce("Images en attente supprimées."); break }
        if (stagedImages().length >= 4) { reportError(new Error("Maximum : 4 images par message.")); break }
        try {
          const inputPath = arg.length > 1 && ((arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))) ? arg.slice(1, -1) : arg
          const filePath = path.isAbsolute(inputPath) ? inputPath : path.resolve(props.workspace, inputPath)
          const info = await fs.stat(filePath)
          if (!info.isFile()) throw new Error("Le chemin indiqué n’est pas un fichier.")
          if (info.size > 8 * 1024 * 1024) throw new Error("Image supérieure à 8 MiB.")
          const bytes = await fs.readFile(filePath)
          if (bytes.byteLength > 8 * 1024 * 1024) throw new Error("Image supérieure à 8 MiB.")
          const ext = path.extname(filePath).toLowerCase()
          const mimeType = ({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" } as const)[ext as ".png" | ".jpg" | ".jpeg" | ".webp" | ".gif"]
          if (!mimeType) throw new Error("Type non pris en charge : utilisez PNG, JPEG, WebP ou GIF.")
          const validRaster = mimeType === "image/png"
            ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : mimeType === "image/jpeg"
              ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
              : mimeType === "image/webp"
                ? bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP"
                : bytes.toString("ascii", 0, 3) === "GIF" && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")
          if (!validRaster) throw new Error("Le contenu du fichier ne correspond pas à une image raster valide de ce type.")
          if (stagedImages().reduce((sum, item) => sum + item.size, 0) + bytes.byteLength > 16 * 1024 * 1024) throw new Error("Maximum total : 16 MiB d’images.")
          const name = path.basename(filePath)
          setStagedImages((items) => [...items, { name, mimeType, data: bytes.toString("base64"), size: bytes.byteLength }])
          announce(`Image ajoutée : ${name} (${formatBytes(bytes.byteLength)}).`)
        } catch (error) { reportError(error instanceof Error ? error : new Error(String(error))) }
        break
      }
      case "sessions": {
        if (busy()) {
          notifyBusy()
          break
        }
        openPalette("sessions")
        break
      }
      case "session": {
        if (!arg) {
          announce(`Session courante : ${current.id} — ${current.title} (${current.provider}/${current.model}, ${permissionLabel(current.permissionMode)})`)
          break
        }
        await openSession(arg)
        break
      }
      case "id": {
        await (props.copyText ?? copyTextToClipboard)(current.id)
        announce(`Identifiant de session copié : ${current.id}`)
        break
      }
      case "export": {
        const transcript = items()
          .filter((item) => item.kind === "user" || item.kind === "assistant")
          .map((item) => `${item.kind === "user" ? "Vous" : "Assistant"}\n${item.text}`)
          .join("\n\n")
        if (!transcript) {
          announce("La conversation ne contient encore aucun message à exporter.")
          break
        }
        await (props.copyText ?? copyTextToClipboard)(transcript)
        announce("Transcription copiée dans le presse-papiers.")
        break
      }
      case "model": {
        if (busy()) {
          notifyBusy()
          break
        }
        if (!arg) {
          openPalette("models")
          break
        }
        let provider: string | undefined
        let model = arg
        const slash = arg.indexOf("/")
        if (slash > 0) {
          const candidate = arg.slice(0, slash)
          const known = [
            "gemini",
            "groq",
            "opencode",
            "openai",
            "openrouter",
            "deepseek",
            "ollama",
            "custom",
          ]
          if (known.includes(candidate)) {
            provider = candidate
            model = arg.slice(slash + 1)
          }
        }
        await switchModel(provider, model)
        break
      }
      case "tokens": {
        await refreshSession()
        const latest = session()
        if (latest) {
          announce(
            `Tokens — entrée : ${latest.inputTokens} · sortie : ${latest.outputTokens} · total : ${latest.inputTokens + latest.outputTokens}`,
          )
        }
        break
      }
      case "auto":
      case "readonly":
      case "ask": {
        await switchPermission(cmd)
        break
      }
      case "permissions": {
        openPalette("permissions")
        break
      }
      case "undo": {
        await performUndo()
        break
      }
      case "compact": {
        await performCompact()
        break
      }
      case "title": {
        if (!arg) {
          announce(`Titre : ${current.title}`)
          break
        }
        const updated = await props.client.updateSession(current.id, { title: arg })
        setSession(updated)
        announce(`Titre mis à jour : ${updated.title}`)
        break
      }
      case "abort": {
        if (busy()) abortCurrent()
        else announce("Aucune exécution en cours.")
        break
      }
      default: {
        const globalDirectory = process.env.TWOCODE_HOME
          ? path.resolve(process.env.TWOCODE_HOME)
          : path.join(os.homedir(), ".2code")
        const custom = loadCustomCommands(props.workspace, globalDirectory).find((entry) => entry.name === cmd)
        if (custom) {
          await sendPrompt(expandCustomCommand(custom, arg))
          break
        }
        showError(`Commande inconnue : /${cmd}. Tapez /help pour l'aide.`)
      }
    }
  }

  const handleSubmit = (submitted?: string) => {
    const raw = typeof submitted === "string" ? submitted : input()
    const text = raw.trim()
    if (permission()) {
      void handlePermissionAnswer(text)
      return
    }
    if (!text) return
    if (busy()) {
      notifyBusy()
      return
    }
    if (text.startsWith("/")) {
      setInput("")
      void handleSlash(text)
        .catch((error) => reportError(error))
        .finally(() => focusComposer())
      return
    }
    if (!session()) {
      setInput("")
      setConfigWarning("Aucune session active — configurez votre fournisseur dans .env puis relancez 2code.")
      setStatus("Configuration requise")
      return
    }
    if (promptHistory.at(-1) !== text) promptHistory.push(text)
    if (promptHistory.length > 100) promptHistory.splice(0, promptHistory.length - 100)
    historyIndex = -1
    historyDraft = ""
    historyDraftCursor = 0
    void sendPrompt(text)
  }

  // -------------------------------------------------------------------------
  // Rendu du transcript
  // -------------------------------------------------------------------------
  const renderItem = (item: Item) => {
    switch (item.kind) {
      case "user":
        return (
          <box
            flexDirection="column"
            marginBottom={1}
            marginLeft={2}
            border={["left"]}
            borderColor={theme.accent}
            backgroundColor={theme.userBubble}
            paddingLeft={1}
            paddingRight={1}
          >
            <For each={markdownBlocks(item.text)}>{(block) => block.kind === "code" ? (
              <box flexDirection="column" border borderStyle="rounded" borderColor={theme.accent} paddingLeft={1} paddingRight={1} marginTop={1}>
                <Show when={block.language}><text fg={theme.accentSoft}>{block.language}</text></Show>
                <text fg={theme.accentSoft} wrapMode="word">{block.text}</text>
              </box>
            ) : <text fg={theme.text} wrapMode="word">{block.text}</text>}</For>
          </box>
        )
      case "assistant":
        return (
          <box flexDirection="column" marginBottom={1}>
            <For each={markdownBlocks(item.text)}>{(block, index) => block.kind === "code" ? (
              <box flexDirection="column" border borderStyle="rounded" borderColor={theme.purple} paddingLeft={1} paddingRight={1} marginTop={1}>
                <Show when={block.language}><text fg={theme.purple}>{block.language}</text></Show>
                <text fg={theme.accentSoft} wrapMode="word">{block.text}</text>
              </box>
            ) : <text fg={theme.text} wrapMode="word">{`${block.text}${item.streaming && index() === markdownBlocks(item.text).length - 1 ? "▍" : ""}`}</text>}</For>
          </box>
        )
      case "tool": {
        const color = item.pending ? theme.amber : item.isError ? theme.red : theme.green
        const icon = item.pending ? "◌" : item.isError ? "✗" : "✓"
        const title = item.title ?? "outil"
        const body = item.text.trim()
        return (
          <box
            flexDirection="column"
            marginBottom={1}
            border={["left"]}
            borderColor={item.pending ? theme.amber : item.isError ? theme.red : theme.border}
            paddingLeft={1}
          >
            <text fg={color} wrapMode="word">
              {`${icon} ${title}${item.pending && body ? ` · ${body}` : ""}`}
            </text>
            <Show when={!item.pending && body}>
              <box
                flexDirection="column"
                border
                borderStyle="rounded"
                borderColor={item.isError ? theme.red : theme.borderSoft}
                paddingLeft={1}
                paddingRight={1}
                marginTop={1}
              >
                <text fg={item.isError ? theme.red : theme.muted} wrapMode="word">
                  {body}
                </text>
              </box>
            </Show>
          </box>
        )
      }
      case "system":
        return (
          <box flexDirection="column" marginBottom={1}>
            <text fg={theme.muted} wrapMode="word">
              {`· ${item.text}`}
            </text>
          </box>
        )
      case "error":
        return (
          <box flexDirection="column" marginBottom={1} border={["left"]} borderColor={theme.red} paddingLeft={1}>
            <text fg={theme.red} wrapMode="word">
              {`✗ ${item.text}`}
            </text>
          </box>
        )
      default:
        return (
          <box flexDirection="column" marginBottom={1}>
            <text fg={theme.muted} wrapMode="word">
              {item.text}
            </text>
          </box>
        )
    }
  }

  const composerPlaceholder = () => {
    if (permission()) return "Réponse : o (une fois) · a (toujours) · n (non)"
    if (busy()) return "Exécution en cours — Ctrl+C pour annuler"
    if (!hasConversation()) {
      return session()
        ? "Décrivez votre tâche ou posez une question…"
        : "Configuration requise — ajoutez votre clé API dans .env"
    }
    const staged = stagedImages()
    return staged.length
      ? `${staged.map((item) => `${item.name} (${formatBytes(item.size)})`).join(", ")} · message, / pour commandes`
      : "Message, / pour les commandes, Ctrl+P pour le menu…"
  }

  const composerBorderColor = () => {
    if (permission()) return theme.amber
    if (busy()) return theme.accent
    return theme.border
  }

  const statusLineLeft = () => {
    const progress = agentProgress() ? `↳ ${agentProgress()} · ` : ""
    const base = `${progress}${activeAgent() ? `${activeAgent()} · ` : ""}${status()}${planSummary(todos())}`
    return clip(base, Math.max(18, width() - 54))
  }

  const statusLineRight = () => {
    const current = session()
    if (!current) return "non configuré"
    return clip(`${current.provider}/${current.model} · ${permissionLabel(current.permissionMode)}`, Math.max(12, Math.min(48, Math.floor(width() * 0.42))))
  }

  const landingHintsFull = () => width() >= 88
  const landingHintFirst = () => width() < 52

  return (
    <Switch>
      <Match when={connectOpen()}>
        <box
          flexDirection="column"
          width="100%"
          height="100%"
          backgroundColor={theme.bg}
          alignItems="center"
          justifyContent="center"
          paddingLeft={2}
          paddingRight={2}
        >
          <box
            flexDirection="column"
            width={paletteWidth()}
            border
            borderStyle="rounded"
            borderColor={theme.accent}
            backgroundColor={theme.panel}
            paddingLeft={2}
            paddingRight={2}
            paddingTop={1}
            paddingBottom={1}
          >
            <text fg={theme.accent}>
              {providerAuthKind(connectTarget()) === "cyberneurova-account"
                ? "◆ Se connecter avec CyberNeurova"
                : providerAuthKind(connectTarget()) === "key" && connectStage() === "models"
                  ? `◆ Modèles disponibles — ${connectTarget()?.name ?? "fournisseur"}`
                  : `◆ Connecter ${connectTarget()?.name ?? "un fournisseur"}`}
            </text>
            <box height={1} />
            <Switch>
              <Match when={providerAuthKind(connectTarget()) === "chatgpt"}>
                <text fg={theme.text}>ChatGPT utilise OAuth dans le navigateur, pas une clé API.</text>
                <For each={visibleConnectRows()}>
                  {(entry) => {
                    const selected = () => entry.index === connectSelection()
                    const row = entry.row
                    return (
                      <box flexDirection="row" height={1} paddingLeft={1}>
                        <text fg={selected() ? theme.accent : theme.dim}>{selected() ? "▸ " : "  "}</text>
                        <text fg={row.kind === "account" ? (row.active ? theme.green : theme.text) : theme.accentSoft}>
                          {clip(row.label, Math.max(10, paletteContentWidth() - 8))}
                        </text>
                        <Show when={row.detail}>
                          <text fg={theme.muted}>{`  ${clip(row.detail ?? "", Math.max(8, paletteContentWidth() - 28))}`}</text>
                        </Show>
                      </box>
                    )
                  }}
                </For>
                <Show when={connectAccounts().length === 0 && !connectNotice()}>
                  <text fg={theme.muted}>Aucun compte connecté pour l’instant.</text>
                </Show>
                <Show when={connectNotice()}>
                  <text fg={theme.amber}>{clip(connectNotice(), paletteContentWidth())}</text>
                </Show>
                <text fg={theme.accent}>
                  {connectOAuthRunning()
                    ? "Autorisation en cours… terminez la connexion dans le navigateur."
                    : "Entrée : ajouter / activer / reconnecter · Ctrl+D : supprimer le compte sélectionné"}
                </text>
                <text fg={theme.muted}>Gardez 2.0 CODE ouvert jusqu’au retour de confirmation. Aucun jeton n’est affiché.</text>
              </Match>
              <Match when={providerAuthKind(connectTarget()) === "cyberneurova-account"}>
                <Show
                  when={cyberNeurovaAccountReady()}
                  fallback={
                    <>
                      <text fg={theme.amber}>CYBERNEUROVA_CLIENT_ID manquant : la connexion compte est indisponible.</text>
                      <text fg={theme.text}>1. Ouvrez https://chat.cyberneurova.ai/settings → Settings → Developer → New App</text>
                      <text fg={theme.text}>2. Nom sans « CyberNeurova », « Akilineuro » ni « OpenRoute » · redirect URI : http://127.0.0.1/callback</text>
                      <text fg={theme.text}>3. Définissez CYBERNEUROVA_CLIENT_ID (et éventuellement CYBERNEUROVA_CLIENT_SECRET) puis relancez 2code.</text>
                      <text fg={theme.muted}>Aucun client_id n’est embarqué. Alternative CLI : 2code auth login cyberneurova-account</text>
                      <text fg={theme.amber}>Compte OAuth = identité uniquement, sans accès aux modèles.</text>
                    </>
                  }
                >
                  <text fg={theme.text}>Connexion OAuth 2.0 + PKCE (S256) dans le navigateur, retour sur un port local libre (http://127.0.0.1/callback).</text>
                  <Show
                    when={cyberNeurovaAccount()?.connected}
                    fallback={<text fg={theme.muted}>○ Aucun compte CyberNeurova connecté.</text>}
                  >
                    <text fg={theme.green}>{`● Connecté : ${cyberNeurovaIdentityLabel(cyberNeurovaAccount())}`}</text>
                    <text fg={theme.muted}>{cyberNeurovaAccountDetail(cyberNeurovaAccount())}</text>
                  </Show>
                  <For each={visibleConnectRows()}>
                    {(entry) => {
                      const selected = () => entry.index === connectSelection()
                      const row = entry.row
                      return (
                        <box flexDirection="row" height={1} paddingLeft={1}>
                          <text fg={selected() ? theme.accent : theme.dim}>{selected() ? "▸ " : "  "}</text>
                          <text fg={row.kind === "logout" ? theme.amber : row.kind === "refresh" ? theme.text : theme.accentSoft}>
                            {clip(row.label, Math.max(10, paletteContentWidth() - 8))}
                          </text>
                        </box>
                      )
                    }}
                  </For>
                  <Show when={connectOAuthUrl()}>
                    <text fg={theme.accentSoft} wrapMode="word">
                      {`Lien de secours : ${clip(connectOAuthUrl() ?? "", Math.max(40, paletteContentWidth() * 2))}`}
                    </text>
                    <text fg={theme.muted}>Y : copier le lien de secours dans le presse-papiers</text>
                  </Show>
                  <Show when={connectNotice()}>
                    <text fg={theme.amber} wrapMode="word">{clip(connectNotice(), Math.max(40, paletteContentWidth() * 2))}</text>
                  </Show>
                  <text fg={theme.accent}>
                    {connectOAuthRunning()
                      ? "Autorisation en cours… terminez la connexion CyberNeurova dans le navigateur."
                      : "↑/↓ choisir · Entrée : connexion, renouvellement ou déconnexion (confirmation)"}
                  </text>
                  <text fg={theme.muted}>Gardez 2.0 CODE ouvert jusqu’au retour de confirmation. Aucun jeton n’est affiché.</text>
                  <text fg={theme.amber}>Compte OAuth = identité uniquement : aucun accès aux modèles (clé OpenRoute ou harness requise).</text>
                </Show>
              </Match>
              <Match when={providerAuthKind(connectTarget()) === "key" && connectStage() === "models"}>
                <text fg={theme.text}>Clé enregistrée. Choisissez le modèle à utiliser avec cette clé API :</text>
                <Show when={connectModelsLoading()}>
                  <text fg={theme.amber}>Recherche des modèles disponibles avec cette clé…</text>
                  <text fg={theme.muted}>Interrogation de l’endpoint /models du fournisseur · clé jamais affichée</text>
                </Show>
                <Show when={!connectModelsLoading()}>
                  <Show
                    when={connectModelsSource() === "dynamic"}
                    fallback={
                      <text fg={theme.amber} wrapMode="word">
                        {connectModels().length > 0
                          ? `⚠ Liste de secours : ${connectModels().length} modèle(s) du fournisseur (non vérifiés avec cette clé).`
                          : "⚠ Aucun modèle disponible pour cette clé."}
                      </text>
                    }
                  >
                    <text fg={theme.green}>{`● ${connectModels().length} modèle(s) disponible(s) avec cette clé.`}</text>
                  </Show>
                  <Show when={connectModelsMessage()}>
                    <text fg={connectModelsSource() === "dynamic" ? theme.muted : theme.amber} wrapMode="word">
                      {clip(connectModelsMessage(), Math.max(40, paletteContentWidth() * 2))}
                    </text>
                  </Show>
                  <box height={1} />
                  <box flexDirection="row" height={1} paddingLeft={1} backgroundColor={theme.input}>
                    <text fg={theme.green}>Filtre : </text>
                    <text fg={theme.accentSoft}>{clip(connectModelFilter(), Math.max(8, paletteContentWidth() - 18))}</text>
                    <text fg={theme.muted}>
                      {connectModelFilter()
                        ? "█"
                        : connectModels().length
                          ? "tapez pour filtrer par nom ou identifiant…"
                          : ""}
                    </text>
                  </box>
                  <Show when={connectFilteredModels().length > 0}>
                    <For each={connectModelWindow().rows}>
                      {(model, index) => {
                        const absoluteIndex = () => connectModelWindow().start + index()
                        const selected = () =>
                          absoluteIndex() === Math.max(0, Math.min(connectModelSelection(), connectFilteredModels().length - 1))
                        const label = () => `${model.name}${model.name === model.id ? "" : ` — ${model.id}`}`
                        return (
                          <box
                            flexDirection="row"
                            height={1}
                            paddingLeft={1}
                            paddingRight={1}
                            backgroundColor={selected() ? theme.selection : theme.panel}
                          >
                            <text fg={selected() ? "#ffffff" : theme.dim}>{selected() ? "▸ " : "  "}</text>
                            <text fg={selected() ? "#ffffff" : theme.text}>
                              {clip(label(), Math.max(10, paletteContentWidth() - 6))}
                            </text>
                          </box>
                        )
                      }}
                    </For>
                  </Show>
                  <Show when={connectFilteredModels().length === 0 && connectModels().length > 0}>
                    <text fg={theme.muted}>Aucun modèle ne correspond au filtre.</text>
                  </Show>
                  <Show when={connectModels().length === 0}>
                    <text fg={theme.muted}>Aucun modèle lié à cette clé n’a été retourné. La clé reste enregistrée.</text>
                  </Show>
                  <box flexDirection="row" height={1} marginTop={1}>
                    <text fg={theme.dim}>
                      {connectFilteredModels().length
                        ? `${Math.min(connectModelSelection(), connectFilteredModels().length - 1) + 1} / ${connectFilteredModels().length}`
                        : "0 modèle"}
                    </text>
                  </box>
                </Show>
                <Show when={connectNotice()}>
                  <text fg={theme.amber} wrapMode="word">
                    {clip(connectNotice(), Math.max(40, paletteContentWidth() * 2))}
                  </text>
                </Show>
              </Match>
              <Match when={true}>
                <text fg={theme.text}>
                  {connectTarget()?.id === "cyberneurova"
                    ? "Clé API OpenRoute pay-as-you-go (sk-cnor-…). Elle reste masquée dans le terminal."
                    : connectTarget()?.id === "cyberneurova-plan"
                      ? "Clé harness du plan CyberNeurova Pro/Pro Max (Settings → Developer → Create harness key). Elle reste masquée dans le terminal."
                      : "Collez (Ctrl+V) ou saisissez la clé API. Elle reste masquée dans le terminal."}
                </text>
                <Show when={connectCredentials().length > 0 || Boolean(props.client.getProviderCredentials)}>
                  <text fg={theme.muted}>Clés enregistrées (Entrée active la clé sélectionnée, Ctrl+D la supprime) :</text>
                  <For each={visibleConnectRows()}>
                    {(entry) => {
                      const selected = () => entry.index === connectSelection()
                      const row = entry.row
                      return (
                        <box flexDirection="row" height={1} paddingLeft={1}>
                          <text fg={selected() ? theme.accent : theme.dim}>{selected() ? "▸ " : "  "}</text>
                          <text fg={row.kind === "credential" ? (row.active ? theme.green : theme.text) : theme.accentSoft}>
                            {clip(row.label, Math.max(10, paletteContentWidth() - 8))}
                          </text>
                        </box>
                      )
                    }}
                  </For>
                </Show>
                <box
                  flexDirection="row"
                  height={1}
                  marginTop={1}
                  paddingLeft={1}
                  backgroundColor={theme.input}
                >
                  <text fg={theme.green}>
                    {connectTarget()?.id === "cyberneurova"
                      ? "Clé OpenRoute : "
                      : connectTarget()?.id === "cyberneurova-plan"
                        ? "Clé harness : "
                        : "Clé : "}
                  </text>
                  <text fg={theme.accentSoft}>{"•".repeat(Math.min(connectSecret().length, Math.max(0, paletteContentWidth() - 12)))}</text>
                  <text fg={theme.muted}>{connectSaving() ? "Enregistrement…" : connectSecret() ? "█" : "Saisir la clé…"}</text>
                </box>
                <Show when={connectNotice()}>
                  <text fg={theme.amber}>{clip(connectNotice(), paletteContentWidth())}</text>
                </Show>
              </Match>
            </Switch>
            <box height={1} />
            <text fg={theme.muted}>
              {providerAuthKind(connectTarget()) === "chatgpt"
                ? "Aucune clé API demandée · OAuth SIWC"
                : providerAuthKind(connectTarget()) === "cyberneurova-account"
                  ? cyberNeurovaAccountReady()
                    ? "Entrée : connexion / renouvellement / déconnexion · Y : copier le lien · Échap annuler · identité uniquement (pas d’accès aux modèles)"
                    : "Échap fermer · client_id requis · compte OAuth = identité uniquement (pas d’accès aux modèles)"
                  : providerAuthKind(connectTarget()) === "key" && connectStage() === "models"
                    ? connectModelsLoading()
                      ? "Recherche des modèles… · Échap : fermer (clé déjà enregistrée)"
                      : "↑/↓ choisir · Entrée : utiliser ce modèle · tapez pour filtrer · Échap : fermer (clé conservée)"
                    : "Entrée : enregistrer ou activer · Ctrl+D : supprimer la clé sélectionnée · Échap annuler · jamais affichée dans l'historique"}
            </text>
          </box>
        </box>
      </Match>
      <Match when={paletteOpen()}>
        <box
          flexDirection="column"
          width="100%"
          height="100%"
          backgroundColor={theme.bg}
          alignItems="center"
          justifyContent="center"
          paddingLeft={1}
          paddingRight={1}
        >
          <box
            flexDirection="column"
            width={paletteWidth()}
            border
            borderStyle="rounded"
            borderColor={theme.accent}
            backgroundColor={theme.panel}
            paddingLeft={1}
            paddingRight={1}
            paddingTop={1}
            paddingBottom={1}
          >
            <box flexDirection="row" height={1}>
              <text fg={theme.accent}>◆ MENU</text>
              <text fg={theme.text}>{`  ${paletteTitle()}`}</text>
              <box flexGrow={1} />
              <text fg={theme.dim}>{`2.0 CODE v${VERSION}`}</text>
            </box>

            <box
              flexDirection="row"
              height={1}
              marginTop={1}
              backgroundColor={theme.input}
              paddingLeft={1}
              paddingRight={1}
            >
              <text fg={theme.accent}>{"⌕  "}</text>
              <input
                ref={bindPaletteInput}
                flexGrow={1}
                value={paletteQuery()}
                onInput={(value: string) => {
                  setPaletteQuery(typeof value === "string" ? value : "")
                  setPaletteIndex(0)
                }}
                onSubmit={() => executePaletteSelection()}
                placeholder={palettePlaceholder()}
                focused
              />
            </box>

            <box flexDirection="column" marginTop={1}>
              <Show
                when={paletteRows().length > 0}
                fallback={
                  <box height={1}>
                    <text
                      fg={paletteError() ? theme.red : paletteLoading() ? theme.amber : theme.muted}
                      wrapMode="none"
                    >
                      {paletteError()
                        ? clip(paletteError(), paletteContentWidth())
                        : paletteLoading()
                          ? "Chargement…"
                          : "Aucun résultat."}
                    </text>
                  </box>
                }
              >
                <For each={paletteRows()}>
                  {(row) => {
                    const selected = () => row.index === paletteSelection()
                    const badgeLength = () => row.item.badge?.length ?? 0
                    const labelBudget = () => Math.max(10, paletteContentWidth() - 5 - badgeLength())
                    return (
                      <box
                        flexDirection="row"
                        height={1}
                        paddingLeft={1}
                        paddingRight={1}
                        backgroundColor={selected() ? theme.selection : theme.panel}
                      >
                        <text fg={selected() ? "#ffffff" : theme.dim}>{selected() ? "▸ " : "  "}</text>
                        <text fg={selected() ? "#ffffff" : theme.text}>{clip(row.item.label, labelBudget())}</text>
                        <box flexGrow={1} />
                        <Show when={row.item.badge} fallback={<box />}>
                          <text fg={selected() ? "#dbeafe" : theme.dim}>{row.item.badge}</text>
                        </Show>
                      </box>
                    )
                  }}
                </For>
              </Show>
            </box>

            <box flexDirection="column" marginTop={1} border={["top"]} borderColor={theme.borderSoft}>
              <box height={1}>
                <text fg={theme.muted} wrapMode="none">
                  {clip(selectedItem()?.description ?? "—", paletteContentWidth())}
                </text>
              </box>
            </box>

            <box flexDirection="row" height={1} marginTop={1}>
              <text fg={theme.dim}>{paletteFooterHint()}</text>
              <box flexGrow={1} />
              <Show when={!paletteLoading() && filteredPaletteItems().length > 0} fallback={<box />}>
                <text fg={theme.dim}>{`${paletteSelection() + 1} / ${filteredPaletteItems().length}`}</text>
              </Show>
            </box>
          </box>
        </box>
      </Match>

      <Match when={helpOpen()}>
        <box
          flexDirection="column"
          width="100%"
          height="100%"
          backgroundColor={theme.bg}
          alignItems="center"
          justifyContent="center"
          paddingLeft={1}
          paddingRight={1}
        >
          <box
            flexDirection="column"
            width={helpPanelWidth()}
            border
            borderStyle="rounded"
            borderColor={theme.border}
            backgroundColor={theme.panel}
            paddingLeft={1}
            paddingRight={1}
            paddingTop={1}
            paddingBottom={1}
          >
            <box flexDirection="row" height={1}>
              <text fg={theme.accent}>◆ AIDE</text>
              <text fg={theme.text}>{"  Guide rapide"}</text>
              <box flexGrow={1} />
              <text fg={theme.dim}>{`2.0 CODE v${VERSION}`}</text>
            </box>
            <box height={1} />

            <box flexDirection="row">
              <box flexDirection="column" width={helpLeftWidth()}>
                <text fg={theme.amber}>RACCOURCIS</text>
                <For each={HELP_SHORTCUTS}>
                  {([key, label]) => (
                    <box flexDirection="row" height={1}>
                      <text fg={theme.accent}>{key.padEnd(8)}</text>
                      <text fg={theme.muted}>{clip(label, Math.max(8, helpLeftWidth() - 9))}</text>
                    </box>
                  )}
                </For>
                <box height={1} />
                <text fg={theme.amber}>OUTILS DE L'AGENT</text>
                <text wrapMode="none">
                  <span {...spanStyle(theme.accentSoft)}>Fichiers </span>
                  <span {...spanStyle(theme.muted)}>read_file · write · edit</span>
                </text>
                <text wrapMode="none">
                  <span {...spanStyle(theme.accentSoft)}>Explorer </span>
                  <span {...spanStyle(theme.muted)}>list_dir · glob · grep</span>
                </text>
                <text wrapMode="none">
                  <span {...spanStyle(theme.accentSoft)}>Exécuter </span>
                  <span {...spanStyle(theme.muted)}>bash</span>
                </text>
                <text wrapMode="none">
                  <span {...spanStyle(theme.accentSoft)}>Web/plan </span>
                  <span {...spanStyle(theme.muted)}>webfetch · update_plan</span>
                </text>
              </box>

              <box width={1} />

              <box flexDirection="column" width={Math.max(16, helpContentWidth() - helpLeftWidth() - 1)}>
                <text fg={theme.amber}>COMMANDES</text>
                <For each={HELP_COMMANDS}>
                  {([command, label]) => (
                    <box flexDirection="row" height={1}>
                      <text fg={theme.accent}>{command.padEnd(21)}</text>
                      <text fg={theme.muted}>{label}</text>
                    </box>
                  )}
                </For>
              </box>
            </box>

            <box height={1} />
            <text fg={theme.dim} wrapMode="none">
              {clip(HELP_FOOTER, helpContentWidth())}
            </text>
          </box>
        </box>
      </Match>

      <Match when={!hasConversation()}>
        <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.bg}>
          <box
            flexDirection="row"
            height={1}
            flexShrink={0}
            paddingLeft={2}
            paddingRight={2}
            backgroundColor={theme.topbar}
          >
            <text fg={theme.accent}>◆ 2.0 CODE</text>
            <box flexGrow={1} />
            <Show when={width() >= 56} fallback={<box />}>
              <text fg={theme.dim}>{`v${VERSION}  ·  `}</text>
            </Show>
            <text fg={statusColor()}>{`${busy() ? "●" : "○"} ${status().toLowerCase()}`}</text>
          </box>

          <box
            flexGrow={1}
            flexDirection="column"
            alignItems="center"
            justifyContent="center"
            width="100%"
            paddingLeft={2}
            paddingRight={2}
          >
            <Show
              when={useBigLogo()}
              fallback={<ascii_font text="2.0 CODE" font="tiny" color={LOGO_COLORS} selectable={false} />}
            >
              <ascii_font text="2.0 CODE" font="block" color={LOGO_COLORS} selectable={false} />
            </Show>

            <Show when={height() >= 22} fallback={<box />}>
              <text wrapMode="none">
                <span {...spanStyle(theme.accentSoft)}>2.0 CODE</span>
                <span {...spanStyle(theme.dim)}> · </span>
                <span {...spanStyle(theme.muted)}>Agent de programmation autonome</span>
              </text>
            </Show>

            <box height={height() >= 26 ? 2 : 1} />

            <box
              flexDirection="column"
              width={landingPanelWidth()}
              border
              borderStyle="rounded"
              borderColor={session() ? theme.accent : theme.amber}
              backgroundColor={theme.panel}
              paddingLeft={1}
              paddingRight={1}
              paddingTop={1}
              paddingBottom={1}
            >
              <box flexDirection="row" height={1}>
                <text fg={theme.green}>◆ </text>
                <text fg={theme.text}>Que voulez-vous construire ?</text>
                <box flexGrow={1} />
                <text fg={theme.dim} wrapMode="none">
                  {session() ? clip(session()!.title || "Sans titre", Math.max(8, landingContentWidth() - 32)) : " "}
                </text>
              </box>

              <box
                flexDirection="row"
                height={1}
                marginTop={1}
                backgroundColor={theme.input}
                paddingLeft={1}
                paddingRight={1}
              >
                <text fg={theme.accent}>{`${busy() ? "…" : "›"} `}</text>
                <input
                  ref={bindInput}
                  flexGrow={1}
                  value={input()}
                  onInput={(value: string) => setInput(typeof value === "string" ? value : input())}
                  onSubmit={(value: unknown) => {
                    if (typeof value === "string") handleSubmit(value)
                    else handleSubmit(input())
                  }}
                  placeholder={composerPlaceholder()}
                  focused
                />
              </box>

              <box
                flexDirection="column"
                border={["top"]}
                borderColor={theme.borderSoft}
                marginTop={1}
              >
                <box flexDirection="row" height={1}>
                  <text fg={theme.dim}>{"Dossier   "}</text>
                  <text fg={theme.muted}>{clip(props.workspace, Math.max(8, landingContentWidth() - 10))}</text>
                </box>
                <Show
                  when={session()}
                  fallback={
                    <box flexDirection="row" height={1}>
                      <text fg={theme.dim}>{"État      "}</text>
                      <text fg={theme.amber}>{clip("Configuration du fournisseur requise", Math.max(8, landingContentWidth() - 10))}</text>
                    </box>
                  }
                >
                  {(current) => (
                    <>
                      <box flexDirection="row" height={1}>
                        <text fg={theme.dim}>{"Modèle    "}</text>
                        <text fg={theme.muted}>
                          {clip(`${current().provider} / ${current().model}`, Math.max(8, landingContentWidth() - 10))}
                        </text>
                      </box>
                      <box flexDirection="row" height={1}>
                        <text fg={theme.dim}>{"Accès     "}</text>
                        <text fg={permissionColor(current().permissionMode)}>
                          {permissionLabel(current().permissionMode)}
                        </text>
                        <text fg={theme.dim}>{`  ·  ${current().permissionMode}`}</text>
                      </box>
                    </>
                  )}
                </Show>
              </box>
            </box>

            <box height={1} />

            <text wrapMode="none">
              <Show
                when={!landingHintFirst()}
                fallback={
                  <>
                    <span {...spanStyle(theme.accent)}>/options</span>
                    <span {...spanStyle(theme.dim)}>{"  ·  "}</span>
                    <span {...spanStyle(theme.accent)}>Ctrl+P</span>
                    <span {...spanStyle(theme.muted)}>{" menu"}</span>
                  </>
                }
              >
                <span {...spanStyle(theme.muted)}>{"Tapez "}</span>
                <span {...spanStyle(theme.accent)}>/</span>
                <span {...spanStyle(theme.muted)}>{" ou "}</span>
                <span {...spanStyle(theme.accent)}>/options</span>
                <span {...spanStyle(theme.dim)}>{"  ·  "}</span>
                <span {...spanStyle(theme.accent)}>Ctrl+P</span>
                <span {...spanStyle(theme.muted)}>{" menu"}</span>
                <Show when={landingHintsFull()} fallback={<box />}>
                  <span {...spanStyle(theme.dim)}>{"  ·  "}</span>
                  <span {...spanStyle(theme.accent)}>Ctrl+N</span>
                  <span {...spanStyle(theme.muted)}>{" nouvelle session"}</span>
                  <span {...spanStyle(theme.dim)}>{"  ·  "}</span>
                  <span {...spanStyle(theme.accent)}>Ctrl+O</span>
                  <span {...spanStyle(theme.muted)}>{" reprendre"}</span>
                </Show>
              </Show>
            </text>

            <Show when={configWarning()} fallback={<box />}>
              <box marginTop={1} width={landingPanelWidth()} border={["left"]} borderColor={theme.red} paddingLeft={1}>
                <text fg={theme.red} wrapMode="word">
                  {clip(`Configuration : ${configWarning().replace(/^Configuration\s*:\s*/i, "")}`, landingContentWidth() * 2)}
                </text>
              </box>
            </Show>

            <Show when={!configWarning() && landingNotice()} fallback={<box />}>
              <box marginTop={1} width={landingPanelWidth()}>
                <text fg={theme.accentSoft} wrapMode="none">
                  {clip(landingNotice(), landingContentWidth())}
                </text>
              </box>
            </Show>
          </box>
        </box>
      </Match>

      <Match when={hasConversation()}>
        <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.bg}>
          <box
            flexDirection="row"
            height={1}
            flexShrink={0}
            paddingLeft={2}
            paddingRight={2}
            backgroundColor={theme.topbar}
          >
            <text fg={theme.accent}>◆ 2.0 CODE</text>
            <text fg={theme.dim}>{" │ "}</text>
                <text fg={theme.text} wrapMode="none">
                  {clip(session()?.title || "Sans titre", Math.max(12, width() - (width() < 96 ? 44 : 78)))}
                </text>
            <box flexGrow={1} />
            <Show when={width() >= 96 && session()} fallback={<box />}>
              {(current) => (
                <>
                  <text fg={theme.muted}>{clip(`${current().provider}/${current().model}`, 28)}</text>
                  <text fg={theme.dim}>{" · "}</text>
                  <text fg={permissionColor(current().permissionMode)}>{permissionLabel(current().permissionMode)}</text>
                  <text fg={theme.dim}>{" · "}</text>
                </>
              )}
            </Show>
            <Show when={width() >= 104 && session()} fallback={<box />}>
              {(current) => (
                <>
                  <text fg={theme.dim}>{" · Σ "}</text>
                  <text fg={theme.muted}>
                    {`${formatTokenCount(current().inputTokens + current().outputTokens)} tokens`}
                  </text>
                  <text fg={theme.dim}>{" · "}</text>
                </>
              )}
            </Show>
            <text fg={busy() ? theme.accent : theme.green}>{busy() ? "● en cours" : "○ prêt"}</text>
          </box>

          <scrollbox
            ref={(node: ScrollBoxRenderable) => (scrollRef = node)}
            flexGrow={1}
            stickyScroll
            stickyStart="bottom"
            paddingLeft={2}
            paddingRight={2}
            paddingTop={1}
          >
            <For each={visibleItems()}>{(item) => renderItem(item)}</For>
          </scrollbox>

          <Show when={permission()} fallback={<box />}>
            {(request) => (
              <box
                flexDirection="column"
                flexShrink={0}
                border
                borderStyle="rounded"
                borderColor={theme.amber}
                backgroundColor={theme.permissionBg}
                paddingLeft={1}
                paddingRight={1}
                marginLeft={2}
                marginRight={2}
                marginBottom={1}
              >
                <box flexDirection="row" height={1}>
                  <text fg={theme.amber}>◆ Permission requise</text>
                  <text fg={theme.dim}>{" · "}</text>
                  <text fg={theme.text}>{request().title}</text>
                </box>
                <text fg={theme.text} wrapMode="word">
                  {request().message}
                </text>
                <box flexDirection="row" height={1} marginTop={0}>
                  <text fg={theme.muted}>{`Outil : ${request().tool}   `}</text>
                  <text fg={theme.green}>[o]</text>
                  <text fg={theme.muted}>{" une fois   "}</text>
                  <text fg={theme.accent}>[a]</text>
                  <text fg={theme.muted}>{" toujours   "}</text>
                  <text fg={theme.red}>[n]</text>
                  <text fg={theme.muted}>{" refuser"}</text>
                </box>
              </box>
            )}
          </Show>

          <box
            flexDirection="column"
            flexShrink={0}
            paddingLeft={2}
            paddingRight={2}
            paddingBottom={1}
          >
            <box
              flexDirection="column"
              border
              borderStyle="rounded"
              borderColor={composerBorderColor()}
              backgroundColor={theme.panel}
              paddingLeft={1}
              paddingRight={1}
            >
              <box flexDirection="row" height={1}>
                <text fg={permission() ? theme.amber : busy() ? theme.accent : theme.accent}>
                  {`${busy() ? "…" : permission() ? "?" : "›"} `}
                </text>
                <input
                  ref={bindInput}
                  flexGrow={1}
                  value={input()}
                  onInput={(value: string) => setInput(typeof value === "string" ? value : input())}
                  onSubmit={(value: unknown) => {
                    if (typeof value === "string") handleSubmit(value)
                    else handleSubmit(input())
                  }}
                  placeholder={composerPlaceholder()}
                  focused
                />
              </box>
            </box>

            <box flexDirection="row" height={1} paddingLeft={1} paddingRight={1}>
              <text fg={theme.muted} wrapMode="none">
                {statusLineLeft()}
              </text>
              <box flexGrow={1} />
              <text fg={theme.dim} wrapMode="none">
                {statusLineRight()}
              </text>
            </box>
          </box>
        </box>
      </Match>
    </Switch>
  )
}

export async function runTui(options: TuiOptions): Promise<void> {
  const exited = Promise.withResolvers<void>()
  await render(() => <App {...options} />, {
    exitOnCtrlC: false,
    onDestroy: () => exited.resolve(),
  })
  await exited.promise
}

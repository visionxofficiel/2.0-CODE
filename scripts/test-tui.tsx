import { testRender } from "@opentui/solid"
import { App, markdownBlocks } from "../packages/tui/src/index.tsx"
import { appendPastedSecret, nextCtrlCState, sanitizePastedSecret } from "../packages/tui/src/clipboard"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const baseSession = {
  id: "ses_test",
  title: "Nouvelle session",
  workspace: "C:\\tmp",
  provider: "mock",
  model: "mock-1",
  permissionMode: "ask" as const,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  inputTokens: 0,
  outputTokens: 0,
  todos: [],
}

const markdown = markdownBlocks("**Bold** and `inline`\n```ts\nconst answer = 42\n```\n- item")
if (markdown.length !== 3 || markdown[0]?.text !== "Bold and inline" || markdown[1]?.kind !== "code" || markdown[1]?.language !== "ts" || markdown[1]?.text !== "const answer = 42" || markdown[2]?.text !== "• item") {
  throw new Error(`Markdown presentation parsing failed: ${JSON.stringify(markdown)}`)
}
const firstCtrlC = nextCtrlCState(0, 0, 10_000)
const secondCtrlC = nextCtrlCState(firstCtrlC.count, 10_000, 10_500)
const thirdCtrlC = nextCtrlCState(secondCtrlC.count, 10_500, 11_000)
if (firstCtrlC.action !== "copy" || secondCtrlC.action !== "wait" || thirdCtrlC.action !== "quit") {
  throw new Error("Ctrl+C sequence must copy first, then quit after three presses")
}
if (sanitizePastedSecret("  sk-test\r\nline  \n") !== "sk-testline") {
  throw new Error("Le nettoyage de clé collée doit retirer les espaces parasites et les retours à la ligne")
}
const limitedPaste = appendPastedSecret("sk-", "  abc\n ", 5)
if (limitedPaste.value !== "sk-ab" || limitedPaste.accepted !== 2 || !limitedPaste.truncated) {
  throw new Error(`La limite de collage de clé est incorrecte : ${JSON.stringify(limitedPaste)}`)
}
const emptyPaste = appendPastedSecret("sk-keep", " \r\n ")
if (emptyPaste.value !== "sk-keep" || emptyPaste.accepted !== 0 || emptyPaste.truncated) {
  throw new Error("Un collage vide ne doit pas modifier la clé en cours")
}

let current = { ...baseSession }
let createCount = 0
let releasePermission: ((reply: string) => void) | null = null
const replies: Array<{ id: string; reply: string }> = []
const connectedKeys: Array<{ provider: string; key: string }> = []
const modelDiscoveryRequests: Array<{ provider: string; refresh?: boolean }> = []
let receivedAttachments: Array<{ name: string; mimeType: string; data: string }> = []
let attachmentTempDir: string | undefined
let oauthLoginCount = 0
let oauthAddAccountCount = 0
let providerCredentials: Array<{ id: string; provider: string; label: string; active: boolean; updatedAt: number }> = []
let chatGPTAccounts: Array<{ id: string; label: string; active: boolean; email?: string }> = []
type MockCyberNeurovaStatus = {
  connected: boolean
  identity?: { sub: string; name?: string; email?: string }
  expiresAt?: number
  expired: boolean
  canRefresh: boolean
  clientIdConfigured: boolean
  modelsAccess: false
  note: string
}
const disconnectedCyberNeurova = (): MockCyberNeurovaStatus => ({
  connected: false,
  expired: false,
  canRefresh: false,
  clientIdConfigured: true,
  modelsAccess: false,
  note: "",
})
let cyberNeurovaAccount = disconnectedCyberNeurova()
let cyberLoginCount = 0
let cyberRefreshCount = 0
let cyberLogoutCount = 0
let cyberLoginShouldWait = false
let resolveCyberLogin: ((status: MockCyberNeurovaStatus) => void) | null = null
const cyberFallbackUrl = "https://chat.cyberneurova.ai/oauth/authorize?client_id=test-client&state=test-state&code_challenge=test-challenge&code_challenge_method=S256"
const copiedText: string[] = []
let mockClipboardText = ""

const selectedLine = (frame: string, predicate: (line: string) => boolean) =>
  frame.split("\n").some((line) => line.includes("▸") && predicate(line))

function message(seq: number, role: "user" | "assistant" | "tool", content: string) {
  return { id: `msg_${seq}`, sessionId: "ses_test", role, content, createdAt: Date.now(), seq }
}

const client = {
  async getConfig() {
    return { provider: "mock", model: "mock-1", workspace: "C:\\tmp", permissionMode: "ask" }
  },
  async getProviders() {
    return {
      providers: [
        {
          id: "mock",
          name: "Mock Provider",
          configured: true,
          models: [
            { id: "mock-1", name: "Mock Model 1" },
            { id: "mock-2", name: "Mock Model 2" },
          ],
        },
        {
          id: "chatgpt",
          name: "ChatGPT",
          configured: false,
          models: [],
        },
      ],
    }
  },
  async getRecentPrompts() {
    return { prompts: ["Ancien prompt de la session précédente"] }
  },
  async connectProvider(provider: string, apiKey: string, label?: string) {
    connectedKeys.push({ provider, key: apiKey })
    const existing = providerCredentials.filter((entry) => entry.provider === provider)
    const base = label || (provider === "mock" ? "Mock Provider" : provider)
    const taken = new Set(existing.map((entry) => entry.label.toLowerCase()))
    let name = base
    let suffix = 2
    while (taken.has(name.toLowerCase())) name = `${base} ${suffix++}`
    providerCredentials = providerCredentials.map((entry) => ({
      ...entry,
      active: entry.provider === provider ? false : entry.active,
    }))
    const credential = {
      id: `cred-${providerCredentials.length + 1}`,
      provider,
      label: name,
      active: true,
      updatedAt: Date.now(),
    }
    providerCredentials.push(credential)
    return { provider, connected: true, credential }
  },
  async getProviderCredentials(provider: string) {
    return { provider, credentials: providerCredentials.filter((entry) => entry.provider === provider) }
  },
  async getProviderModels(provider: string, refresh?: boolean) {
    modelDiscoveryRequests.push({ provider, refresh })
    if (provider === "mock") {
      return {
        provider,
        configured: true,
        source: "dynamic" as const,
        cached: false,
        fetchedAt: Date.now(),
        models: [
          { id: "mock-1", name: "Mock Model 1" },
          { id: "mock-2", name: "Mock Model 2" },
          { id: "mock-3", name: "Mock Special Model" },
        ],
      }
    }
    return {
      provider,
      configured: false,
      source: "fallback" as const,
      cached: false,
      fetchedAt: Date.now(),
      error: "missing_key",
      message: "Aucune clé API enregistrée pour ce fournisseur : modèles de secours affichés.",
      models: [],
    }
  },
  async setActiveProviderCredential(provider: string, credentialId: string) {
    providerCredentials = providerCredentials.map((entry) => entry.provider === provider
      ? { ...entry, active: entry.id === credentialId }
      : entry)
    return {
      provider,
      activeId: credentialId,
      credentials: providerCredentials.filter((entry) => entry.provider === provider),
    }
  },
  async disconnectProvider(provider: string, credentialId?: string) {
    providerCredentials = credentialId
      ? providerCredentials.filter((entry) => !(entry.provider === provider && entry.id === credentialId))
      : providerCredentials.filter((entry) => entry.provider !== provider)
    const credentials = providerCredentials.filter((entry) => entry.provider === provider)
    if (credentials.length && !credentials.some((entry) => entry.active)) {
      credentials[credentials.length - 1]!.active = true
    }
    return { provider, connected: credentials.length > 0, credentials }
  },
  async getChatGPTAccounts() {
    return { activeId: chatGPTAccounts.find((account) => account.active)?.id, accounts: chatGPTAccounts }
  },
  async setActiveChatGPTAccount(accountId: string) {
    chatGPTAccounts = chatGPTAccounts.map((account) => ({ ...account, active: account.id === accountId }))
    return { activeId: accountId, accounts: chatGPTAccounts }
  },
  async disconnectChatGPTAccount(accountId: string) {
    const target = chatGPTAccounts.find((account) => account.id === accountId)
    chatGPTAccounts = chatGPTAccounts.filter((account) => account.id !== accountId)
    if (target?.active && chatGPTAccounts.length) chatGPTAccounts[chatGPTAccounts.length - 1]!.active = true
    return {
      success: true,
      remoteRevoked: false,
      activeId: chatGPTAccounts.find((account) => account.active)?.id,
      accounts: chatGPTAccounts,
    }
  },
  async listSessions() {
    return [current]
  },
  async createSession() {
    createCount++
    current = { ...baseSession, updatedAt: Date.now() }
    return current
  },
  async getSession() {
    return { session: current, messages: [] }
  },
  async updateSession(_id: string, patch: Record<string, unknown>) {
    current = { ...current, ...patch }
    return current
  },
  async abortSession() {
    return { aborted: false }
  },
  async undo() {
    return { path: null, action: "none" as const }
  },
  async compact() {
    return { summary: "" }
  },
  async replyPermission(id: string, reply: string) {
    replies.push({ id, reply })
    releasePermission?.(reply)
    releasePermission = null
    return { ok: true }
  },
  async *promptStream(_sessionID: string, prompt: string, _signal?: AbortSignal, attachments: Array<{ name: string; mimeType: string; data: string }> = []) {
    receivedAttachments = attachments
    const messageID = "msg_1"
    if (attachments.length) {
      yield { type: "agent.progress", properties: { sessionID: "ses_test", step: 1, message: `Je vais analyser votre demande et ${attachments.length} image(s) jointe(s).` } } as any
      yield { type: "message.started", properties: { sessionID: "ses_test", messageID } } as any
      yield { type: "message.delta", properties: { sessionID: "ses_test", messageID, delta: `Analyse de ${attachments.length} image.` } } as any
      yield { type: "message.completed", properties: { sessionID: "ses_test", message: message(2, "assistant", `Analyse de ${attachments.length} image.`) } } as any
      yield { type: "agent.status", properties: { sessionID: "ses_test", role: "Vision", provider: "mock", model: "mock-2", status: "completed" } } as any
      yield { type: "session.idle", properties: { sessionID: "ses_test" } } as any
      return
    }
    yield {
      type: "agent.status",
      properties: {
        sessionID: "ses_test",
        role: "Développeur",
        provider: "mock",
        model: "mock-1",
        status: "active",
      },
    } as any
    yield {
      type: "agent.progress",
      properties: { sessionID: "ses_test", message: "Préparation du fichier" },
    } as any
    yield { type: "message.started", properties: { sessionID: "ses_test", messageID } } as any
    yield { type: "message.delta", properties: { sessionID: "ses_test", messageID, delta: `Écho: ${prompt}. ` } } as any
    yield {
      type: "permission.asked",
      properties: {
        sessionID: "ses_test",
        request: {
          id: "perm_1",
          sessionID: "ses_test",
          tool: "write_file",
          title: "Écrire un fichier",
          input: { path: "test.txt", content: "x" },
          message: "Écrire test.txt",
        },
      },
    } as any
    await Promise.race([
      new Promise<void>((resolve) => {
        releasePermission = () => resolve()
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ])
    yield { type: "permission.replied", properties: { sessionID: "ses_test", permissionID: "perm_1", reply: "once" } } as any
    yield {
      type: "tool.started",
      properties: {
        sessionID: "ses_test",
        messageID,
        toolCallID: "call_1",
        tool: "write_file",
        input: { path: "test.txt", content: "x" },
      },
    } as any
    yield {
      type: "tool.completed",
      properties: {
        sessionID: "ses_test",
        messageID,
        toolCallID: "call_1",
        tool: "write_file",
        output: "Fichier créé : test.txt (1 octet)",
        isError: false,
        title: "test.txt",
      },
    } as any
    yield { type: "message.completed", properties: { sessionID: "ses_test", message: message(1, "assistant", `Écho: ${prompt}. créé.`) } } as any
    yield {
      type: "agent.status",
      properties: {
        sessionID: "ses_test",
        role: "Développeur",
        provider: "mock",
        model: "mock-1",
        status: "completed",
      },
    } as any
    yield { type: "session.idle", properties: { sessionID: "ses_test" } } as any
  },
}

const setup = await testRender(() => <App
  client={client as any}
  loginChatGPT={async (options?: { addAccount?: boolean; label?: string }) => {
    oauthLoginCount++
    if (options?.addAccount) oauthAddAccountCount++
    if (options?.addAccount || !chatGPTAccounts.length) {
      const next = chatGPTAccounts.length + 1
      chatGPTAccounts = chatGPTAccounts.map((account) => ({ ...account, active: false }))
      chatGPTAccounts.push({
        id: `chatgpt-${next}`,
        label: next === 1 ? "OpenAI" : `OpenAI ${next}`,
        active: true,
        email: `account-${next}@example.test`,
      })
    }
  }}
  cyberNeurovaAccount={cyberNeurovaAccount}
  cyberNeurovaOAuthConfigured
  getCyberNeurovaAccountStatus={() => cyberNeurovaAccount}
  loginCyberNeurovaAccount={async (options) => {
    cyberLoginCount++
    options?.onOAuthLink?.(cyberFallbackUrl)
    options?.onBrowserError?.(new Error("navigateur de test indisponible"))
    if (cyberLoginShouldWait) {
      return await new Promise<MockCyberNeurovaStatus>((resolve) => {
        resolveCyberLogin = (status) => {
          cyberNeurovaAccount = status
          resolve(status)
        }
      })
    }
    cyberNeurovaAccount = {
      connected: true,
      identity: { sub: "cyber-sub-test", name: "Test Person", email: "test@example.invalid" },
      expiresAt: Date.now() + 3_600_000,
      expired: false,
      canRefresh: true,
      clientIdConfigured: true,
      modelsAccess: false,
      note: "",
    }
    return cyberNeurovaAccount
  }}
  refreshCyberNeurovaAccount={async () => {
    cyberRefreshCount++
    cyberNeurovaAccount = { ...cyberNeurovaAccount, expired: false, canRefresh: true, expiresAt: Date.now() + 3_600_000 }
    return cyberNeurovaAccount
  }}
  logoutCyberNeurovaAccount={async () => {
    cyberLogoutCount++
    cyberNeurovaAccount = disconnectedCyberNeurova()
    return { success: true, remoteRevoked: true, account: cyberNeurovaAccount }
  }}
  copyText={async (text) => { copiedText.push(text) }}
  readText={async () => mockClipboardText}
  workspace="C:\\tmp"
  verbose={false}
/>, {
  width: 100,
  height: 30,
  otherModifiersMode: true,
})

const preview = process.env.TUI_PREVIEW === "1"
const showFrame = (label: string, frame: string) => {
  if (preview) console.log(`--- ${label} ---
${frame}`)
}
// testRender is non-running; advance frames explicitly while async effects/focus settle.
const waitFrame = async (predicate: (frame: string) => boolean) => {
  for (let pass = 0; pass < 100; pass++) {
    await setup.flush()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (predicate(frame)) return frame
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  throw new Error(`Frame attendu introuvable après 100 cycles de rendu. Dernière frame :\n${setup.captureCharFrame()}`)
}

try {
  showFrame(
    "landing",
    await waitFrame(
      (frame) =>
        frame.includes("2.0 CODE") &&
        frame.includes("Que voulez-vous construire") &&
        frame.includes("█") &&
        frame.includes("prêt"),
    ),
  )
  console.log("LANDING FRAME OK")
  await new Promise((resolve) => setTimeout(resolve, 0))
  await setup.renderOnce()

  await setup.mockInput.typeText("brouillon courant")
  await setup.mockInput.pressArrow("up")
  await waitFrame((frame) => frame.includes("Ancien prompt de la session précédente"))
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => frame.includes("brouillon courant"))
  console.log("PERSISTED PROMPT HISTORY OK")
  setup.mockInput.pressKey("n", { ctrl: true })
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && !frame.includes("brouillon courant"))

  setup.mockInput.pressKey("p", { ctrl: true })
  await setup.renderOnce()
  showFrame(
    "palette",
    await waitFrame((frame) => frame.includes("Menu des commandes") && frame.includes("Nouvelle session")),
  )
  console.log("PALETTE FRAME OK")

  setup.mockInput.pressArrow("down")
  await waitFrame((frame) => frame.includes("▸ Reprendre une session"))
  setup.mockInput.pressArrow("up")
  await waitFrame((frame) => frame.includes("▸ Nouvelle session"))
  console.log("PALETTE ARROWS OK")

  await setup.mockInput.pasteBracketedText("aid")
  await waitFrame((frame) => frame.includes("Aide et raccourcis"))
  await setup.mockInput.typeText("e")
  await waitFrame((frame) => frame.includes("Aide et raccourcis"))
  await setup.mockInput.pressEnter()
  showFrame(
    "help",
    await waitFrame((frame) => frame.includes("RACCOURCIS") && frame.includes("COMMANDES") && frame.includes("Ctrl+P")),
  )
  console.log("HELP FRAME OK")

  await setup.mockInput.pressEscape()
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && !frame.includes("RACCOURCIS"))
  console.log("BACK TO LANDING OK")

  await setup.mockInput.pasteBracketedText("Crée un fichier")
  await setup.renderOnce()
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Agent Développeur") && frame.includes("Préparation du fichier"))
  console.log("AGENT STATUS OK")
  showFrame(
    "permission",
    await waitFrame((frame) => frame.includes("Permission requise") && frame.includes("Écrire test.txt")),
  )
  console.log("PERMISSION FRAME OK")

  await setup.mockInput.typeText("o")
  await setup.renderOnce()
  await setup.mockInput.pressEnter()
  showFrame(
    "completion",
    await waitFrame((frame) => frame.includes("Écho: Crée un fichier") && frame.includes("Fichier créé")),
  )
  console.log("COMPLETION FRAME OK")

  await setup.mockInput.typeText("/id")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Identifiant de session copié"))
  if (copiedText.at(-1) !== "ses_test") throw new Error("/id n’a pas copié l’identifiant de session")
  await setup.mockInput.typeText("/export")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Transcription copiée"))
  if (!copiedText.at(-1)?.includes("Vous\nCrée un fichier") || !copiedText.at(-1)?.includes("Assistant\nÉcho:")) {
    throw new Error("/export n’a pas copié le transcript utilisateur/assistant attendu")
  }
  console.log("SESSION COPY/EXPORT OK")

  if (replies.length !== 1 || replies[0]?.reply !== "once") {
    throw new Error(`Réponse de permission inattendue : ${JSON.stringify(replies)}`)
  }
  console.log("REPLY OK", replies[0])

  await setup.mockInput.typeText("brouillon à restaurer")
  await setup.renderOnce()
  await setup.mockInput.pressArrow("up")
  await waitFrame((frame) => frame.includes("› Crée un fichier"))
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => frame.includes("› brouillon à restaurer"))
  console.log("PROMPT HISTORY OK")

  const before = createCount
  setup.mockInput.pressKey("n", { ctrl: true })
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && !frame.includes("Permission requise"))
  if (createCount !== before + 1) throw new Error(`Ctrl+N aurait dû créer une session (${before} → ${createCount})`)
  console.log("CTRL+N OK")

  setup.mockInput.pressKey("p", { ctrl: true })
  await waitFrame((frame) => frame.includes("Menu des commandes") && frame.includes("Settings") && frame.includes("Changer de modèle"))
  setup.mockInput.pressArrow("down")
  await waitFrame((frame) => frame.includes("▸ Reprendre une session"))
  setup.mockInput.pressArrow("down")
  await waitFrame((frame) => frame.includes("▸ Changer de modèle"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Choisir un modèle") && frame.includes("Mock Model 2"))
  setup.mockInput.pressArrow("down")
  await waitFrame((frame) => frame.includes("▸ Mock Model 2"))
  await setup.mockInput.pressEnter()
  await waitFrame(
    (frame) => frame.includes("Que voulez-vous construire") && frame.includes("mock / mock-2"),
  )
  console.log("MODEL PICKER OK")

  await setup.mockInput.typeText("/option")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Menu des commandes") && frame.includes("Changer de modèle"))
  await setup.mockInput.pressEscape()
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && !frame.includes("Menu des commandes"))
  console.log("SLASH OPTIONS OK")

  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter Mock Provider") && frame.includes("Saisir la clé"))
  const apiKey = "private-test-key-456"
  await setup.mockInput.typeText(apiKey)
  await setup.renderOnce()
  const masked = setup.captureCharFrame()
  if (masked.includes(apiKey)) throw new Error("La clé API est visible dans le rendu TUI")
  await setup.mockInput.pressEnter()
  const modelsFrame = await waitFrame(
    (frame) =>
      frame.includes("Modèles disponibles — Mock Provider") &&
      frame.includes("3 modèle(s) disponible(s) avec cette clé") &&
      frame.includes("Mock Special Model"),
  )
  if (modelsFrame.includes(apiKey)) throw new Error("La clé API apparaît dans la liste des modèles")
  if (connectedKeys.length !== 1 || connectedKeys[0]?.key !== apiKey) {
    throw new Error("La connexion masquée n'a pas transmis la clé au client")
  }
  if (modelDiscoveryRequests.at(-1)?.provider !== "mock" || modelDiscoveryRequests.at(-1)?.refresh !== true) {
    throw new Error("La liste des modèles n'a pas été demandée pour la clé qui vient d'être enregistrée")
  }
  await setup.mockInput.typeText("special")
  await waitFrame(
    (frame) => frame.includes("Filtre : special") && frame.includes("1 / 1") && frame.includes("▸ Mock Special Model"),
  )
  await setup.mockInput.pressEnter()
  const connectedFrame = await waitFrame(
    (frame) => frame.includes("Que voulez-vous construire") && frame.includes("mock / mock-3"),
  )
  if (connectedFrame.includes(apiKey)) throw new Error("La clé API apparaît après l'enregistrement")
  if (current.provider !== "mock" || current.model !== "mock-3") {
    throw new Error("Le modèle choisi depuis la liste de la clé n'a pas été activé")
  }
  console.log("MASKED CONNECT + MODEL LIST OK")

  setup.mockInput.pressKey("p", { ctrl: true })
  await waitFrame((frame) => frame.includes("Menu des commandes"))
  await setup.mockInput.typeText("connect")
  await waitFrame((frame) => frame.includes("Connecter un fournisseur"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("ChatGPT"))
  await setup.mockInput.typeText("chatgpt")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter ChatGPT"))
  const oauthFrame = setup.captureCharFrame()
  if (!oauthFrame.includes("OAuth SIWC")) throw new Error("L’entrée de connexion compte ChatGPT n’est pas distincte")
  if (oauthFrame.includes("Saisir la clé")) throw new Error("ChatGPT ne doit pas demander une clé API")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Que voulez-vous construire"))
  if (oauthLoginCount !== 1) throw new Error("Entrée dans /connect ChatGPT n’a pas lancé le login OAuth")
  console.log("CHATGPT OAUTH INSTRUCTION OK")

  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter Mock Provider") && frame.includes("Clés enregistrées") && frame.includes("Mock Provider"))
  const secondSecret = "second-secret-key-789"
  await setup.mockInput.typeText(secondSecret)
  await setup.renderOnce()
  if (setup.captureCharFrame().includes(secondSecret)) throw new Error("La deuxième clé API est visible dans le rendu TUI")
  await setup.mockInput.pressEnter()
  const multiKeyModelsFrame = await waitFrame(
    (frame) => frame.includes("Modèles disponibles — Mock Provider") && frame.includes("Mock Model 1"),
  )
  if (multiKeyModelsFrame.includes(secondSecret)) throw new Error("La deuxième clé API apparaît dans la liste des modèles")
  if (connectedKeys.length !== 2 || connectedKeys[1]?.key !== secondSecret) {
    throw new Error("La deuxième clé n'a pas été transmise au client")
  }
  if (providerCredentials.filter((entry) => entry.provider === "mock").length !== 2) {
    throw new Error("La deuxième clé n'a pas été conservée à côté de la première")
  }
  await setup.mockInput.pressEscape()
  const multiKeyFrame = await waitFrame(
    (frame) => frame.includes("Que voulez-vous construire") && frame.includes("clé « Mock Provider 2 » active"),
  )
  if (multiKeyFrame.includes(secondSecret)) throw new Error("La deuxième clé API apparaît après l'enregistrement")
  console.log("MULTI KEY ADD OK")

  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter Mock Provider") && frame.includes("Mock Provider 2 (active)"))
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => selectedLine(frame, (line) => line.includes("Mock Provider") && !line.includes("Mock Provider 2") && !line.includes("Ajouter")))
  await setup.mockInput.pressEnter()
  const switchedKeyFrame = await waitFrame((frame) => frame.includes("Clé active : Mock Provider.") && selectedLine(frame, (line) => line.includes("Mock Provider (active)")))
  if (switchedKeyFrame.includes(secondSecret)) throw new Error("La clé API apparaît dans la liste des clés")
  if (providerCredentials.find((entry) => entry.id === "cred-1")?.active !== true) {
    throw new Error("La première clé n'a pas été activée")
  }
  if (providerCredentials.find((entry) => entry.id === "cred-2")?.active !== false) {
    throw new Error("La deuxième clé aurait dû être désactivée")
  }
  console.log("MULTI KEY ACTIVATE OK")

  setup.mockInput.pressKey("d", { ctrl: true })
  await waitFrame((frame) => frame.includes("Appuyez à nouveau sur Ctrl+D"))
  if (providerCredentials.filter((entry) => entry.provider === "mock").length !== 2) {
    throw new Error("Ctrl+D seul ne doit pas supprimer la clé")
  }
  setup.mockInput.pressKey("d", { ctrl: true })
  await waitFrame((frame) => frame.includes("Clé supprimée : Mock Provider (active).") && frame.includes("Mock Provider 2 (active)"))
  if (providerCredentials.filter((entry) => entry.provider === "mock").length !== 1) {
    throw new Error("La clé sélectionnée n'a pas été supprimée")
  }
  if (providerCredentials[0]?.id !== "cred-2" || providerCredentials[0]?.active !== true) {
    throw new Error("La clé restante aurait dû devenir active")
  }
  await setup.mockInput.pressEscape()
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && !frame.includes("Connecter Mock Provider"))
  console.log("MULTI KEY DELETE OK")

  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter Mock Provider") && frame.includes("Saisir la clé"))
  const beforeBracketedPaste = connectedKeys.length
  await setup.mockInput.typeText("sk-manuX")
  await setup.mockInput.pressBackspace()
  await setup.mockInput.pasteBracketedText("  al-\npart-456 \r\n")
  await waitFrame((frame) => frame.includes("Clé collée") && frame.includes("Connecter Mock Provider"))
  const bracketedFrame = setup.captureCharFrame()
  if (bracketedFrame.includes("sk-manual-part-456") || bracketedFrame.includes("part-456")) {
    throw new Error("Le collage bracketed a révélé la clé API dans le rendu TUI")
  }
  if (connectedKeys.length !== beforeBracketedPaste) {
    throw new Error("Un collage contenant des retours à la ligne a déclenché l'enregistrement")
  }
  await setup.mockInput.pressEnter()
  await waitFrame(
    (frame) => frame.includes("Modèles disponibles — Mock Provider") && frame.includes("Mock Model 1"),
  )
  await setup.mockInput.pressEscape()
  await waitFrame(
    (frame) =>
      !frame.includes("Connecter Mock Provider") &&
      !frame.includes("Modèles disponibles") &&
      frame.includes("Que voulez-vous construire"),
  )
  if (connectedKeys.length !== beforeBracketedPaste + 1 || connectedKeys.at(-1)?.key !== "sk-manual-part-456") {
    throw new Error(`Le collage bracketed n'a pas transmis la clé nettoyée (${connectedKeys.at(-1)?.key?.length ?? 0} caractères)`)
  }
  if (setup.captureCharFrame().includes("sk-manual-part-456")) {
    throw new Error("La clé collée apparaît après l'enregistrement")
  }
  console.log("MASKED BRACKETED PASTE OK")

  mockClipboardText = "  sk-ctrlv-\r\n789  \n"
  const beforeCtrlVPaste = connectedKeys.length
  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter Mock Provider") && frame.includes("Saisir la clé"))
  setup.mockInput.pressKey("v", { ctrl: true })
  await waitFrame((frame) => frame.includes("Clé collée") && frame.includes("Connecter Mock Provider"))
  const ctrlVFrame = setup.captureCharFrame()
  if (ctrlVFrame.includes("sk-ctrlv-789") || ctrlVFrame.includes("sk-ctrlv")) {
    throw new Error("Ctrl+V a révélé la clé API dans le rendu TUI")
  }
  if (connectedKeys.length !== beforeCtrlVPaste) {
    throw new Error("Ctrl+V avec des retours à la ligne a déclenché l'enregistrement")
  }
  await setup.mockInput.pressEnter()
  await waitFrame(
    (frame) => frame.includes("Modèles disponibles — Mock Provider") && frame.includes("Mock Model 1"),
  )
  await setup.mockInput.pressEscape()
  await waitFrame(
    (frame) =>
      !frame.includes("Connecter Mock Provider") &&
      !frame.includes("Modèles disponibles") &&
      frame.includes("Que voulez-vous construire"),
  )
  if (connectedKeys.length !== beforeCtrlVPaste + 1 || connectedKeys.at(-1)?.key !== "sk-ctrlv-789") {
    throw new Error(`Ctrl+V n'a pas transmis la clé nettoyée (${connectedKeys.at(-1)?.key?.length ?? 0} caractères)`)
  }
  if (setup.captureCharFrame().includes("sk-ctrlv-789")) {
    throw new Error("La clé collée via Ctrl+V apparaît après l'enregistrement")
  }
  console.log("MASKED CTRL+V PASTE OK")

  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.typeText("chatgpt")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter ChatGPT") && frame.includes("OpenAI (actif)") && frame.includes("Reconnecter le compte actif"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Que voulez-vous construire"))
  if (oauthAddAccountCount !== 2 || oauthLoginCount !== 2) {
    throw new Error("Ajouter un compte ChatGPT n'a pas relancé OAuth avec addAccount")
  }
  if (chatGPTAccounts.length !== 2 || chatGPTAccounts.find((account) => account.active)?.label !== "OpenAI 2") {
    throw new Error("Le deuxième compte ChatGPT n'a pas été ajouté comme compte actif")
  }
  console.log("CHATGPT ACCOUNT ADD OK")

  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.typeText("chatgpt")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter ChatGPT") && frame.includes("OpenAI 2 (actif)") && frame.includes("Reconnecter le compte actif"))
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => selectedLine(frame, (line) => line.includes("Reconnecter le compte actif")))
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => selectedLine(frame, (line) => line.includes("OpenAI") && !line.includes("OpenAI 2")))
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => selectedLine(frame, (line) => line.includes("OpenAI 2 (actif)")))
  await setup.mockInput.pressArrow("up")
  await waitFrame((frame) => selectedLine(frame, (line) => line.includes("OpenAI") && !line.includes("OpenAI 2")))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Compte actif : OpenAI.") && selectedLine(frame, (line) => line.includes("OpenAI (actif)")))
  if (chatGPTAccounts.find((account) => account.active)?.id !== "chatgpt-1") {
    throw new Error("Le compte ChatGPT sélectionné n'a pas été activé")
  }
  console.log("CHATGPT ACCOUNT ACTIVATE OK")

  setup.mockInput.pressKey("d", { ctrl: true })
  await waitFrame((frame) => frame.includes("Appuyez à nouveau sur Ctrl+D"))
  if (chatGPTAccounts.length !== 2) throw new Error("Ctrl+D seul ne doit pas supprimer le compte ChatGPT")
  setup.mockInput.pressKey("d", { ctrl: true })
  await waitFrame((frame) => frame.includes("Compte ChatGPT supprimé : OpenAI (actif).") && frame.includes("OpenAI 2 (actif)"))
  if (chatGPTAccounts.length !== 1 || chatGPTAccounts[0]?.label !== "OpenAI 2" || chatGPTAccounts[0]?.active !== true) {
    throw new Error("Le compte ChatGPT sélectionné n'a pas été supprimé ou le compte restant n'est pas actif")
  }
  await setup.mockInput.pressEscape()
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && !frame.includes("Connecter ChatGPT"))
  console.log("CHATGPT ACCOUNT DELETE OK")

  await setup.mockInput.typeText("/connect")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connecter un fournisseur") && frame.includes("Mock Provider"))
  await setup.mockInput.typeText("compte cyberneurova")
  await waitFrame((frame) => frame.includes("Se connecter avec CyberNeurova"))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Connexion OAuth 2.0 + PKCE") && frame.includes("Aucun compte CyberNeurova connecté."))
  cyberLoginShouldWait = true
  await setup.mockInput.pressEnter()
  const oauthLinkFrame = await waitFrame((frame) =>
    frame.includes("Lien de secours :") &&
    frame.includes("https://chat.cyberneurova.ai/oauth/authorize") &&
    frame.includes("Ouverture automatique impossible") &&
    frame.includes("Y : copier le lien de secours"),
  )
  if (oauthLinkFrame.includes("Saisir la clé")) throw new Error("Le compte CyberNeurova ne doit pas demander de clé API")
  await setup.mockInput.pressKey("y")
  await waitFrame((frame) => frame.includes("Lien de secours CyberNeurova copié"))
  if (copiedText.at(-1) !== cyberFallbackUrl) throw new Error("Le lien OAuth CyberNeurova n’a pas été copié dans le presse-papiers")
  resolveCyberLogin?.({
    connected: true,
    identity: { sub: "cyber-sub-test", name: "Test Person", email: "test@example.invalid" },
    expiresAt: Date.now() + 3_600_000,
    expired: false,
    canRefresh: true,
    clientIdConfigured: true,
    modelsAccess: false,
    note: "",
  })
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && frame.includes("Compte CyberNeurova connecté"))
  if (cyberLoginCount !== 1) throw new Error("Le login OAuth CyberNeurova n’a pas été lancé une seule fois")
  cyberLoginShouldWait = false
  console.log("CYBERNEUROVA OAUTH LINK + COPY OK")

  await setup.mockInput.typeText("/connect cyberneurova-account")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) =>
    frame.includes("Connecté : Test Person <test@example.invalid>") &&
    frame.includes("Rafraîchir le jeton") &&
    frame.includes("Se déconnecter de ce compte"),
  )
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => selectedLine(frame, (line) => line.includes("Rafraîchir le jeton")))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Jeton CyberNeurova renouvelé") && frame.includes("Connecté : Test Person"))
  if (cyberRefreshCount !== 1) throw new Error("Le renouvellement CyberNeurova n’a pas été déclenché")
  await setup.mockInput.pressArrow("down")
  await waitFrame((frame) => selectedLine(frame, (line) => line.includes("Se déconnecter de ce compte")))
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Appuyez à nouveau sur Entrée pour déconnecter"))
  if (cyberLogoutCount !== 0) throw new Error("La déconnexion CyberNeurova doit demander une confirmation")
  await setup.mockInput.pressEnter()
  await waitFrame((frame) =>
    frame.includes("Aucun compte CyberNeurova connecté.") &&
    frame.includes("Compte CyberNeurova déconnecté : jeton révoqué"),
  )
  if (cyberLogoutCount !== 1) throw new Error("La déconnexion CyberNeurova n’a pas été déclenchée")
  await setup.mockInput.pressEscape()
  await waitFrame((frame) => frame.includes("Que voulez-vous construire") && !frame.includes("Se connecter avec CyberNeurova"))
  console.log("CYBERNEUROVA ACCOUNT REFRESH + LOGOUT OK")

  attachmentTempDir = await fs.mkdtemp(path.join(os.tmpdir(), "2code-tui-image-"))
  const imagePath = path.join(attachmentTempDir, "pixel.png")
  const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64")
  await fs.writeFile(imagePath, pngBytes)
  await setup.mockInput.typeText(`/attach "${imagePath}"`)
  await setup.mockInput.pressEnter()
  await waitFrame((frame) => frame.includes("Image ajoutée : pixel.png"))
  await setup.mockInput.typeText("Décris cette image")
  await setup.mockInput.pressEnter()
  const imageFrame = await waitFrame((frame) => frame.includes("Image : pixel.png") && frame.includes("Analyse de 1 image"))
  if (imageFrame.includes(pngBytes.toString("base64"))) throw new Error("Les données image Base64 apparaissent dans le transcript")
  if (receivedAttachments.length !== 1 || receivedAttachments[0]?.name !== "pixel.png" || receivedAttachments[0]?.data !== pngBytes.toString("base64")) {
    throw new Error("La pièce jointe n’a pas été transmise au client TUI")
  }
  console.log("IMAGE ATTACHMENT OK")

  console.log("CTRL+C SEQUENCE LOGIC OK")
} catch (error) {
  console.error("TUI TEST FAILED:", error, { createCount })
  console.error("FRAME:\n" + setup.captureCharFrame())
  process.exitCode = 1
} finally {
  await setup.dispose()
  if (attachmentTempDir) await fs.rm(attachmentTempDir, { recursive: true, force: true })
}

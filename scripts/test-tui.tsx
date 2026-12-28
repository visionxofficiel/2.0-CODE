import { testRender } from "@opentui/solid"
import { App, markdownBlocks } from "../packages/tui/src/index.tsx"
import { nextCtrlCState } from "../packages/tui/src/clipboard"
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

let current = { ...baseSession }
let createCount = 0
let releasePermission: ((reply: string) => void) | null = null
const replies: Array<{ id: string; reply: string }> = []
const connectedKeys: Array<{ provider: string; key: string }> = []
let receivedAttachments: Array<{ name: string; mimeType: string; data: string }> = []
let attachmentTempDir: string | undefined
let oauthLoginCount = 0
const copiedText: string[] = []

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
  async connectProvider(provider: string, apiKey: string) {
    connectedKeys.push({ provider, key: apiKey })
    return { provider, connected: true }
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

const setup = await testRender(() => <App client={client as any} loginChatGPT={async () => { oauthLoginCount++ }} copyText={async (text) => { copiedText.push(text) }} workspace="C:\\tmp" verbose={false} />, {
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

  await setup.mockInput.typeText("aide")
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

  await setup.mockInput.typeText("Crée un fichier")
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
  await waitFrame((frame) => frame.includes("Menu des commandes") && frame.includes("Changer de modèle"))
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
  const connectedFrame = await waitFrame((frame) => frame.includes("connecté") || frame.includes("Changer de modèle"))
  if (connectedFrame.includes(apiKey)) throw new Error("La clé API apparaît après l'enregistrement")
  if (connectedKeys.length !== 1 || connectedKeys[0]?.key !== apiKey) {
    throw new Error("La connexion masquée n'a pas transmis la clé au client")
  }
  console.log("MASKED CONNECT OK")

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





\n
import pc from "picocolors"
import type { BusEvent, PermissionRequest } from "@twocode/schema"

export function clipText(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n… [${text.length - max} caractères masqués]`
}

function renderMessage(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n")
  const out: string[] = []
  let code: string[] | null = null
  let language = ""
  const cleanInline = (line: string) => line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*[-*+]\s+/, "  • ")
    .replace(/^\s*>\s?/, "  ")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/(?<!\\)([*_])([^*_\n]+)\1/g, "$2")
    .replace(/`([^`]+)`/g, (_, value: string) => pc.cyan(value))
  for (const line of lines) {
    const fence = line.match(/^\s*```\s*([\w.+#-]*)\s*$/)
    if (fence) {
      if (code === null) {
        code = []
        language = fence[1] ?? ""
      } else {
        const label = language ? ` ${language} ` : " code "
        const width = Math.max(24, ...code.map((row) => row.length), label.length + 4)
        out.push(pc.gray(`  ┌─${label}${"─".repeat(Math.max(0, width - label.length - 3))}┐`))
        for (const row of code) out.push(`${pc.gray("  │")} ${pc.yellow(row)}`)
        out.push(pc.gray(`  └${"─".repeat(width + 2)}┘`))
        code = null
        language = ""
      }
      continue
    }
    if (code !== null) code.push(line)
    else out.push(cleanInline(line))
  }
  if (code !== null) {
    const label = language ? ` ${language} ` : " code "
    const width = Math.max(24, ...code.map((row) => row.length), label.length + 4)
    out.push(pc.gray(`  ┌─${label}${"─".repeat(Math.max(0, width - label.length - 3))}┐`))
    for (const row of code) out.push(`${pc.gray("  │")} ${pc.yellow(row)}`)
    out.push(pc.gray(`  └${"─".repeat(width + 2)}┘`))
  }
  return out.join("\n")
}

export function describeToolInput(tool: string, input: Record<string, unknown>): string {
  if (tool === "read_file" || tool === "write_file" || tool === "edit_file") {
    const p = String(input.path ?? "")
    if (tool === "write_file") return `${p} (${String(input.content ?? "").length} car.)`
    if (tool === "edit_file") return p
    return p
  }
  if (tool === "list_dir") return String(input.path ?? ".")
  if (tool === "glob") return `${String(input.pattern ?? "")}${input.path ? ` dans ${String(input.path)}` : ""}`
  if (tool === "grep") {
    return `${String(input.pattern ?? "")}${input.path ? ` dans ${String(input.path)}` : ""}${input.include ? ` [${String(input.include)}]` : ""}`
  }
  if (tool === "bash") return String(input.command ?? "")
  if (tool === "update_plan") return `${Array.isArray(input.todos) ? input.todos.length : 0} tâche(s)`
  if (tool === "webfetch") return String(input.url ?? "")
  try {
    return JSON.stringify(input)
  } catch {
    return tool
  }
}

export function describePermission(request: PermissionRequest): string {
  return `${pc.bold(request.title)} — ${request.message}`
}

export class PlainRenderer {
  private textMode = false
  private reasoningMode = false
  private currentID: string | null = null
  private streamed = new Map<string, string>()
  private verbose: boolean

  endLinePublic() {
    this.endLine()
  }

  constructor(options: { verbose?: boolean } = {}) {
    this.verbose = options.verbose === true
  }

  private endLine() {
    if (this.textMode || this.reasoningMode) {
      process.stdout.write("\n")
      this.textMode = false
      this.reasoningMode = false
    }
  }

  system(message: string) {
    this.endLine()
    process.stdout.write(`${pc.gray(message)}\n`)
  }

  error(message: string) {
    this.endLine()
    process.stdout.write(`${pc.red(`✗ ${message}`)}\n`)
  }

  onEvent(event: BusEvent) {
    switch (event.type) {
      case "message.started": {
        if (this.currentID !== event.properties.messageID) this.endLine()
        this.currentID = event.properties.messageID
        break
      }
      case "reasoning.delta": {
        // Private model reasoning is never part of user-facing output.
        break
      }
      case "message.delta": {
        if (this.currentID !== event.properties.messageID) {
          this.endLine()
          this.currentID = event.properties.messageID
        }
        this.streamed.set(event.properties.messageID, (this.streamed.get(event.properties.messageID) ?? "") + event.properties.delta)
        break
      }
      case "message.completed": {
        this.endLine()
        const content = this.streamed.get(event.properties.message.id) ?? event.properties.message.content
        if (content.trim()) process.stdout.write(`${renderMessage(content)}\n`)
        this.streamed.delete(event.properties.message.id)
        this.currentID = null
        break
      }
      case "tool.started": {
        this.endLine()
        const preview = clipText(describeToolInput(event.properties.tool, event.properties.input), 160)
        process.stdout.write(`${pc.cyan("⚙")} ${pc.cyan(event.properties.tool)} ${pc.gray(preview)}\n`)
        break
      }
      case "tool.completed": {
        this.endLine()
        const icon = event.properties.isError ? pc.red("✗") : pc.green("✓")
        const title = event.properties.title ? ` ${pc.gray(event.properties.title)}` : ""
        process.stdout.write(`${icon} ${pc.bold(event.properties.tool)}${title}\n`)
        const max = this.verbose ? 12_000 : 1800
        const output = clipText(event.properties.output.trim(), max)
        if (output) {
          const lines = output.split(/\r?\n/)
          const width = Math.max(24, ...lines.map((line) => line.length))
          const color = event.properties.isError ? pc.red : pc.gray
          process.stdout.write(`${color(`  ┌${"─".repeat(width + 2)}┐`)}\n`)
          process.stdout.write(lines.map((line) => `${color("  │")} ${line.padEnd(width)} ${color("│")}`).join("\n") + "\n")
          process.stdout.write(`${color(`  └${"─".repeat(width + 2)}┘`)}\n`)
        }
        break
      }
      case "session.error": {
        this.error(event.properties.error)
        break
      }
      case "session.aborted": {
        this.endLine()
        process.stdout.write(`${pc.yellow("■ Annulé.")}\n`)
        break
      }
      case "undo.completed": {
        this.endLine()
        if (event.properties.action === "none") {
          process.stdout.write(pc.gray("Rien à annuler.") + "\n")
        } else if (event.properties.action === "restored") {
          process.stdout.write(`${pc.green("↩")} Fichier restauré : ${event.properties.path}\n`)
        } else {
          process.stdout.write(`${pc.green("↩")} Fichier supprimé (créé par l'agent) : ${event.properties.path}\n`)
        }
        break
      }
      case "session.compacted": {
        this.endLine()
        process.stdout.write(pc.gray("Conversation compactée.") + "\n")
        break
      }
      default:
        break
    }
  }

  finish() {
    this.endLine()
  }
}

export function printHelp() {
  process.stdout.write(`${pc.bold("2.0 CODE")} ${pc.gray("— agent de programmation autonome en terminal")}

${pc.bold("Usage")}
  2code                         Lancer l'interface TUI (ou le mode mini si non interactif)
  2code mini                    REPL interactive simple
  2code run "<prompt>"          Exécution unique (one-shot)
  2code serve [--port 4096]     Démarrer le serveur HTTP local (Hono)
  2code sessions [--json]       Lister les sessions
  2code doctor                  Diagnostiquer l'installation et la configuration
  2code auth login [provider]   Clé API masquée ; chatgpt ouvre le flux OAuth SIWC (--add : autre compte)
  2code auth status [provider]  Lister les fournisseurs, clés et comptes configurés
  2code auth use <provider> [sélecteur]  Activer une clé API ou un compte ChatGPT (id, libellé, numéro)
  2code auth logout [provider] [sélecteur]  Supprimer une clé ou un compte stocké localement
  2code connect [provider]      Alias de auth login
  2code tui                     Lancer explicitement la TUI OpenTUI/Solid
  2code --version               Afficher la version
  2code --help                  Afficher cette aide

${pc.bold("Options principales")}
  -p, --prompt <texte>   Prompt en mode run (alternative à l'argument positionnel)
  --provider <id>        gemini | groq | opencode | openai | chatgpt | openrouter | deepseek | ollama | custom
  --model <id>           Modèle à utiliser
  --base-url <url>       Endpoint OpenAI-compatible personnalisé
  --auto                 Approuver automatiquement les outils mutatifs (écriture, édition, bash)
  --readonly             Refuser les outils mutatifs et désactiver /undo
  --ask                  Demander confirmation (défaut)
  --session <id>         Reprendre une session existante (run / mini / tui)
  --workspace <dir>      Workspace de travail (défaut : dossier courant)
  --title <texte>        Titre initial de la session
  --verbose              Afficher la réflexion, les sorties complètes et les détails
  --json                 Émettre les événements JSON en mode run
  --max-steps <n>        Nombre maximum d'étapes de l'agent
  --server <url>         Utiliser un serveur 2code déjà démarré
  --password <mdp>       Mot de passe pour un serveur protégé
  --key-stdin            Lire la clé API depuis stdin (auth login uniquement)
  --label <nom>          Libellé de la clé ou du compte ChatGPT (suffixe automatique si déjà pris)
  --add                  Ajouter un compte ChatGPT supplémentaire (sans réutiliser le compte actif)
  --help, -h             Aide
  --version, -v          Version

${pc.bold("Commandes interactives")}
  /help  /options  /connect  /new  /sessions  /session <id>  /model [provider/model]  /tokens
  /auto  /readonly  /ask  /permissions  /undo  /compact  /title <texte>  /id  /abort  /exit

${pc.bold("Raccourcis TUI")}
  Ctrl+P  Menu des commandes (ou /options)       Ctrl+N  Nouvelle session
  Ctrl+O  Reprendre une session                  Ctrl+C  Annuler / quitter
  Ctrl+Q  Quitter                                Échap   Fermer un menu
`)
}

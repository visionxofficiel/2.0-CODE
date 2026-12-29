import fs from "node:fs"
import path from "node:path"
import { Context, Effect, Layer } from "effect"
import { z } from "zod"
import type { SessionInfo, Todo, ToolCall } from "@twocode/schema"
import { TodoSchema } from "@twocode/schema"
import { Bus } from "./bus"
import { Database, type DatabaseService } from "./database"
import { globalDir } from "./config"
import { Permission } from "./permission"
import type { ProviderToolDef } from "./provider"
import { computerUsePermissionTitle, modernTools } from "./modern-tools"
import { ToolError } from "./tool-runtime"
import type { ToolContext, ToolDefinition, ToolExecutionResult, ToolRawResult } from "./tool-runtime"

export { ToolError } from "./tool-runtime"
export type { ToolContext, ToolExecutionResult, ToolRawResult } from "./tool-runtime"

export interface ToolboxService {
  definitions(): ProviderToolDef[]
  execute(call: ToolCall, ctx: ToolContext): Effect.Effect<ToolExecutionResult>
}

export class Toolbox extends Context.Service<Toolbox, ToolboxService>()("@twocode/Toolbox") {}

const MAX_OUTPUT = 30_000

function clip(text: string, max = MAX_OUTPUT): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n… [sortie tronquée : ${text.length - max} caractères masqués]`
}

function displayRel(rel: string): string {
  return rel.split(path.sep).join("/") || "."
}

function realpathOr(target: string): string {
  try {
    return fs.realpathSync.native(target)
  } catch {
    return target
  }
}

function resolveSafe(workspace: string, rawPath: string): { abs: string; rel: string } {
  const root = path.resolve(workspace)
  const abs = path.resolve(root, rawPath)
  const rel = path.relative(root, abs)
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ToolError(`Chemin refusé (hors du workspace) : ${rawPath}`)
  }
  const rootReal = realpathOr(root)
  let probe = abs
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  const probeReal = realpathOr(probe)
  const realRel = path.relative(rootReal, probeReal)
  if (probeReal !== rootReal && (realRel.startsWith("..") || path.isAbsolute(realRel))) {
    throw new ToolError(`Chemin refusé (lien symbolique hors du workspace) : ${rawPath}`)
  }
  return { abs, rel }
}

function resolveDir(workspace: string, rawPath?: string): { abs: string; rel: string } {
  const { abs, rel } = resolveSafe(workspace, rawPath && rawPath.length > 0 ? rawPath : ".")
  if (!fs.existsSync(abs)) throw new ToolError(`Dossier introuvable : ${displayRel(rel)}`)
  if (!fs.statSync(abs).isDirectory()) throw new ToolError(`Ce n'est pas un dossier : ${displayRel(rel)}`)
  return { abs, rel }
}

function formatArgsError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length ? issue.path.join(".") : "arguments"}: ${issue.message}`)
    .join("; ")
}

function parseWith<T>(schema: z.ZodType<T>, args: unknown): T {
  const parsed = schema.safeParse(args)
  if (!parsed.success) throw new ToolError(`Arguments invalides : ${formatArgsError(parsed.error)}`)
  return parsed.data
}

function readTextFile(abs: string, relLabel: string): string {
  if (!fs.existsSync(abs)) throw new ToolError(`Fichier introuvable : ${relLabel}`)
  const stat = fs.statSync(abs)
  if (stat.isDirectory()) throw new ToolError(`Est un dossier, pas un fichier : ${relLabel}`)
  const buffer = fs.readFileSync(abs)
  if (buffer.subarray(0, 8192).includes(0)) throw new ToolError(`Fichier binaire non lisible comme texte : ${relLabel}`)
  return buffer.toString("utf8")
}

function saveCheckpoint(db: DatabaseService, ctx: ToolContext, abs: string, rel: string): void {
  const existed = fs.existsSync(abs)
  let backupPath: string | null = null
  if (existed) {
    if (!fs.statSync(abs).isFile()) throw new ToolError(`La cible n'est pas un fichier : ${displayRel(rel)}`)
    const backupDir = path.join(globalDir(), "checkpoints", ctx.session.id)
    fs.mkdirSync(backupDir, { recursive: true })
    backupPath = path.join(backupDir, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.bak`)
    fs.copyFileSync(abs, backupPath)
  }
  db.addCheckpoint({
    sessionId: ctx.session.id,
    path: rel,
    existed,
    backupPath,
  })
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0
  let count = 0
  let index = 0
  while ((index = haystack.indexOf(needle, index)) !== -1) {
    count++
    index += needle.length
  }
  return count
}

function walkFiles(root: string, baseRel = ""): string[] {
  const out: string[] = []
  const skip = new Set(["node_modules", ".git", "dist", "build", ".next", "__pycache__", ".cache", "coverage"])
  const stack: string[] = [root]
  while (stack.length > 0) {
    const dir = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (skip.has(entry.name)) continue
        stack.push(full)
      } else if (entry.isFile()) {
        out.push(full)
      }
    }
  }
  return out
}

function normalizeTodos(raw: { content: string; status?: Todo["status"] }[]): Todo[] {
  return raw.map((item, index) => ({
    id: index + 1,
    content: item.content.trim(),
    status: item.status ?? "pending",
  }))
}

const readFileSchema = z.object({
  path: z.string().min(1),
  offset: z.number().int().positive().optional(),
  limit: z.number().int().positive().optional(),
})

const writeFileSchema = z.object({
  path: z.string().min(1),
  content: z.string(),
})

const editFileSchema = z.object({
  path: z.string().min(1),
  old_string: z.string().min(1),
  new_string: z.string(),
  replace_all: z.boolean().optional(),
})

const listDirSchema = z.object({
  path: z.string().optional(),
})

const globSchema = z.object({
  pattern: z.string().min(1),
  path: z.string().optional(),
})

const grepSchema = z.object({
  pattern: z.string().min(1),
  path: z.string().optional(),
  include: z.string().optional(),
})

const bashSchema = z.object({
  command: z.string().min(1),
  timeout: z.number().int().min(1000).max(600_000).optional(),
  workdir: z.string().optional(),
})

const updatePlanSchema = z.object({
  todos: z
    .array(
      z.object({
        content: z.string().min(1),
        status: z.enum(["pending", "in_progress", "completed", "cancelled"]).optional(),
      }),
    )
    .min(1)
    .max(50),
})

const webfetchSchema = z.object({
  url: z.string().url(),
  format: z.enum(["text", "markdown", "html"]).optional(),
})

const TOOLS: ToolDefinition[] = [
  {
    name: "read_file",
    description:
      "Lire un fichier texte du workspace. Retourne le contenu avec numéros de ligne. Utiliser offset/limit pour de gros fichiers.",
    mutating: false,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Chemin relatif du fichier dans le workspace" },
        offset: { type: "integer", description: "Première ligne à lire (1-indexée)" },
        limit: { type: "integer", description: "Nombre maximum de lignes (défaut 2000)" },
      },
      required: ["path"],
    },
    schema: readFileSchema,
    run(args, ctx) {
      const a = parseWith(readFileSchema, args)
      const { abs, rel } = resolveSafe(ctx.session.workspace, a.path)
      const text = readTextFile(abs, displayRel(rel))
      const lines = text.split(/\r?\n/)
      if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop()
      const offset = a.offset ?? 1
      const limit = Math.min(a.limit ?? 2000, 2000)
      const slice = lines.slice(offset - 1, offset - 1 + limit)
      if (slice.length === 0) {
        return { title: displayRel(rel), output: `(aucune ligne à partir de la ligne ${offset})` }
      }
      const numbered = slice.map((line, i) => `${offset + i}| ${line}`).join("\n")
      const suffix =
        offset - 1 + slice.length < lines.length
          ? `\n… (${lines.length - (offset - 1 + slice.length)} lignes supplémentaires ; utilisez offset/limit)`
          : ""
      return { title: displayRel(rel), output: numbered + suffix }
    },
  },
  {
    name: "write_file",
    description: "Créer ou remplacer entièrement un fichier texte dans le workspace. Crée les dossiers parents si besoin.",
    mutating: true,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Chemin relatif du fichier" },
        content: { type: "string", description: "Contenu complet à écrire" },
      },
      required: ["path", "content"],
    },
    schema: writeFileSchema,
    run(args, ctx, db) {
      const a = parseWith(writeFileSchema, args)
      const { abs, rel } = resolveSafe(ctx.session.workspace, a.path)
      if (abs === path.resolve(ctx.session.workspace)) throw new ToolError("Impossible d'écrire sur la racine du workspace")
      const existed = fs.existsSync(abs)
      saveCheckpoint(db, ctx, abs, rel)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, a.content, "utf8")
      return {
        title: displayRel(rel),
        output: `${existed ? "Fichier remplacé" : "Fichier créé"} : ${displayRel(rel)} (${Buffer.byteLength(a.content, "utf8")} octets)`,
        action: existed ? "edited" : "created",
      }
    },
  },
  {
    name: "edit_file",
    description:
      "Remplacer une chaîne exacte dans un fichier existant. old_string doit être unique sauf si replace_all=true. Échoue si old_string est absent ou ambigu.",
    mutating: true,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Chemin relatif du fichier" },
        old_string: { type: "string", description: "Texte exact à rechercher" },
        new_string: { type: "string", description: "Texte de remplacement" },
        replace_all: { type: "boolean", description: "Remplacer toutes les occurrences" },
      },
      required: ["path", "old_string", "new_string"],
    },
    schema: editFileSchema,
    run(args, ctx, db) {
      const a = parseWith(editFileSchema, args)
      const { abs, rel } = resolveSafe(ctx.session.workspace, a.path)
      const text = readTextFile(abs, displayRel(rel))
      const occurrences = countOccurrences(text, a.old_string)
      if (occurrences === 0) {
        throw new ToolError(`old_string introuvable dans ${displayRel(rel)}. Relisez le fichier et copiez le texte exact.`)
      }
      if (occurrences > 1 && !a.replace_all) {
        throw new ToolError(
          `old_string apparaît ${occurrences} fois dans ${displayRel(rel)}. Ajoutez du contexte pour le rendre unique, ou utilisez replace_all=true.`,
        )
      }
      if (a.old_string === a.new_string) throw new ToolError("old_string et new_string sont identiques : aucune modification.")
      saveCheckpoint(db, ctx, abs, rel)
      const updated = a.replace_all
        ? text.split(a.old_string).join(a.new_string)
        : text.replace(a.old_string, () => a.new_string)
      fs.writeFileSync(abs, updated, "utf8")
      const replaced = a.replace_all ? occurrences : 1
      return {
        title: displayRel(rel),
        output: `Fichier modifié : ${displayRel(rel)} (${replaced} remplacement${replaced > 1 ? "s" : ""})`,
        action: "edited",
      }
    },
  },
  {
    name: "list_dir",
    description: "Lister le contenu d'un dossier du workspace (dossiers puis fichiers).",
    mutating: false,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Dossier relatif (défaut : racine du workspace)" },
      },
    },
    schema: listDirSchema,
    run(args, ctx) {
      const a = parseWith(listDirSchema, args)
      const { abs, rel } = resolveDir(ctx.session.workspace, a.path)
      const entries = fs.readdirSync(abs, { withFileTypes: true })
      entries.sort((x, y) => {
        if (x.isDirectory() !== y.isDirectory()) return x.isDirectory() ? -1 : 1
        return x.name.localeCompare(y.name)
      })
      if (entries.length === 0) return { title: displayRel(rel), output: "(dossier vide)" }
      const lines = entries.map((entry) => `${entry.name}${entry.isDirectory() ? "/" : ""}`)
      return { title: displayRel(rel), output: lines.slice(0, 1000).join("\n") }
    },
  },
  {
    name: "glob",
    description: "Trouver des fichiers par motif glob (ex: '**/*.ts', 'src/**/*.py') dans le workspace.",
    mutating: false,
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Motif glob" },
        path: { type: "string", description: "Dossier de base relatif (défaut : racine)" },
      },
      required: ["pattern"],
    },
    schema: globSchema,
    run(args, ctx) {
      const a = parseWith(globSchema, args)
      const base = resolveDir(ctx.session.workspace, a.path)
      let glob: Bun.Glob
      try {
        glob = new Bun.Glob(a.pattern)
      } catch (error) {
        throw new ToolError(`Motif glob invalide : ${error instanceof Error ? error.message : String(error)}`)
      }
      const root = path.resolve(ctx.session.workspace)
      const results: string[] = []
      for (const match of glob.scanSync({ cwd: base.abs, onlyFiles: true })) {
        const full = path.resolve(base.abs, match)
        const relFromRoot = path.relative(root, full)
        const relFromBase = path.relative(base.abs, full)
        if (relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) continue
        const rel = path.relative(root, full)
        if (relFromRoot.includes(`${path.sep}node_modules${path.sep}`) || relFromRoot.startsWith(`node_modules${path.sep}`)) continue
        results.push(displayRel(rel))
        if (results.length >= 300) break
      }
      results.sort()
      if (results.length === 0) return { title: a.pattern, output: "(aucun fichier trouvé)" }
      const suffix = results.length >= 300 ? "\n… (limité à 300 résultats)" : ""
      return { title: a.pattern, output: results.join("\n") + suffix }
    },
  },
  {
    name: "grep",
    description: "Rechercher une expression régulière dans les fichiers texte du workspace. Retourne fichier:ligne:contenu.",
    mutating: false,
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Expression régulière (JavaScript)" },
        path: { type: "string", description: "Fichier ou dossier relatif (défaut : racine)" },
        include: { type: "string", description: "Filtre glob sur les noms de fichiers (ex: '*.ts')" },
      },
      required: ["pattern"],
    },
    schema: grepSchema,
    run(args, ctx) {
      const a = parseWith(grepSchema, args)
      let regex: RegExp
      try {
        regex = new RegExp(a.pattern)
      } catch (error) {
        throw new ToolError(`Expression régulière invalide : ${error instanceof Error ? error.message : String(error)}`)
      }
      const target = resolveSafe(ctx.session.workspace, a.path && a.path.length > 0 ? a.path : ".")
      if (!fs.existsSync(target.abs)) throw new ToolError(`Chemin introuvable : ${a.path ?? "."}`)
      let matcher: Bun.Glob | undefined
      if (a.include) {
        try {
          matcher = new Bun.Glob(a.include)
        } catch {
          throw new ToolError(`Filtre include invalide : ${a.include}`)
        }
      }
      const root = path.resolve(ctx.session.workspace)
      const files = fs.statSync(target.abs).isDirectory() ? walkFiles(target.abs) : [target.abs]
      const matches: string[] = []
      for (const file of files) {
        const rel = path.relative(root, file)
        if (rel.startsWith("..") || path.isAbsolute(rel)) continue
        if (matcher && !matcher.match(path.basename(file)) && !matcher.match(file)) continue
        let stat: fs.Stats
        try {
          stat = fs.statSync(file)
        } catch {
          continue
        }
        if (stat.size > 1_000_000) continue
        let buffer: Buffer
        try {
          buffer = fs.readFileSync(file)
        } catch {
          continue
        }
        if (buffer.subarray(0, 4096).includes(0)) continue
        const lines = buffer.toString("utf8").split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
          if (!regex.test(lines[i])) continue
          matches.push(`${displayRel(rel)}:${i + 1}: ${lines[i].trim().slice(0, 300)}`)
          if (matches.length >= 200) break
        }
        if (matches.length >= 200) break
      }
      if (matches.length === 0) return { title: a.pattern, output: "(aucune correspondance)" }
      const suffix = matches.length >= 200 ? "\n… (limité à 200 correspondances)" : ""
      return { title: a.pattern, output: matches.join("\n") + suffix }
    },
  },
  {
    name: "bash",
    description:
      "Exécuter une commande shell dans le workspace (cmd.exe sous Windows, sh ailleurs). Retourne code de sortie, stdout et stderr. Utiliser pour tests, builds, git, scripts.",
    mutating: true,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Commande shell à exécuter" },
        timeout: { type: "integer", description: "Délai maximal en millisecondes (1000-600000, défaut 300000)" },
        workdir: { type: "string", description: "Dossier d'exécution relatif au workspace" },
      },
      required: ["command"],
    },
    schema: bashSchema,
    async run(args, ctx) {
      const a = parseWith(bashSchema, args)
      const cwd = a.workdir ? resolveDir(ctx.session.workspace, a.workdir).abs : path.resolve(ctx.session.workspace)
      if (ctx.signal?.aborted) throw new ToolError("Commande annulée avant exécution.")
      const timeoutMs = a.timeout ?? 300_000
      const controller = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMs)
      const onAbort = () => controller.abort()
      ctx.signal?.addEventListener("abort", onAbort, { once: true })
      const shellArgs =
        process.platform === "win32"
          ? ["cmd.exe", "/d", "/s", "/c", a.command]
          : ["/bin/sh", "-c", a.command]
      const proc = Bun.spawn({
        cmd: shellArgs,
        cwd,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: process.env,
      })
      const onKill = () => {
        try {
          proc.kill()
        } catch {
          // Process already exited.
        }
      }
      controller.signal.addEventListener("abort", onKill, { once: true })
      try {
        const [stdout, stderr, exitCode] = await Promise.all([
          new Response(proc.stdout as ReadableStream<Uint8Array>).text(),
          new Response(proc.stderr as ReadableStream<Uint8Array>).text(),
          proc.exited,
        ])
        const parts: string[] = [`exit_code: ${exitCode}`]
        if (stdout.trim()) parts.push(`stdout:\n${clip(stdout.trimEnd())}`)
        if (stderr.trim()) parts.push(`stderr:\n${clip(stderr.trimEnd())}`)
        if (!stdout.trim() && !stderr.trim()) parts.push("(aucune sortie)")
        return {
          title: a.command.slice(0, 80),
          output: parts.join("\n"),
          isError: exitCode !== 0,
        }
      } catch (error) {
        if (timedOut) {
          return {
            title: a.command.slice(0, 80),
            output: `Commande interrompue après ${timeoutMs} ms (timeout).`,
            isError: true,
          }
        }
        if (ctx.signal?.aborted) {
          return { title: a.command.slice(0, 80), output: "Commande annulée par l'utilisateur.", isError: true }
        }
        throw new ToolError(`Échec de la commande : ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        clearTimeout(timer)
        ctx.signal?.removeEventListener("abort", onAbort)
        controller.signal.removeEventListener("abort", onKill)
      }
    },
  },
  {
    name: "update_plan",
    description:
      "Mettre à jour le plan de travail de la session (liste de tâches avec statut pending/in_progress/completed/cancelled). À utiliser pour les tâches complexes ou multi-étapes.",
    mutating: false,
    parameters: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          items: {
            type: "object",
            properties: {
              content: { type: "string" },
              status: { type: "string", enum: ["pending", "in_progress", "completed", "cancelled"] },
            },
            required: ["content"],
          },
        },
      },
      required: ["todos"],
    },
    schema: updatePlanSchema,
    run(args, ctx, db) {
      const a = parseWith(updatePlanSchema, args)
      const todos = normalizeTodos(a.todos)
      for (const todo of todos) TodoSchema.parse(todo)
      const updated = db.updateSession(ctx.session.id, { todos })
      ctx.session.todos = todos
      if (updated) ctx.session.updatedAt = updated.updatedAt
      const output = todos
        .map((todo) => {
          const mark =
            todo.status === "completed" ? "[x]" : todo.status === "in_progress" ? "[~]" : todo.status === "cancelled" ? "[-]" : "[ ]"
          return `${todo.id}. ${mark} ${todo.content}`
        })
        .join("\n")
      return { title: `${todos.length} tâche(s)`, output }
    },
  },
  {
    name: "webfetch",
    description: "Récupérer le contenu texte d'une URL HTTP/HTTPS publique (documentation, page web). Retourne le corps brut tronqué.",
    mutating: false,
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "URL http(s) à récupérer" },
        format: { type: "string", enum: ["text", "markdown", "html"], description: "Format demandé (informatif)" },
      },
      required: ["url"],
    },
    schema: webfetchSchema,
    async run(args, ctx) {
      const a = parseWith(webfetchSchema, args)
      let parsed: URL
      try {
        parsed = new URL(a.url)
      } catch {
        throw new ToolError(`URL invalide : ${a.url}`)
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new ToolError("Seules les URL http et https sont autorisées.")
      }
      const signal = ctx.signal
        ? AbortSignal.any([ctx.signal, AbortSignal.timeout(60_000)])
        : AbortSignal.timeout(60_000)
      let response: Response
      try {
        response = await fetch(parsed.toString(), {
          signal,
          headers: { "User-Agent": "2code/0.1 (+terminal coding agent)", Accept: "text/html,application/xhtml+xml,text/plain,*/*" },
        })
      } catch (error) {
        throw new ToolError(`Échec du téléchargement : ${error instanceof Error ? error.message : String(error)}`)
      }
      const text = await response.text().catch(() => "")
      const body = clip(text, 50_000)
      return {
        title: `${response.status} ${parsed.hostname}`,
        output: `HTTP ${response.status}\nURL: ${parsed.toString()}\n\n${body || "(corps vide)"}`,
        isError: !response.ok,
      }
    },
  },
  ...modernTools,
]

function toToolMap(): Map<string, ToolDefinition> {
  return new Map(TOOLS.map((tool) => [tool.name, tool]))
}

export const layer: Layer.Layer<Toolbox, never, Bus | Database | Permission> = Layer.effect(
  Toolbox,
  Effect.gen(function* () {
    const bus = yield* Bus
    const db = yield* Database
    const permission = yield* Permission
    const tools = toToolMap()

    const definitions = (): ProviderToolDef[] =>
      TOOLS.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }))

    const execute = (call: ToolCall, ctx: ToolContext): Effect.Effect<ToolExecutionResult> =>
      Effect.gen(function* () {
        const name = call.function.name
        const tool = tools.get(name)
        let rawArgs: unknown = {}
        let argsError: string | undefined
        try {
          const raw = call.function.arguments?.trim() || "{}"
          rawArgs = JSON.parse(raw)
          if (rawArgs === null || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
            argsError = "les arguments doivent être un objet JSON"
            rawArgs = {}
          }
        } catch (error) {
          argsError = `JSON invalide (${error instanceof Error ? error.message : String(error)})`
          rawArgs = {}
        }
        const inputForEvent =
          rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
            ? (rawArgs as Record<string, unknown>)
            : {}

        yield* bus.publish({
          type: "tool.started",
          properties: {
            sessionID: ctx.session.id,
            messageID: ctx.messageID,
            toolCallID: call.id,
            tool: name,
            input: inputForEvent,
          },
        })

        const finish = (result: ToolRawResult): ToolExecutionResult => ({
          ...result,
          isError: result.isError === true,
        })

        if (argsError) {
          const result = finish({ title: name, output: `Arguments invalides pour ${name} : ${argsError}`, isError: true })
          yield* bus.publish({
            type: "tool.completed",
            properties: {
              sessionID: ctx.session.id,
              messageID: ctx.messageID,
              toolCallID: call.id,
              tool: name,
              output: result.output,
              isError: true,
              title: result.title,
            },
          })
          return result
        }

        if (!tool) {
          const result = finish({
            title: name,
            output: `Outil inconnu : ${name}. Outils disponibles : ${[...tools.keys()].join(", ")}.`,
            isError: true,
          })
          yield* bus.publish({
            type: "tool.completed",
            properties: {
              sessionID: ctx.session.id,
              messageID: ctx.messageID,
              toolCallID: call.id,
              tool: name,
              output: result.output,
              isError: true,
              title: result.title,
            },
          })
          return result
        }

        if (tool.mutating) {
          if (ctx.session.permissionMode === "readonly") {
            const result = finish({
              title: tool.name,
              output: "Permission refusée : la session est en mode lecture seule (readonly).",
              isError: true,
            })
            yield* bus.publish({
              type: "tool.completed",
              properties: {
                sessionID: ctx.session.id,
                messageID: ctx.messageID,
                toolCallID: call.id,
                tool: name,
                output: result.output,
                isError: true,
                title: result.title,
              },
            })
            return result
          }
          if (ctx.session.permissionMode === "ask") {
            let title = tool.name
            let message = `Autoriser ${tool.name} ?`
            if (tool.name === "bash") {
              title = "Exécuter une commande"
              message = `Commande : ${String(inputForEvent.command ?? "").slice(0, 500)}`
            } else if (tool.name === "write_file") {
              title = "Écrire un fichier"
              message = `Écrire ${String(inputForEvent.path ?? "")}`
            } else if (tool.name === "edit_file") {
              title = "Modifier un fichier"
              message = `Modifier ${String(inputForEvent.path ?? "")}`
            } else if (tool.name === "video_edit") {
              title = "Éditer une vidéo"
              message = `Action vidéo « ${String(inputForEvent.action ?? "")} » → ${String(inputForEvent.output ?? "")}`
            } else if (tool.name === "image_generate") {
              title = "Générer une image"
              message = `Générer ${String(inputForEvent.output ?? "")} (${String(inputForEvent.model ?? "gpt-image-1")}) : ${String(inputForEvent.prompt ?? "").slice(0, 220)}`
            } else if (tool.name === "computer_use") {
              title = computerUsePermissionTitle(inputForEvent)
              const action = String(inputForEvent.action ?? "")
              const detail =
                action === "click" ? ` (${String(inputForEvent.x ?? "?")}, ${String(inputForEvent.y ?? "?")})`
                  : action === "open_app" ? ` : ${String(inputForEvent.app ?? "")}`
                    : action === "focus_window" ? ` : ${String(inputForEvent.title ?? "")}`
                      : action === "press_key" ? ` : ${String(inputForEvent.keys ?? "")}`
                        : action === "type_text" ? ` : « ${String(inputForEvent.text ?? "").slice(0, 120)} »`
                          : action === "screenshot" ? ` → ${String(inputForEvent.output ?? "screenshots/…png")}`
                            : action === "wait" ? ` : ${String(inputForEvent.milliseconds ?? 1000)} ms` : ""
              message = `${title}${detail}`
            }
            const reply = yield* permission.ask({
              sessionID: ctx.session.id,
              tool: tool.name,
              title,
              input: inputForEvent,
              message,
            })
            if (reply === "reject") {
              const result = finish({
                title: tool.name,
                output: "Permission refusée par l'utilisateur.",
                isError: true,
              })
              yield* bus.publish({
                type: "tool.completed",
                properties: {
                  sessionID: ctx.session.id,
                  messageID: ctx.messageID,
                  toolCallID: call.id,
                  tool: name,
                  output: result.output,
                  isError: true,
                  title: result.title,
                },
              })
              return result
            }
          }
        }

        const result = yield* Effect.promise(async (): Promise<ToolExecutionResult> => {
          try {
            const raw = await tool.run(rawArgs, ctx, db)
            return { ...raw, isError: raw.isError === true }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            return { title: tool.name, output: message, isError: true }
          }
        })

        yield* bus.publish({
          type: "tool.completed",
          properties: {
            sessionID: ctx.session.id,
            messageID: ctx.messageID,
            toolCallID: call.id,
            tool: name,
            output: result.output,
            isError: result.isError,
            title: result.title,
          },
        })

        if (!result.isError && (name === "write_file" || name === "edit_file")) {
          const rel = String(inputForEvent.path ?? "")
          if (rel) {
            yield* bus.publish({
              type: "file.edited",
              properties: {
                sessionID: ctx.session.id,
                path: rel,
                action: result.action ?? (name === "edit_file" ? "edited" : "created"),
              },
            })
          }
        }

        if (!result.isError && name === "update_plan") {
          yield* bus.publish({
            type: "todo.updated",
            properties: { sessionID: ctx.session.id, todos: ctx.session.todos },
          })
        }

        return result
      })

    return { definitions, execute }
  }),
)

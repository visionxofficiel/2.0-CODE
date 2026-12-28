import fs from "node:fs"
import path from "node:path"

export interface CustomCommand {
  /** Nom normalisé (minuscules), sans le slash initial. */
  name: string
  description: string
  template: string
  source: "workspace" | "global"
  file: string
}

const MAX_FILE_BYTES = 64 * 1024
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i

function parseFrontmatter(text: string): { description: string; body: string } {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n")
  if (!normalized.startsWith("---\n")) return { description: "", body: normalized }
  const end = normalized.indexOf("\n---", 4)
  if (end < 0) return { description: "", body: normalized }
  const header = normalized.slice(4, end)
  const afterHeader = normalized.slice(end + 4).replace(/^\n/, "")
  let description = ""
  for (const line of header.split("\n")) {
    const match = /^\s*description\s*:\s*(.*)$/i.exec(line)
    if (!match) continue
    let value = match[1]?.trim() ?? ""
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    description = value
    break
  }
  return { description, body: afterHeader }
}

export function parseCustomCommandFile(
  fileName: string,
  source: "workspace" | "global",
  file: string,
): CustomCommand | undefined {
  const base = fileName.replace(/\\/g, "/").split("/").pop() ?? ""
  if (!/\.md$/i.test(base)) return undefined
  const name = base.slice(0, -3).trim().toLowerCase()
  if (!NAME_PATTERN.test(name)) return undefined
  let text: string
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined
    text = fs.readFileSync(file, "utf8")
  } catch {
    return undefined
  }
  const { description, body } = parseFrontmatter(text)
  const template = body.trim()
  if (!template) return undefined
  return { name, description, template, source, file }
}

function readDirectory(directory: string, source: "workspace" | "global"): CustomCommand[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const commands: CustomCommand[] = []
  for (const entry of entries) {
    const fileName = entry.name
    if (!entry.isFile() && !entry.isSymbolicLink()) continue
    const command = parseCustomCommandFile(fileName, source, path.join(directory, fileName))
    if (command) commands.push(command)
  }
  return commands.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Charge les commandes personnalisées Markdown depuis :
 *   <workspace>/.2code/commands/*.md (prioritaires)
 *   <globalDirectory>/commands/*.md
 * Une commande de workspace remplace une commande globale du même nom.
 */
export function loadCustomCommands(workspace: string, globalDirectory: string): CustomCommand[] {
  const byName = new Map<string, CustomCommand>()
  for (const command of readDirectory(path.join(path.resolve(globalDirectory), "commands"), "global")) {
    byName.set(command.name, command)
  }
  for (const command of readDirectory(path.join(path.resolve(workspace), ".2code", "commands"), "workspace")) {
    byName.set(command.name, command)
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Remplace $ARGUMENTS et $1..$9 dans le gabarit. Sans placeholder et avec des
 * arguments, ceux-ci sont ajoutés à la fin. Les remplacements sont littéraux
 * (pas d'interprétation de `$&`, `$1` dans les arguments).
 */
export function expandCustomCommand(command: Pick<CustomCommand, "template">, rawArguments: string): string {
  const args = rawArguments.trim()
  const positional = args ? args.split(/\s+/) : []
  const hasPlaceholder = /\$ARGUMENTS\b|\$[1-9]\b/.test(command.template)
  let result = command.template.replace(/\$ARGUMENTS\b|\$([1-9])\b/g, (_match, index: string | undefined) => {
    if (!index) return args
    return positional[Number(index) - 1] ?? ""
  })
  if (!hasPlaceholder && args) result = `${result}\n\n${args}`
  return result.trim()
}

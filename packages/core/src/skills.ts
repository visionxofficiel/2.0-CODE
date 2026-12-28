import fs from "node:fs"
import path from "node:path"

export interface SkillInfo {
  name: string
  description: string
  /** Chemin absolu du fichier SKILL.md, que l'agent peut lire avec read_file. */
  file: string
  source: "workspace" | "global"
}

const MAX_SKILL_FILE_BYTES = 128 * 1024
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/

function parseSkillFrontmatter(text: string): { name?: string; description?: string; body: string } {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n")
  if (!normalized.startsWith("---\n")) return { body: normalized }
  const end = normalized.indexOf("\n---", 4)
  if (end < 0) return { body: normalized }
  const header = normalized.slice(4, end)
  const body = normalized.slice(end + 4).replace(/^\n/, "")
  let name: string | undefined
  let description: string | undefined
  for (const line of header.split("\n")) {
    const nameMatch = /^\s*name\s*:\s*(.*)$/i.exec(line)
    if (nameMatch) {
      name = (nameMatch[1] ?? "").trim().replace(/^["']|["']$/g, "")
      continue
    }
    const descriptionMatch = /^\s*description\s*:\s*(.*)$/i.exec(line)
    if (descriptionMatch) {
      description = (descriptionMatch[1] ?? "").trim().replace(/^["']|["']$/g, "")
    }
  }
  return { name, description, body }
}

function readSkill(directory: string, directoryName: string, source: "workspace" | "global"): SkillInfo | undefined {
  const file = path.join(directory, "SKILL.md")
  let stat: fs.Stats
  try {
    stat = fs.statSync(file)
  } catch {
    return undefined
  }
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SKILL_FILE_BYTES) return undefined
  let raw: string
  try {
    raw = fs.readFileSync(file, "utf8")
  } catch {
    return undefined
  }
  const parsed = parseSkillFrontmatter(raw)
  const declared = parsed.name?.trim().toLowerCase()
  const fromDirectory = directoryName.trim().toLowerCase()
  const name = declared && NAME_PATTERN.test(declared) ? declared : fromDirectory
  if (!NAME_PATTERN.test(name)) return undefined
  if (!parsed.body.trim()) return undefined
  const description = (parsed.description ?? "").trim().slice(0, 400)
  return { name, description, file, source }
}

function scanSkills(root: string, source: "workspace" | "global"): SkillInfo[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const skills: SkillInfo[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const skill = readSkill(path.join(root, entry.name), entry.name, source)
    if (skill) skills.push(skill)
  }
  return skills
}

/**
 * Charge les compétences locales :
 *   <workspace>/.2code/skills/<nom>/SKILL.md (prioritaires)
 *   <globalDirectory>/skills/<nom>/SKILL.md
 * Seul le catalogue (nom + description + chemin) est injecté dans le prompt ;
 * l'agent lit le SKILL.md au besoin, ce qui évite de gonfler le contexte.
 */
export function loadSkills(workspace: string, globalDirectory: string): SkillInfo[] {
  const byName = new Map<string, SkillInfo>()
  for (const skill of scanSkills(path.join(path.resolve(globalDirectory), "skills"), "global")) {
    byName.set(skill.name, skill)
  }
  for (const skill of scanSkills(path.join(path.resolve(workspace), ".2code", "skills"), "workspace")) {
    byName.set(skill.name, skill)
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function buildSkillsPrompt(skills: SkillInfo[], maxChars = 8_000): string {
  if (skills.length === 0) return ""
  const lines: string[] = [
    "Compétences locales disponibles (catalogue seulement). Si une compétence correspond à la demande, lis son fichier SKILL.md avec read_file avant d'appliquer ses instructions :",
  ]
  for (const skill of skills) {
    const description = skill.description || "(sans description)"
    const line = `- ${skill.name} : ${description} — ${skill.file}`
    if (lines.join("\n").length + line.length + 1 > maxChars) break
    lines.push(line)
  }
  return lines.length > 1 ? lines.join("\n") : ""
}

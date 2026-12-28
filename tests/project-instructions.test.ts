import { afterEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { findWorkspaceAgentsFile, loadProjectInstructions } from "../packages/core/src/project-rules"
import {
  expandCustomCommand,
  loadCustomCommands,
  parseCustomCommandFile,
} from "../packages/core/src/custom-commands"

const tempDirs: string[] = []
function tempDir(prefix: string): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(directory)
  return directory
}
afterEach(() => {
  for (const directory of tempDirs.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

test("loads AGENTS.md from parent directory and global instructions", () => {
  const root = tempDir("2code-rules-")
  const project = path.join(root, "project")
  const nested = path.join(project, "packages", "app")
  const global = path.join(root, "global")
  fs.mkdirSync(nested, { recursive: true })
  fs.mkdirSync(global, { recursive: true })
  fs.writeFileSync(path.join(project, "AGENTS.md"), "Règle projet : écrire des tests.")
  fs.writeFileSync(path.join(global, "AGENTS.md"), "Règle globale : répondre en français.")

  expect(findWorkspaceAgentsFile(nested)).toBe(path.join(project, "AGENTS.md"))
  const loaded = loadProjectInstructions(nested, global)
  expect(loaded.files).toEqual([path.join(project, "AGENTS.md"), path.join(global, "AGENTS.md")])
  expect(loaded.content).toContain("Règle projet : écrire des tests.")
  expect(loaded.content).toContain("Règle globale : répondre en français.")
  expect(loaded.truncated).toBe(false)
})

test("deduplicates the same instruction file and ignores empty or missing files", () => {
  const root = tempDir("2code-rules-")
  const project = path.join(root, "project")
  fs.mkdirSync(path.join(project, ".2code"), { recursive: true })
  fs.writeFileSync(path.join(project, "AGENTS.md"), "   ")
  const loaded = loadProjectInstructions(project, project)
  expect(loaded.files).toEqual([])
  expect(loaded.content).toBe("")
})

test("bounds instruction file size and marks truncation", () => {
  const root = tempDir("2code-rules-")
  const workspace = path.join(root, "workspace")
  const global = path.join(root, "global")
  fs.mkdirSync(workspace, { recursive: true })
  fs.mkdirSync(global, { recursive: true })
  fs.writeFileSync(path.join(workspace, "AGENTS.md"), "A".repeat(80 * 1024))
  const loaded = loadProjectInstructions(workspace, global)
  expect(loaded.files).toHaveLength(1)
  expect(loaded.truncated).toBe(true)
  expect(Buffer.byteLength(loaded.content, "utf8")).toBeLessThan(70 * 1024)
})

test("loads custom Markdown commands and lets workspace override global", () => {
  const root = tempDir("2code-commands-")
  const workspace = path.join(root, "workspace")
  const global = path.join(root, "global")
  fs.mkdirSync(path.join(workspace, ".2code", "commands"), { recursive: true })
  fs.mkdirSync(path.join(global, "commands"), { recursive: true })
  fs.writeFileSync(
    path.join(global, "commands", "review.md"),
    "---\ndescription: Revue globale\n---\nGlobal $ARGUMENTS",
  )
  fs.writeFileSync(
    path.join(workspace, ".2code", "commands", "review.md"),
    "---\ndescription: Revue locale\n---\nLocale $ARGUMENTS",
  )
  fs.writeFileSync(
    path.join(workspace, ".2code", "commands", "explain.md"),
    "Explique $1 avec le niveau $2.",
  )
  fs.writeFileSync(path.join(workspace, ".2code", "commands", "ignored.txt"), "pas une commande")

  const commands = loadCustomCommands(workspace, global)
  expect(commands.map((command) => command.name)).toEqual(["explain", "review"])
  const review = commands.find((command) => command.name === "review")
  expect(review?.description).toBe("Revue locale")
  expect(review?.source).toBe("workspace")
  expect(commands.some((command) => command.source === "global")).toBe(false)

  const explain = commands.find((command) => command.name === "explain")!
  expect(expandCustomCommand(explain, "fichier.ts 3")).toBe("Explique fichier.ts avec le niveau 3.")
  expect(expandCustomCommand(review!, "src/a.ts $& littéral")).toBe("Locale src/a.ts $& littéral")
})

test("custom command templates append arguments when no placeholder is present", () => {
  expect(expandCustomCommand({ template: "Fais une revue." }, "src/index.ts")).toBe(
    "Fais une revue.\n\nsrc/index.ts",
  )
  expect(expandCustomCommand({ template: "Fais une revue." }, "  ")).toBe("Fais une revue.")
  expect(parseCustomCommandFile("bad name.md", "workspace", "x")).toBeUndefined()
})

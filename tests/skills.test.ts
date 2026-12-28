import { afterEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { buildSkillsPrompt, loadSkills } from "../packages/core/src/skills"

const tempDirs: string[] = []
afterEach(() => {
  for (const directory of tempDirs.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

function tempDir(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "2code-skills-"))
  tempDirs.push(directory)
  return directory
}

function writeSkill(root: string, dirName: string, content: string) {
  const directory = path.join(root, dirName)
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path.join(directory, "SKILL.md"), content)
}

test("loads skills from workspace and global directories with workspace priority", () => {
  const root = tempDir()
  const workspace = path.join(root, "workspace")
  const global = path.join(root, "global")
  writeSkill(path.join(global, "skills"), "review", "---\nname: review\ndescription: Revue globale\n---\nInstructions globales")
  writeSkill(path.join(workspace, ".2code", "skills"), "review", "---\nname: review\ndescription: Revue locale\n---\nInstructions locales")
  writeSkill(path.join(workspace, ".2code", "skills"), "tests", "---\ndescription: \"Écrire des tests\"\n---\nContenu")
  fs.mkdirSync(path.join(workspace, ".2code", "skills", "vide"), { recursive: true })

  const skills = loadSkills(workspace, global)
  expect(skills.map((skill) => skill.name)).toEqual(["review", "tests"])
  expect(skills.find((skill) => skill.name === "review")).toMatchObject({
    description: "Revue locale",
    source: "workspace",
  })
  const prompt = buildSkillsPrompt(skills)
  expect(prompt).toContain("review : Revue locale")
  expect(prompt).toContain("tests : Écrire des tests")
  expect(prompt).toContain("SKILL.md")
  expect(prompt).not.toContain("Instructions locales")
})

test("ignores invalid skill names, empty skills and non-directories", () => {
  const root = tempDir()
  const workspace = path.join(root, "workspace")
  const global = path.join(root, "global")
  const skillsRoot = path.join(workspace, ".2code", "skills")
  fs.mkdirSync(path.join(skillsRoot, "bad name"), { recursive: true })
  fs.writeFileSync(path.join(skillsRoot, "bad name", "SKILL.md"), "---\nname: bad name\n---\nContenu")
  fs.mkdirSync(path.join(skillsRoot, "empty"), { recursive: true })
  fs.writeFileSync(path.join(skillsRoot, "empty", "SKILL.md"), "---\nname: empty\n---\n")
  fs.writeFileSync(path.join(skillsRoot, "file.md"), "pas un dossier")

  expect(loadSkills(workspace, global)).toEqual([])
  expect(buildSkillsPrompt([])).toBe("")
})

test("buildSkillsPrompt respects the character budget", () => {
  const skills = Array.from({ length: 20 }, (_, index) => ({
    name: `skill-${index}`,
    description: "D".repeat(100),
    file: path.join("C:\\tmp", `skill-${index}`, "SKILL.md"),
    source: "workspace" as const,
  }))
  const prompt = buildSkillsPrompt(skills, 600)
  expect(prompt.length).toBeLessThanOrEqual(600)
  expect(prompt).toContain("skill-0")
  expect(prompt).not.toContain("skill-19")
})

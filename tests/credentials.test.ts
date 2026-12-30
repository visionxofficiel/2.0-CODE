import { afterAll, beforeEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const originalHome = process.env.HOME
const originalUserProfile = process.env.USERPROFILE
const originalTwoCodeHome = process.env.TWOCODE_HOME
const testHome = fs.mkdtempSync(path.join(os.tmpdir(), "twocode-credentials-"))
process.env.HOME = testHome
process.env.USERPROFILE = testHome
process.env.TWOCODE_HOME = path.join(testHome, "global")

const credentials = await import("../packages/core/src/credentials.ts")

beforeEach(() => {
  fs.rmSync(process.env.TWOCODE_HOME!, { recursive: true, force: true })
})

afterAll(() => {
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalUserProfile === undefined) delete process.env.USERPROFILE
  else process.env.USERPROFILE = originalUserProfile
  if (originalTwoCodeHome === undefined) delete process.env.TWOCODE_HOME
  else process.env.TWOCODE_HOME = originalTwoCodeHome
  fs.rmSync(testHome, { recursive: true, force: true })
})

test("enregistre, lit, liste et supprime une clé sans exposer les secrets dans la liste", () => {
  credentials.setSavedCredential("openai", "secret-value")
  expect(credentials.getSavedCredential("openai")).toBe("secret-value")
  const listed = credentials.listSavedCredentials()
  expect(listed).toHaveLength(1)
  expect(listed[0]?.provider).toBe("openai")
  expect(typeof listed[0]?.updatedAt).toBe("number")
  expect(JSON.stringify(listed)).not.toContain("secret-value")
  expect(credentials.deleteSavedCredential("openai")).toBe(true)
  expect(credentials.deleteSavedCredential("openai")).toBe(false)
  expect(credentials.getSavedCredential("openai")).toBeUndefined()
})

test("valide les identifiants et clés non vides", () => {
  expect(() => credentials.setSavedCredential(" ", "secret")).toThrow()
  expect(() => credentials.setSavedCredential("openai", " \t")).toThrow()
  expect(() => credentials.getSavedCredential("")).toThrow()
})

test("écrit le fichier avec les permissions privées sous Unix", () => {
  credentials.setSavedCredential("provider", "key")
  const file = path.join(process.env.TWOCODE_HOME!, "credentials.json")
  expect(fs.existsSync(file)).toBe(true)
  if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600)
})

test("conserve plusieurs clés pour un même fournisseur avec libellés et clé active", () => {
  const first = credentials.setSavedCredential("openai", "key-one", { label: "OpenAI" })
  expect(first.label).toBe("OpenAI")
  expect(first.active).toBe(true)
  const second = credentials.setSavedCredential("openai", "key-two", { label: "OpenAI" })
  expect(second.label).toBe("OpenAI 2")
  expect(second.active).toBe(true)
  const third = credentials.setSavedCredential("openai", "key-three", { label: "OpenAI" })
  expect(third.label).toBe("OpenAI 3")

  expect(credentials.getSavedCredential("openai")).toBe("key-three")
  expect(credentials.getSavedCredential("openai", first.id)).toBe("key-one")
  const listed = credentials.listSavedCredentials("openai")
  expect(listed.map((entry) => entry.label)).toEqual(["OpenAI", "OpenAI 2", "OpenAI 3"])
  expect(listed.filter((entry) => entry.active).map((entry) => entry.id)).toEqual([third.id])
  expect(JSON.stringify(listed)).not.toContain("key-")

  expect(credentials.setActiveSavedCredential("openai", first.id).active).toBe(true)
  expect(credentials.getSavedCredential("openai")).toBe("key-one")
  expect(() => credentials.setActiveSavedCredential("openai", "missing")).toThrow()

  const backup = credentials.setSavedCredential("openai", "key-four", { label: "Backup", activate: false })
  expect(backup.label).toBe("Backup")
  expect(backup.active).toBe(false)
  expect(credentials.getSavedCredential("openai")).toBe("key-one")

  const updated = credentials.setSavedCredential("openai", "key-two", { label: "Pro" })
  expect(updated.id).toBe(second.id)
  expect(updated.label).toBe("Pro")
  expect(updated.active).toBe(true)
  expect(credentials.listSavedCredentials("openai")).toHaveLength(4)
  expect(credentials.getSavedCredential("openai")).toBe("key-two")

  expect(credentials.deleteSavedCredential("openai", updated.id)).toBe(true)
  expect(credentials.listSavedCredentials("openai")).toHaveLength(3)
  expect(credentials.getSavedCredential("openai")).toBe("key-four")
  expect(credentials.deleteSavedCredential("openai", "missing")).toBe(false)
  expect(credentials.deleteSavedCredential("openai")).toBe(true)
  expect(credentials.getSavedCredential("openai")).toBeUndefined()
  expect(credentials.listSavedCredentials("openai")).toEqual([])
})

test("départage les clés créées dans la même milliseconde après suppression de l’active", () => {
  const originalNow = Date.now
  Date.now = () => 1_700_000_000_000
  try {
    const first = credentials.setSavedCredential("openai", "tie-one")
    credentials.setSavedCredential("openai", "tie-two", { activate: false })
    credentials.setSavedCredential("openai", "tie-three", { activate: false })
    expect(credentials.deleteSavedCredential("openai", first.id)).toBe(true)
    expect(credentials.getSavedCredential("openai")).toBe("tie-three")
  } finally {
    Date.now = originalNow
  }
})

test("migre l'ancien format mono-clé et continue à numéroter les libellés", () => {
  const file = path.join(process.env.TWOCODE_HOME!, "credentials.json")
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ openai: { apiKey: "legacy-key", updatedAt: 123 } }))
  expect(credentials.getSavedCredential("openai")).toBe("legacy-key")
  const migrated = credentials.listSavedCredentials("openai")
  expect(migrated).toHaveLength(1)
  expect(migrated[0]).toMatchObject({ id: "legacy", provider: "openai", label: "OpenAI", active: true })

  const added = credentials.setSavedCredential("openai", "new-key", { label: "OpenAI" })
  expect(added.label).toBe("OpenAI 2")
  expect(credentials.getSavedCredential("openai")).toBe("new-key")
  expect(credentials.getSavedCredential("openai", "legacy")).toBe("legacy-key")
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
    version: number
    providers: { openai: { activeId: string; entries: Array<{ id: string; label: string; apiKey: string }> } }
  }
  expect(raw.version).toBe(2)
  expect(raw.providers.openai.entries).toHaveLength(2)
  expect(raw.providers.openai.activeId).toBe(added.id)
  expect(JSON.stringify(credentials.listSavedCredentials("openai"))).not.toContain("legacy-key")
})

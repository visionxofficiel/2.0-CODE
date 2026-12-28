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

import { afterEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { openDatabase } from "./database"

const files: string[] = []
afterEach(() => { for (const file of files.splice(0)) fs.rmSync(file, { force: true }) })

test("persists attachments separately from transcript messages", () => {
  const file = path.join(os.tmpdir(), `2code-image-${crypto.randomUUID()}.db`)
  files.push(file)
  const opened = openDatabase(file)
  const session = opened.service.createSession({ title: "test", workspace: ".", provider: "test", model: "test", permissionMode: "ask" })
  const msg = opened.service.appendMessage({ sessionId: session.id, role: "user", content: "inspect" })
  const attachment = { name: "safe.png", mimeType: "image/png" as const, data: "AQID" }
  opened.service.addMessageAttachments(msg.id, [attachment])
  expect(opened.service.getMessages(session.id)[0]?.content).toBe("inspect")
  expect(opened.service.getMessageAttachments(msg.id)).toEqual([attachment])
  opened.close()
})

test("keeps recent user prompts available after reopening the database", () => {
  const file = path.join(os.tmpdir(), `2code-history-${crypto.randomUUID()}.db`)
  files.push(file)
  const first = openDatabase(file)
  const session = first.service.createSession({ title: "history", workspace: path.join(os.tmpdir(), "history-workspace"), provider: "test", model: "test", permissionMode: "ask" })
  first.service.appendMessage({ sessionId: session.id, role: "user", content: "First saved prompt" })
  first.service.appendMessage({ sessionId: session.id, role: "assistant", content: "This must not appear in prompt history" })
  first.service.appendMessage({ sessionId: session.id, role: "user", content: "Second saved prompt" })
  first.close()

  const reopened = openDatabase(file)
  try {
    expect(reopened.service.getRecentPrompts(10, session.workspace).map((item) => item.content)).toEqual([
      "Second saved prompt",
      "First saved prompt",
    ])
    expect(reopened.service.getRecentPrompts(1, path.join(os.tmpdir(), "other-workspace"))).toEqual([])
  } finally {
    reopened.close()
  }
})

import { expect, test } from "bun:test"
import { ApiClient } from "./client"

test("promptStream sends attachments in the message request", async () => {
  const originalFetch = globalThis.fetch
  let requestBody: unknown
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body))
    return new Response(null, { status: 204 })
  }) as typeof fetch
  try {
    const client = new ApiClient("http://localhost")
    const attachments = [{ name: "photo.png", mimeType: "image/png" as const, data: "AQID" }]
    for await (const _event of client.promptStream("ses_test", "inspect", undefined, attachments)) { /* no events */ }
    expect(requestBody).toEqual({ prompt: "inspect", attachments })
  } finally {
    globalThis.fetch = originalFetch
  }
})

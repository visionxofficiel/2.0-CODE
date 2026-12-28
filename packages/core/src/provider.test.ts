import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { streamChat, type ProviderRequest } from "./provider"

const originalFetch = globalThis.fetch
const originalHome = process.env.TWOCODE_HOME
const imageURL = "data:image/png;base64,aGVsbG8="
let testHome: string | undefined

function config(provider: string): ProviderRequest["config"] {
  return {
    provider, providerName: provider, baseURL: "https://mock.invalid/v1", model: "vision-model",
    apiKey: "test-key", apiKeySource: "test", workspace: ".", permissionMode: "ask",
    maxSteps: 4, maxTokens: 123, temperature: 0.2, timeoutMs: 1000, headers: {}, models: [],
  }
}

function sse(events: unknown[]): Response {
  const body = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n"
  return new Response(body, { headers: { "content-type": "text/event-stream" } })
}

async function capture(request: ProviderRequest, response: Response) {
  let sent: Record<string, unknown> | undefined
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body)) as Record<string, unknown>
    return response
  }) as typeof fetch
  const deltas = []
  for await (const delta of streamChat(request)) deltas.push(delta)
  return { sent: sent!, deltas }
}

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalHome === undefined) delete process.env.TWOCODE_HOME
  else process.env.TWOCODE_HOME = originalHome
  if (testHome) fs.rmSync(testHome, { recursive: true, force: true })
  testHome = undefined
})

describe("provider image content", () => {
  test("sends standard Chat Completions parts and leaves text-only content unchanged", async () => {
    const content = [{ type: "text", text: "What is this?" }, { type: "image_url", image_url: { url: imageURL } }]
    const { sent } = await capture({ config: config("openai"), tools: [], messages: [{ role: "user", content } as never] }, sse([]))
    expect(sent.messages).toEqual([{ role: "user", content }])
    expect(sent.max_tokens).toBe(123)
    expect(sent.stream).toBe(true)

    const plain = await capture({ config: config("openai"), tools: [], messages: [{ role: "user", content: "plain" }] }, sse([]))
    expect(plain.sent.messages).toEqual([{ role: "user", content: "plain" }])
  })

  test("maps images to SIWC Responses input and preserves request/history behavior", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "provider-test-"))
    testHome = home
    process.env.TWOCODE_HOME = home
    fs.writeFileSync(path.join(home, "chatgpt-oauth.json"), JSON.stringify({ access_token: "mock-token", expires_at: Date.now() + 600_000 }))
    const content = [{ type: "text", text: "Describe" }, { type: "image_url", image_url: { url: imageURL } }]
    const events = [{ type: "response.completed", response: { usage: { input_tokens: 5, output_tokens: 2 } } }]
    const { sent } = await capture({
      config: config("chatgpt"),
      messages: [
        { role: "user", content } as never,
        { role: "assistant", content: "prior", tool_calls: [{ id: "call_old", type: "function", function: { name: "lookup", arguments: "{}" } }] },
      ],
      tools: [{ type: "function", function: { name: "lookup", description: "Find", parameters: { type: "object" } } }],
    }, sse(events))
    const input = sent.input as Record<string, unknown>[]
    expect(input[0]).toEqual({ role: "user", content: [{ type: "input_text", text: "Describe" }, { type: "input_image", image_url: imageURL }] })
    expect(input[1]).toEqual({ role: "assistant", content: "prior" })
    expect(input[2]).toEqual({ type: "function_call", call_id: "call_old", name: "lookup", arguments: "{}" })
    expect((input[3] as { type: string }).type).toBe("additional_tools")
    expect(sent.store).toBe(false)
    expect(sent.stream).toBe(true)

    const plain = await capture({ config: config("chatgpt"), tools: [], messages: [{ role: "user", content: "plain" }] }, sse(events))
    expect(plain.sent.input).toEqual([{ role: "user", content: "plain" }])
  })
})

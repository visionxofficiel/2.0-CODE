import { afterAll, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { streamChat } from "../packages/core/src/provider.ts"
import type { ResolvedConfig } from "../packages/core/src/config.ts"

const home = fs.mkdtempSync(path.join(os.tmpdir(), "2code-chatgpt-provider-"))
process.env.TWOCODE_HOME = home
fs.writeFileSync(path.join(home, "chatgpt-oauth.json"), JSON.stringify({
  client_id: "test", ext_agent_host_id: "test", subject: "test", id_token: "test",
  access_token: "temporary-test-token", refresh_token: "test", expires_at: Date.now() + 60_000_000, scopes: [],
}))

let scenario = "success"
let captured: { authorization: string | null; body: Record<string, unknown> } | undefined
const events = [
  { type: "response.output_item.added", output_index: 0, item: { id: "item_1", type: "function_call", call_id: "call_1", name: "lookup", arguments: "" } },
  { type: "response.function_call_arguments.delta", item_id: "item_1", delta: '{"q":' },
  { type: "response.function_call_arguments.delta", item_id: "item_1", delta: '"abc"}' },
  { type: "response.function_call_arguments.done", item_id: "item_1", arguments: '{"q":"abc"}' },
  { type: "response.reasoning_summary_text.delta", delta: "private reasoning" },
  { type: "response.output_text.delta", delta: "answer" },
  { type: "response.completed", response: { usage: { input_tokens: 7, output_tokens: 9 } } },
]
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  async fetch(request) {
    captured = { authorization: request.headers.get("authorization"), body: await request.json() as Record<string, unknown> }
    const output = scenario === "failure"
      ? [{ type: "response.failed", response: { error: { message: "mock failure" } } }]
      : scenario === "incomplete"
        ? [{ type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } }]
        : scenario === "missing-completed" ? [{ type: "response.output_text.delta", delta: "partial" }] : events
    if (scenario === "abort") return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"wait"}\n\n')) } }), { headers: { "content-type": "text/event-stream" } })
    return new Response(output.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } })
  },
})
afterAll(() => { server.stop(true); fs.rmSync(home, { recursive: true, force: true }) })

const config: ResolvedConfig = {
  provider: "chatgpt", providerName: "ChatGPT", baseURL: `http://127.0.0.1:${server.port}`, model: "test-model",
  apiKey: "unused", apiKeySource: "test", workspace: home, permissionMode: "ask", maxSteps: 1,
  timeoutMs: 5_000, headers: {}, models: [],
}

test("ChatGPT Responses: SSE, function call, input tool output, credentials temporaires", async () => {
  scenario = "success"
  const deltas = []
  for await (const delta of streamChat({
    config,
    messages: [
      { role: "system", content: "rules" }, { role: "user", content: "question" },
      { role: "assistant", content: "trying" },
      { role: "assistant", content: "", tool_calls: [{ id: "call_old", type: "function", function: { name: "prior", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "call_old", content: "tool result" },
    ],
    tools: [{ type: "function", function: { name: "lookup", description: "find", parameters: { type: "object" } } }],
  })) deltas.push(delta)
  const done = deltas.at(-1)
  expect(done?.type).toBe("done")
  if (done?.type !== "done") return
  expect(done.result.content).toBe("answer")
  expect(done.result.reasoning).toBe("private reasoning")
  expect(done.result.usage).toEqual({ input: 7, output: 9 })
  expect(done.result.toolCalls).toEqual([{ id: "call_1", type: "function", function: { name: "lookup", arguments: '{"q":"abc"}' } }])
  expect(captured?.authorization).toBe("Bearer temporary-test-token")
  expect(captured?.body.instructions).toBe("rules")
  expect(captured?.body.input).toEqual([
    { role: "user", content: "question" }, { role: "assistant", content: "trying" },
    { type: "function_call", call_id: "call_old", name: "prior", arguments: "{}" },
    { type: "function_call_output", call_id: "call_old", output: "tool result" },
    { type: "additional_tools", role: "developer", tools: [{
      type: "function", name: "lookup", description: "find", parameters: { type: "object" },
    }] },
  ])
  expect(captured?.body.tools).toBeUndefined()
})

test("ChatGPT Responses: échecs et completed obligatoire", async () => {
  for (const next of ["failure", "incomplete", "missing-completed"]) {
    scenario = next
    let error: unknown
    try { for await (const _ of streamChat({ config, messages: [{ role: "user", content: "x" }], tools: [] })) { /* consume */ } }
    catch (caught) { error = caught }
    expect(error).toBeInstanceOf(Error)
    expect(String((error as Error).message)).toContain(next === "missing-completed" ? "sans response.completed" : next === "failure" ? "mock failure" : "response.incomplete")
  }
})

test("ChatGPT Responses: l’annulation du flux est propagée", async () => {
  scenario = "abort"
  const controller = new AbortController()
  const consume = (async () => {
    for await (const _ of streamChat({ config, messages: [{ role: "user", content: "x" }], tools: [], signal: controller.signal })) { /* consume */ }
  })()
  setTimeout(() => controller.abort(), 20)
  let error: unknown
  try { await consume } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).name).toBe("AbortError")
})

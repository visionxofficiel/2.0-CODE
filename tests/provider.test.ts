import { afterAll, expect, test } from "bun:test"
import path from "node:path"
import os from "node:os"
import { streamChat } from "../packages/core/src/provider.ts"
import type { ResolvedConfig } from "../packages/core/src/config.ts"

const sse = [
  `data: ${JSON.stringify({ choices: [{ delta: { content: "Bonjour " } }] })}`,
  `data: ${JSON.stringify({ choices: [{ delta: { content: "monde" } }] })}`,
  `data: ${JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id: "call_gemini_1",
              type: "function",
              function: { name: "write_file", arguments: '{"path":"a.txt","content":"x"}' },
              extra_content: { google: { thought_signature: "sig-1" } },
            },
          ],
        },
      },
    ],
  })}`,
  `data: ${JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id: "call_gemini_2",
              type: "function",
              function: { name: "read_file", arguments: '{"path":"a.txt"}' },
            },
          ],
        },
      },
    ],
  })}`,
  `data: ${JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 1,
              id: "call_openai",
              type: "function",
              function: { name: "bash", arguments: '{"comm' },
            },
          ],
        },
      },
    ],
  })}`,
  `data: ${JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [{ index: 1, function: { arguments: 'and":"echo ok"}' } }],
        },
      },
    ],
  })}`,
  `data: ${JSON.stringify({
    choices: [{ delta: {}, finish_reason: "tool_calls" }],
    usage: { prompt_tokens: 12, completion_tokens: 34 },
  })}`,
  "data: [DONE]",
  "",
].join("\n\n")

let capturedRequest: { url: string; auth: string | null; body: Record<string, unknown> } | undefined

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = (await request.json()) as Record<string, unknown>
    capturedRequest = {
      url: new URL(request.url).pathname,
      auth: request.headers.get("authorization"),
      body,
    }
    return new Response(sse, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
    })
  },
})

afterAll(() => {
  server.stop(true)
})

test("streamChat : streaming texte, tool calls parallèles Gemini et fragments OpenAI", async () => {
  const config: ResolvedConfig = {
    provider: "gemini",
    providerName: "Google Gemini",
    baseURL: `http://127.0.0.1:${server.port}`,
    model: "gemini-test",
    apiKey: "test-key",
    apiKeySource: "test",
    workspace: path.join(os.tmpdir(), "2code-test"),
    permissionMode: "ask",
    maxSteps: 30,
    timeoutMs: 10_000,
    headers: {},
    models: [],
  }

  const deltas = []
  for await (const delta of streamChat({
    config,
    messages: [{ role: "user", content: "test" }],
    tools: [
      {
        type: "function",
        function: { name: "write_file", description: "test", parameters: { type: "object" } },
      },
    ],
  })) {
    deltas.push(delta)
  }

  const done = deltas.at(-1)
  expect(done?.type).toBe("done")
  if (!done || done.type !== "done") return

  expect(done.result.content).toBe("Bonjour monde")
  expect(done.result.usage).toEqual({ input: 12, output: 34 })
  expect(done.result.finishReason).toBe("tool_calls")
  expect(done.result.toolCalls).toHaveLength(3)

  const [first, second, third] = done.result.toolCalls
  // Deux appels Gemini qui réutilisent index=0 mais avec des id distincts ne doivent pas fusionner.
  expect(first?.id).toBe("call_gemini_1")
  expect(first?.function.name).toBe("write_file")
  expect(first?.function.arguments).toBe('{"path":"a.txt","content":"x"}')
  expect(first?.extra_content).toEqual({ google: { thought_signature: "sig-1" } })

  expect(second?.id).toBe("call_gemini_2")
  expect(second?.function.name).toBe("read_file")
  expect(second?.function.arguments).toBe('{"path":"a.txt"}')

  // Un appel OpenAI dont les arguments arrivent en fragments successifs sans id répété.
  expect(third?.id).toBe("call_openai")
  expect(third?.function.name).toBe("bash")
  expect(third?.function.arguments).toBe('{"command":"echo ok"}')

  expect(capturedRequest?.url).toBe("/chat/completions")
  expect(capturedRequest?.auth).toBe("Bearer test-key")
  expect(capturedRequest?.body.stream).toBe(true)
  expect(Array.isArray(capturedRequest?.body.tools)).toBe(true)
})

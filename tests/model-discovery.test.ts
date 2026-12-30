import { afterEach, expect, test } from "bun:test"
import {
  clearProviderModelsCache,
  discoverProviderModels,
  getCachedProviderModels,
  parseProviderModelsPayload,
  providerModelsCacheKey,
} from "../packages/core/src/model-discovery"

afterEach(() => {
  clearProviderModelsCache()
})

const fallbackModels = [
  { id: "fallback-chat", name: "Fallback Chat" },
]

test("parse les catalogues OpenAI-compatibles et filtre les modèles non texte", () => {
  const parsed = parseProviderModelsPayload({
    data: [
      { id: "gpt-4.1-mini", object: "model" },
      { id: "text-embedding-3-large" },
      { id: "dall-e-3" },
      { id: "gpt-4o-audio-preview" },
      { id: "gpt-4.1", name: "GPT-4.1", context_length: 1047576 },
      { id: "gpt-4.1", name: "Doublon" },
    ],
  }, fallbackModels)
  expect(parsed.models).toEqual([
    { id: "gpt-4.1-mini", name: "gpt-4.1-mini" },
    { id: "gpt-4.1", name: "GPT-4.1", contextWindow: 1047576 },
  ])
})

test("parse le préfixe models/ de Gemini et les noms de secours", () => {
  const parsed = parseProviderModelsPayload({
    data: [{ id: "models/gemini-2.5-flash", display_name: "Gemini 2.5 Flash" }],
  }, [], { provider: "gemini" })
  expect(parsed.models).toEqual([{ id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" }])
})

test("découvre les modèles avec la clé, met en cache sans conserver le secret et permet de rafraîchir", async () => {
  let calls = 0
  const fetchImpl: typeof fetch = async (input, init) => {
    calls++
    expect(String(input)).toBe("https://provider.example.test/v1/models")
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fake-key-not-real")
    expect(new Headers(init?.headers).get("X-Custom")).toBe("value")
    return Response.json({
      data: [
        { id: "chat-model", name: "Chat Model", context_length: 128000 },
        { id: "embedding-model" },
      ],
    })
  }
  const options = {
    baseURL: "https://provider.example.test/v1/",
    apiKey: "fake-key-not-real",
    headers: { "X-Custom": "value" },
    fallbackModels,
    fetchImpl,
    now: () => 10_000,
  }
  const first = await discoverProviderModels(options)
  const second = await discoverProviderModels(options)
  expect(first.source).toBe("dynamic")
  expect(first.cached).toBe(false)
  expect(first.models).toEqual([{ id: "chat-model", name: "Chat Model", contextWindow: 128000 }])
  expect(second.cached).toBe(true)
  expect(calls).toBe(1)
  expect(getCachedProviderModels("https://provider.example.test/v1", "fake-key-not-real", 10_001)?.models).toEqual(first.models)
  expect(providerModelsCacheKey("https://provider.example.test/v1", "fake-key-not-real")).not.toContain("fake-key-not-real")

  const refreshed = await discoverProviderModels({ ...options, bypassCache: true })
  expect(refreshed.cached).toBe(false)
  expect(calls).toBe(2)
})

test("retombe sur les modèles de secours sans exposer la clé en cas de refus ou d'absence de clé", async () => {
  const unauthorized = await discoverProviderModels({
    baseURL: "https://provider.example.test/v1",
    apiKey: "fake-refused-key",
    fallbackModels,
    fetchImpl: async () => new Response("invalid key fake-refused-key", { status: 401 }),
  })
  expect(unauthorized.source).toBe("fallback")
  expect(unauthorized.error).toBe("unauthorized")
  expect(unauthorized.models).toEqual(fallbackModels)
  expect(JSON.stringify(unauthorized)).not.toContain("fake-refused-key")

  const missing = await discoverProviderModels({
    baseURL: "https://provider.example.test/v1",
    apiKey: "",
    fallbackModels,
    fetchImpl: async () => {
      throw new Error("fetch ne doit pas être appelé")
    },
  })
  expect(missing.source).toBe("fallback")
  expect(missing.error).toBe("missing_key")
  expect(missing.models).toEqual(fallbackModels)
})

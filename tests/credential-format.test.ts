import { describe, expect, test } from "bun:test"
import { credentialFormatHint } from "../packages/core/src/credential-format"

describe("credential format hints", () => {
  test("recognizes common provider prefixes", () => {
    expect(credentialFormatHint("openai", "sk-example-secret")).toBeUndefined()
    expect(credentialFormatHint("anthropic", "sk-ant-example-secret")).toBeUndefined()
    expect(credentialFormatHint("gemini", "AIza-example-secret")).toBeUndefined()
  })

  test("warns on mismatch without echoing or rejecting the key", () => {
    const hint = credentialFormatHint("groq", "not-a-groq-key")
    expect(hint).toContain("gsk_")
    expect(hint).not.toContain("not-a-groq-key")
  })

  test("does not guess custom or opaque formats", () => {
    expect(credentialFormatHint("custom", "anything")).toBeUndefined()
    expect(credentialFormatHint("mistral", "anything")).toBeUndefined()
    expect(credentialFormatHint("openai", "  ")).toBeUndefined()
  })
})

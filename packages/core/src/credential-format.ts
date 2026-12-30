/** Best-effort hints only: providers may issue opaque keys or change formats. */
const PREFIX_HINTS: Record<string, { prefix: string; name: string }> = {
  openai: { prefix: "sk-", name: "OpenAI" },
  anthropic: { prefix: "sk-ant-", name: "Anthropic" },
  gemini: { prefix: "AIza", name: "Google Gemini" },
  groq: { prefix: "gsk_", name: "Groq" },
  openrouter: { prefix: "sk-or-", name: "OpenRouter" },
  xai: { prefix: "xai-", name: "xAI" },
}

export function credentialFormatHint(providerId: string, apiKey: string): string | undefined {
  const expected = PREFIX_HINTS[providerId.toLowerCase()]
  if (!expected || !apiKey.trim() || apiKey.startsWith(expected.prefix)) return undefined
  return `Le format ne ressemble pas à une clé ${expected.name} habituelle (« ${expected.prefix}… »). La clé sera tout de même vérifiée par le fournisseur.`
}

export function safeOAuthFallbackUrl(rawUrl: string): string {
  const url = new URL(rawUrl)
  // An ID-token hint is sensitive and unnecessary for a manual browser fallback.
  url.searchParams.delete("id_token_hint")
  return url.toString()
}

export function showOAuthLink(provider: string, rawUrl: string): void {
  process.stdout.write(`\nConnexion ${provider} — si le navigateur ne s’ouvre pas, copiez ce lien et collez-le dans votre navigateur :\n${rawUrl}\n\n`)
}

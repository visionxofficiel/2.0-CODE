export const MAX_CONNECT_SECRET_LENGTH = 8192

export function sanitizePastedSecret(text: string): string {
  // A pasted API key must stay on one line and never carry control bytes.
  return text.replace(/[\u0000-\u001f\u007f]/g, "").trim()
}

export function appendPastedSecret(
  existing: string,
  pasted: string,
  maxLength = MAX_CONNECT_SECRET_LENGTH,
): { value: string; accepted: number; truncated: boolean } {
  const sanitized = sanitizePastedSecret(pasted)
  if (!sanitized) return { value: existing, accepted: 0, truncated: false }
  const remaining = Math.max(0, maxLength - existing.length)
  const appended = sanitized.slice(0, remaining)
  return {
    value: existing + appended,
    accepted: appended.length,
    truncated: appended.length < sanitized.length,
  }
}

export async function copyText(text: string): Promise<void> {
  if (!text) throw new Error("Rien à copier.")

  const candidates = process.platform === "win32"
    ? [["clip"]]
    : process.platform === "darwin"
      ? [["pbcopy"]]
      : [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]]

  let lastError: unknown
  for (const [command, ...args] of candidates) {
    try {
      const child = Bun.spawn([command!, ...args], { stdin: "pipe", stdout: "ignore", stderr: "ignore" })
      child.stdin.write(text)
      child.stdin.end()
      const exitCode = await child.exited
      if (exitCode === 0) return
      lastError = new Error(`${command} a quitté avec le code ${exitCode}`)
    } catch (error) {
      lastError = error
    }
  }

  throw new Error(`Presse-papiers indisponible${lastError instanceof Error ? ` : ${lastError.message}` : "."}`)
}

export async function readText(): Promise<string> {
  const powershellCommand = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw"
  const candidates = process.platform === "win32"
    ? [["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", powershellCommand]]
    : process.platform === "darwin"
      ? [["pbpaste"]]
      : [
          ["wl-paste", "--no-newline"],
          ["xclip", "-selection", "clipboard", "-out"],
          ["xsel", "--clipboard", "--output"],
        ]

  let lastError: unknown
  for (const [command, ...args] of candidates) {
    try {
      const child = Bun.spawn([command!, ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore" })
      const [output, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        child.exited,
      ])
      if (exitCode === 0) return output
      lastError = new Error(`${command} a quitté avec le code ${exitCode}`)
    } catch (error) {
      lastError = error
    }
  }

  throw new Error(`Lecture du presse-papiers indisponible${lastError instanceof Error ? ` : ${lastError.message}` : "."}`)
}

export function nextCtrlCState(previousCount: number, lastAt: number, now: number): { count: number; action: "copy" | "wait" | "quit" } {
  const count = now - lastAt <= 1_500 ? previousCount + 1 : 1
  return { count, action: count >= 3 ? "quit" : count === 1 ? "copy" : "wait" }
}

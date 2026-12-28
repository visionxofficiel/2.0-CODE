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

export function nextCtrlCState(previousCount: number, lastAt: number, now: number): { count: number; action: "copy" | "wait" | "quit" } {
  const count = now - lastAt <= 1_500 ? previousCount + 1 : 1
  return { count, action: count >= 3 ? "quit" : count === 1 ? "copy" : "wait" }
}

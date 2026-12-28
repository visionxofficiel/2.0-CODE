import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const args = new Set(process.argv.slice(2))
const doUninstall = args.has("--uninstall")
const noBuild = args.has("--no-build")
const noConfig = args.has("--no-config")
const isWindows = process.platform === "win32"

function globalHome(): string {
  if (process.env.TWOCODE_INSTALL_HOME) return path.resolve(process.env.TWOCODE_INSTALL_HOME)
  if (process.env.TWOCODE_HOME) return path.resolve(process.env.TWOCODE_HOME)
  return path.join(os.homedir(), ".2code")
}

const installHome = globalHome()
const binDir = path.join(installHome, "bin")
const appManifest = path.join(installHome, "current-app.txt")
const releaseDir = path.join(root, "release", "2.0-code")

function installedAppPath(): string {
  try {
    const candidate = path.resolve(fs.readFileSync(appManifest, "utf8").trim())
    const rel = path.relative(installHome, candidate)
    if (!rel.startsWith("..") && !path.isAbsolute(rel) && path.basename(candidate).startsWith("app-")) {
      return candidate
    }
  } catch {
    // First install or old layout.
  }
  return path.join(installHome, "app")
}

let appDir = installedAppPath()

function fail(message: string): never {
  process.stderr.write(`✗ ${message}\n`)
  process.exit(1)
}

function rmSafe(target: string): void {
  if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true })
}

function cmdEscape(value: string): string {
  return value.replace(/%/g, "%%")
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function runPowerShell(command: string): { code: number; stdout: string; stderr: string } {
  const result = Bun.spawnSync(
    ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command],
    { stdout: "pipe", stderr: "pipe" },
  )
  return {
    code: result.exitCode,
    stdout: result.stdout.toString().trim(),
    stderr: result.stderr.toString().trim(),
  }
}

function pathListWindows(mode: "add" | "remove"): boolean {
  const binNorm = binDir.replace(/\\+$/, "")
  const command =
    mode === "add"
      ? [
          `$bin = ${psQuote(binDir)}`,
          `$binNorm = ($bin.Trim() -replace '\\\\+$','')`,
          `$current = [Environment]::GetEnvironmentVariable('Path', 'User')`,
          `$parts = @()`,
          `if ($current) { $parts = @($current -split ';' | Where-Object { $_ -and $_.Trim() -ne '' }) }`,
          `$norm = $parts | ForEach-Object { ($_.Trim().Trim('"') -replace '\\\\+$','') }`,
          `if ($norm -notcontains $binNorm) {`,
          `  $next = (@($parts) + $bin) -join ';'`,
          `  [Environment]::SetEnvironmentVariable('Path', $next, 'User')`,
          `  Write-Output 'added'`,
          `} else { Write-Output 'present' }`,
        ].join("\n")
      : [
          `$bin = ${psQuote(binDir)}`,
          `$binNorm = ($bin.Trim() -replace '\\\\+$','')`,
          `$current = [Environment]::GetEnvironmentVariable('Path', 'User')`,
          `if ($current) {`,
          `  $parts = @($current -split ';' | Where-Object { $_ -and $_.Trim() -ne '' -and (($_.Trim().Trim('"') -replace '\\\\+$','') -ine $binNorm) })`,
          `  [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')`,
          `}`,
        ].join("\n")
  const result = runPowerShell(command)
  if (result.code !== 0) {
    process.stderr.write(`! Mise à jour du PATH Windows impossible : ${result.stderr || `code ${result.code}`}\n`)
    return false
  }
  return result.stdout === "added"
}

const PATH_START = "# >>> 2.0 CODE >>>"
const PATH_END = "# <<< 2.0 CODE <<<"

function rcFilesForCurrentShell(): string[] {
  const home = os.homedir()
  const shell = path.basename(process.env.SHELL ?? "").toLowerCase()
  const files = new Set<string>()
  for (const name of [".bashrc", ".zshrc", ".profile"]) {
    const file = path.join(home, name)
    if (fs.existsSync(file)) files.add(file)
  }
  if (shell.includes("zsh")) files.add(path.join(home, ".zshrc"))
  else if (shell.includes("bash")) files.add(path.join(home, ".bashrc"))
  if (files.size === 0) files.add(path.join(home, ".profile"))
  return [...files]
}

function pathUnix(mode: "add" | "remove"): boolean {
  const home = os.homedir()
  const candidates = [".bashrc", ".zshrc", ".profile"].map((name) => path.join(home, name))
  const files = mode === "add" ? rcFilesForCurrentShell() : candidates.filter((file) => fs.existsSync(file))
  const block = `${PATH_START}\nexport PATH=${shQuote(binDir)}:"$PATH"\n${PATH_END}\n`
  let changed = false
  for (const file of files) {
    let content = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""
    if (mode === "add") {
      if (content.includes(PATH_START)) continue
      const trimmed = content.trimEnd()
      content = `${trimmed ? `${trimmed}\n\n` : ""}${block}`
      fs.writeFileSync(file, content, "utf8")
      changed = true
    } else {
      const pattern = new RegExp(`${PATH_START.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?${PATH_END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n?`, "g")
      const next = content.replace(pattern, "").replace(/\n{3,}$/g, "\n")
      if (next !== content) {
        fs.writeFileSync(file, next, "utf8")
        changed = true
      }
    }
  }
  return changed
}

function installShims(): void {
  fs.mkdirSync(binDir, { recursive: true })
  const scriptPath = path.join(appDir, "dist", "2code.js")
  if (isWindows) {
    const bunExe = process.execPath
    const content = [
      "@echo off",
      "setlocal",
      `set "TWOCODE_BUN=${cmdEscape(bunExe)}"`,
      'if exist "%TWOCODE_BUN%" (',
      `  "%TWOCODE_BUN%" "${cmdEscape(scriptPath)}" %*`,
      ") else (",
      `  bun "${cmdEscape(scriptPath)}" %*`,
      ")",
      "exit /b %ERRORLEVEL%",
      "",
    ].join("\r\n")
    for (const name of ["2code.cmd", "2.0-code.cmd"]) {
      fs.writeFileSync(path.join(binDir, name), content, "utf8")
    }
  } else {
    const content = [
      "#!/usr/bin/env sh",
      `BUN=${shQuote(process.execPath)}`,
      'if [ ! -x "$BUN" ]; then',
      "  BUN=bun",
      "fi",
      `exec "$BUN" ${shQuote(scriptPath)} "$@"`,
      "",
    ].join("\n")
    for (const name of ["2code", "2.0-code"]) {
      const target = path.join(binDir, name)
      fs.writeFileSync(target, content, "utf8")
      fs.chmodSync(target, 0o755)
    }
  }
}

function copyLocalConfig(): string[] {
  if (noConfig) return []
  fs.mkdirSync(installHome, { recursive: true })
  const copied: string[] = []
  const pairs: Array<[string, string]> = [
    [path.join(root, ".env"), path.join(installHome, ".env")],
    [path.join(root, ".2code.json"), path.join(installHome, "config.json")],
  ]
  for (const [source, target] of pairs) {
    if (!fs.existsSync(source) || fs.existsSync(target)) continue
    if (path.resolve(source) === path.resolve(target)) continue
    fs.copyFileSync(source, target)
    if (!isWindows) {
      try {
        fs.chmodSync(target, 0o600)
      } catch {
        // Certains systèmes de fichiers ne gèrent pas chmod.
      }
    }
    copied.push(target)
  }
  return copied
}

function uninstall(): void {
  const managedApps = [path.join(installHome, "app")]
  try {
    for (const entry of fs.readdirSync(installHome, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith("app-")) managedApps.push(path.join(installHome, entry.name))
    }
  } catch {
    // Nothing installed yet.
  }
  const retained: string[] = []
  for (const target of new Set(managedApps)) {
    try {
      rmSafe(target)
    } catch {
      retained.push(target)
    }
  }
  rmSafe(binDir)
  if (retained.length === 0) rmSafe(appManifest)
  if (isWindows) pathListWindows("remove")
  else pathUnix("remove")
  process.stdout.write(`${isWindows ? "OK" : "✓"} Lanceurs 2.0 CODE désinstallés.\n`)
  if (retained.length === 0) process.stdout.write("  Applications : supprimées.\n")
  else {
    process.stdout.write("  Applications encore utilisées (fermez-les puis relancez --uninstall) :\n")
    for (const target of retained) process.stdout.write(`    ${target}\n`)
  }
  process.stdout.write(`  Lanceurs supprimés   : ${binDir}\n`)
  process.stdout.write(`  Données conservées   : ${path.join(installHome, "2code.db")}, checkpoints, .env, config.json\n`)
}

function install(): void {
  if (!noBuild) {
    process.stdout.write("Construction de la distribution autonome…\n")
    const result = Bun.spawnSync([process.execPath, path.join(root, "scripts", "build-dist.ts")], {
      cwd: root,
      stdout: "inherit",
      stderr: "inherit",
    })
    if (result.exitCode !== 0) fail("La construction de la distribution a échoué.")
  }
  if (!fs.existsSync(path.join(releaseDir, "dist", "2code.js"))) {
    fail(`Distribution absente : ${releaseDir}. Lancez: bun run build:dist`)
  }

  fs.mkdirSync(installHome, { recursive: true })
  const releasePackage = JSON.parse(fs.readFileSync(path.join(releaseDir, "package.json"), "utf8")) as { version?: string }
  appDir = path.join(installHome, `app-${releasePackage.version ?? "current"}-${Date.now()}`)
  fs.cpSync(releaseDir, appDir, { recursive: true })
  fs.writeFileSync(appManifest, appDir, "utf8")
  installShims()
  const pathChanged = isWindows ? pathListWindows("add") : pathUnix("add")
  const copiedConfig = copyLocalConfig()
  const primaryCommand = isWindows ? "2code.cmd" : "2code"

  process.stdout.write(`${isWindows ? "OK" : "✓"} 2.0 CODE installé.\n`)
  process.stdout.write(`  Application : ${appDir}\n`)
  process.stdout.write("  Versions déjà ouvertes : conservées jusqu'à leur arrêt (mise à jour sans couper le run).\n")
  process.stdout.write(`  Lanceurs    : ${path.join(binDir, primaryCommand)} (alias 2.0-code)\n`)
  if (pathChanged) {
    process.stdout.write("  PATH        : dossier des lanceurs ajouté au PATH utilisateur.\n")
  } else if (!isWindows) {
    process.stdout.write("  PATH        : déjà configuré (ou profil déjà modifié).\n")
  } else {
    process.stdout.write("  PATH        : déjà présent dans le PATH utilisateur.\n")
  }
  if (copiedConfig.length > 0) {
    for (const target of copiedConfig) {
      process.stdout.write(`  Config      : configuration locale copiée vers ${target}\n`)
    }
  }
  process.stdout.write("\nOuvrez un nouveau terminal, puis lancez depuis n'importe quel dossier :\n")
  process.stdout.write("  2code\n")
  process.stdout.write("  # ou l'alias : 2.0-code\n\n")
  process.stdout.write("Première utilisation :\n")
  process.stdout.write(`  1. Placez votre clé API dans ${path.join(installHome, ".env")} (ex. GEMINI_API_KEY=...).\n`)
  process.stdout.write(`  2. Vérifiez avec : 2code doctor\n`)
  process.stdout.write(`  3. Désinstallation : ${isWindows ? ".\\install.cmd --uninstall" : "./install.sh --uninstall"}\n`)
  if (process.env.TWOCODE_INSTALL_HOME) {
    process.stdout.write(`  (installation de test dans ${installHome})\n`)
  }
}

try {
  if (doUninstall) uninstall()
  else install()
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}

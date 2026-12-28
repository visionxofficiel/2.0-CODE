import fs from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const releaseRoot = path.join(root, "release")
const outDir = path.join(releaseRoot, "2.0-code")
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
  version: string
}

function run(args: string[]): void {
  const result = Bun.spawnSync([process.execPath, ...args], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  })
  if (result.exitCode !== 0) process.exit(result.exitCode)
}

function findPackageDir(name: string, fromDir: string): string | null {
  let dir = fromDir
  while (true) {
    const candidate = path.join(dir, "node_modules", ...name.split("/"))
    if (fs.existsSync(path.join(candidate, "package.json"))) return fs.realpathSync(candidate)
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function collectRuntimeDependencies(): string[] {
  const target = path.join(outDir, "node_modules")
  const copied = new Set<string>()

  const copyPackage = (name: string, fromDir: string) => {
    if (copied.has(name)) return
    const realDir = findPackageDir(name, fromDir)
    if (!realDir) return
    copied.add(name)
    const destination = path.join(target, ...name.split("/"))
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.cpSync(realDir, destination, { recursive: true, dereference: true })
    const pkg = JSON.parse(fs.readFileSync(path.join(realDir, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>
      optionalDependencies?: Record<string, string>
    }
    for (const dependency of Object.keys(pkg.dependencies ?? {})) copyPackage(dependency, realDir)
    for (const dependency of Object.keys(pkg.optionalDependencies ?? {})) copyPackage(dependency, realDir)
  }

  // Seul @opentui/core reste externe : le bundle TUI l'importe au runtime.
  copyPackage("@opentui/core", root)
  return [...copied]
}

console.log("Construction de la TUI…")
run([path.join(root, "scripts", "build-tui.ts")])
if (!fs.existsSync(path.join(root, "packages", "tui", "dist", "index.js"))) {
  throw new Error("Bundle TUI introuvable après construction.")
}

fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(path.join(outDir, "dist", "tui"), { recursive: true })
fs.mkdirSync(path.join(outDir, "bin"), { recursive: true })

console.log("Compilation de la CLI…")
const result = await Bun.build({
  entrypoints: [path.join(root, "packages", "cli", "src", "index.ts")],
  outdir: path.join(outDir, "dist"),
  naming: "2code.js",
  target: "bun",
  format: "esm",
  sourcemap: "linked",
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

for (const fileName of ["index.js", "index.js.map"]) {
  const source = path.join(root, "packages", "tui", "dist", fileName)
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, path.join(outDir, "dist", "tui", fileName))
  }
}

const binContent = `#!/usr/bin/env bun\nimport "../dist/2code.js"\n`
fs.writeFileSync(path.join(outDir, "bin", "2code.js"), binContent, "utf8")
try {
  fs.chmodSync(path.join(outDir, "bin", "2code.js"), 0o755)
} catch {
  // Windows : les permissions POSIX ne s'appliquent pas.
}

const copiedPackages = collectRuntimeDependencies()
console.log(`Dépendances runtime embarquées : ${copiedPackages.filter((name) => !name.startsWith("@opentui/core-")).join(", ")}`)

const releasePackage = {
  name: "2.0-code",
  version: rootPkg.version,
  description: "2.0 CODE — agent de programmation autonome en terminal (OpenTUI/Solid + Bun + Effect + Hono).",
  type: "module",
  bin: {
    "2code": "./bin/2code.js",
    "2.0-code": "./bin/2code.js",
  },
  files: ["bin", "dist", "README.md"],
  dependencies: {
    "@opentui/core": "0.9.18",
  },
  engines: {
    bun: ">=1.5.0",
  },
  scripts: {
    doctor: "bun bin/2code.js doctor",
  },
}
fs.writeFileSync(path.join(outDir, "package.json"), JSON.stringify(releasePackage, null, 2) + "\n", "utf8")

const readme = path.join(root, "README.md")
if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(outDir, "README.md"))

const totalBytes = (function size(dir: string): number {
  let total = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += size(full)
    else total += fs.statSync(full).size
  }
  return total
})(outDir)

console.log(
  `Distribution prête : ${path.relative(root, outDir)} (${(totalBytes / 1024 / 1024).toFixed(1)} Mo)`,
)

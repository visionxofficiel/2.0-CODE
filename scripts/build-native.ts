import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const releaseRoot = path.join(root, "release")
const packageRoot = path.join(releaseRoot, "2.0-code")
const rootPackage = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { version: string }
const npmPackage = JSON.parse(fs.readFileSync(path.join(root, "npm", "2.0-code", "package.json"), "utf8")) as { version: string }
if (npmPackage.version !== rootPackage.version) {
  throw new Error(`Versions incohérentes : package.json=${rootPackage.version}, npm/2.0-code=${npmPackage.version}`)
}
const platform = process.platform === "win32" ? "windows" : process.platform
if (!["windows", "linux", "darwin"].includes(platform)) throw new Error(`Plateforme non prise en charge : ${process.platform}`)
if (process.arch !== "x64" && process.arch !== "arm64") throw new Error(`Architecture non prise en charge : ${process.arch}`)

function run(command: string, args: string[], cwd = root): void {
  const result = Bun.spawnSync([command, ...args], { cwd, stdout: "inherit", stderr: "inherit" })
  if (result.exitCode !== 0) throw new Error(`${command} a échoué (${result.exitCode})`)
}

run(process.execPath, ["run", "build:dist"])

const assetName = `2.0-code-v${rootPackage.version}-${platform}-${process.arch}`
const appDir = path.join(releaseRoot, assetName)
const binaryName = platform === "windows" ? "2.0-code.exe" : "2.0-code"
const archivePath = path.join(releaseRoot, `${assetName}.tar.gz`)
fs.rmSync(appDir, { recursive: true, force: true })
fs.mkdirSync(appDir, { recursive: true })
fs.cpSync(packageRoot, appDir, { recursive: true })
fs.rmSync(path.join(appDir, "bin"), { recursive: true, force: true })
fs.rmSync(path.join(appDir, "package.json"), { force: true })
fs.rmSync(path.join(appDir, "README.md"), { force: true })
fs.rmSync(path.join(appDir, "dist", "2code.js.map"), { force: true })
fs.rmSync(path.join(appDir, "dist", "tui", "index.js.map"), { force: true })

const compileArgs = ["build", "--compile", "--outfile", path.join(appDir, binaryName)]
if (platform === "windows") {
  compileArgs.push(
    "--windows-title=2.0-CODE",
    "--windows-description=Agent de programmation 2.0-CODE",
    `--windows-version=${rootPackage.version}.0`,
  )
}
compileArgs.push(path.join(appDir, "dist", "2code.js"))
run(process.execPath, compileArgs)
const binaryPath = path.join(appDir, binaryName)
if (!fs.existsSync(path.join(appDir, "dist", "tui", "index.js"))) throw new Error("Bundle TUI manquant dans l’artefact")
for (const args of [["--version"], ["--help"]]) {
  const smoke = Bun.spawnSync([binaryPath, ...args], { cwd: appDir, stdout: "pipe", stderr: "pipe" })
  if (smoke.exitCode !== 0) {
    throw new Error(`Smoke natif ${args.join(" ")} en échec : ${Buffer.concat([smoke.stdout, smoke.stderr]).toString("utf8")}`)
  }
}
const smokeHome = fs.mkdtempSync(path.join(os.tmpdir(), "2code-native-smoke-"))
let doctor: ReturnType<typeof Bun.spawnSync>
try {
  doctor = Bun.spawnSync([binaryPath, "doctor"], {
    cwd: appDir,
    env: { ...process.env, TWOCODE_HOME: smokeHome },
    stdout: "pipe",
    stderr: "pipe",
  })
} finally {
  fs.rmSync(smokeHome, { recursive: true, force: true })
}
const doctorOutput = Buffer.concat([doctor.stdout, doctor.stderr]).toString("utf8").replace(/\u001b\[[0-9;]*m/g, "")
if (doctor.exitCode !== 0 || !doctorOutput.split(/\r?\n/).some((line) => line.includes("Bundle TUI") && line.includes("présent"))) {
  throw new Error(`Smoke natif doctor/TUI en échec :\n${doctorOutput}`)
}
run("tar", ["-czf", archivePath, "-C", appDir, "."])

console.log(`Artefact natif créé : ${path.relative(root, archivePath)}`)
console.log(`Exécutable : ${path.relative(root, path.join(appDir, binaryName))}`)

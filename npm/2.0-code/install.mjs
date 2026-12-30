import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import * as tar from "tar"
import { downloadBaseURL, expectedChecksum, releaseAssetName, releasePlatform, installedBinaryName } from "./lib.mjs"

const packageDir = path.dirname(fileURLToPath(import.meta.url))
const packageJson = JSON.parse(await fs.readFile(path.join(packageDir, "package.json"), "utf8"))
const version = packageJson.version
const assetName = releaseAssetName(version, process.platform, process.arch)
releasePlatform(process.platform, process.arch)

const releaseTag = `v${version}`
let baseURL
try {
  baseURL = downloadBaseURL(process.env)
} catch (error) {
  console.error(`Échec de l’installation native de 2code : ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "2code-install-"))
const archivePath = path.join(tempDir, assetName)
const destination = path.join(packageDir, "vendor")

async function fetchBytes(url) {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`Téléchargement refusé (HTTP ${response.status}) : ${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > 600 * 1024 * 1024) throw new Error("L’artefact téléchargé dépasse la taille maximale autorisée.")
  return bytes
}

try {
  const checksumText = (await fetchBytes(`${baseURL}/SHA256SUMS.txt`)).toString("utf8")
  const expected = expectedChecksum(checksumText, assetName)
  const archive = await fetchBytes(`${baseURL}/${assetName}`)
  const actual = createHash("sha256").update(archive).digest("hex")
  if (actual !== expected) throw new Error(`Checksum invalide pour ${assetName} ; installation interrompue.`)

  await fs.writeFile(archivePath, archive, { mode: 0o600 })
  await fs.rm(destination, { recursive: true, force: true })
  await fs.mkdir(destination, { recursive: true })
  await tar.x({ file: archivePath, cwd: destination, strict: true, preservePaths: false })

  const binaryPath = path.join(destination, installedBinaryName(process.platform))
  await fs.access(binaryPath)
  if (process.platform !== "win32") await fs.chmod(binaryPath, 0o755)
  console.log(`2.0-CODE v${version} installé (${releasePlatform(process.platform, process.arch)}).`)
} catch (error) {
  await fs.rm(destination, { recursive: true, force: true })
  console.error(`Échec de l’installation native de 2code : ${error instanceof Error ? error.message : String(error)}`)
  console.error(`Vérifiez que la release ${releaseTag} est publiée sur le site officiel (${baseURL}) avec ${assetName} et SHA256SUMS.txt.`)
  process.exitCode = 1
} finally {
  await fs.rm(tempDir, { recursive: true, force: true })
}

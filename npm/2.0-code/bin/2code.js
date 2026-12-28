#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { installedBinaryName } from "../lib.mjs"

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const executable = path.join(packageDir, "vendor", installedBinaryName(process.platform))
if (!fs.existsSync(executable)) {
  console.error("L’exécutable natif 2.0-CODE est absent. Réinstallez le paquet : npm install -g 2.0-code")
  process.exit(1)
}
const result = spawnSync(executable, process.argv.slice(2), { stdio: "inherit", windowsHide: false })
if (result.error) {
  console.error(`Impossible de démarrer 2.0-CODE : ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)

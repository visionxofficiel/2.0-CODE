import fs from "node:fs"
import path from "node:path"
import solidPlugin from "@opentui/solid/bun-plugin"

const root = path.resolve(import.meta.dir, "..")
const outdir = path.join(root, "packages", "tui", "dist")
fs.rmSync(outdir, { recursive: true, force: true })
fs.mkdirSync(outdir, { recursive: true })

const result = await Bun.build({
  entrypoints: [path.join(root, "packages", "tui", "src", "index.tsx")],
  outdir,
  target: "bun",
  format: "esm",
  sourcemap: "linked",
  plugins: [solidPlugin],
  // On embarque @opentui/solid et solid-js (version client, réécrite par le plugin)
  // dans le bundle : au runtime Bun résout sinon solid-js vers son build serveur.
  external: ["@opentui/core"],
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

console.log(`TUI construite : ${result.outputs.map((output) => path.relative(root, output.path)).join(", ")}`)

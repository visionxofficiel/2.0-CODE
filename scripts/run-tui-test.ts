import fs from "node:fs"
import path from "node:path"
import solidPlugin from "@opentui/solid/bun-plugin"

const root = path.resolve(import.meta.dir, "..")
const outdir = path.join(root, "packages", "tui", "dist")
const outfile = path.join(outdir, "test-smoke.js")
const result = await Bun.build({
  entrypoints: [path.join(root, "scripts", "test-tui.tsx")],
  outdir,
  naming: "test-smoke.js",
  target: "bun",
  format: "esm",
  plugins: [solidPlugin],
  // Bundle the Solid renderer and application together so their scheduler and
  // signals share one runtime. Keep only the native OpenTUI core external.
  external: ["@opentui/core"],
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
try {
  const proc = Bun.spawnSync([process.execPath, outfile], { stdout: "inherit", stderr: "inherit" })
  process.exitCode = proc.exitCode
} finally {
  fs.rmSync(outfile, { force: true })
}

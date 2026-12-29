import { afterAll, beforeEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"

const root = fs.mkdtempSync(path.join(os.tmpdir(), "twocode-modern-tools-"))
const workspace = path.join(root, "workspace")
const home = path.join(root, "home")
const binDir = path.join(root, "bin")
const dbPath = path.join(root, "tools.db")
const originalFetch = globalThis.fetch

const ENV_KEYS = [
  "TWOCODE_HOME",
  "TWOCODE_COMPUTER_USE",
  "TWOCODE_FFMPEG_PATH",
  "TWOCODE_FFPROBE_PATH",
  "OPENAI_API_KEY",
  "OPENAI_IMAGE_API_KEY",
  "OPENAI_IMAGE_BASE_URL",
  "TW0CODE_FAKE_LOG",
  "TW0CODE_FAKE_PROBE_LOG",
  "TW0CODE_FAKE_PROBE_FILE",
  "TW0CODE_FAKE_PROBE_SILENT_FILE",
  "TW0CODE_FAKE_TEXT_LOG",
  "TW0CODE_FAKE_FFMPEG_FAIL",
] as const
const originalEnv = new Map<string, string | undefined>()
for (const key of ENV_KEYS) originalEnv.set(key, process.env[key])

fs.mkdirSync(workspace, { recursive: true })
fs.mkdirSync(home, { recursive: true })
fs.mkdirSync(binDir, { recursive: true })
process.env.TWOCODE_HOME = home

const core = await import("../packages/core/src/index.ts")
const modern = await import("../packages/core/src/modern-tools.ts")
const credentials = await import("../packages/core/src/credentials.ts")
type ToolboxService = import("../packages/core/src/tools.ts").ToolboxService
type ToolCall = import("@twocode/schema").ToolCall
type SessionInfo = import("@twocode/schema").SessionInfo

function writeExecutable(name: string, mjsBody: string): string {
  const jsPath = path.join(binDir, `${name}.mjs`)
  fs.writeFileSync(jsPath, mjsBody, "utf8")
  if (process.platform === "win32") {
    const cmdPath = path.join(binDir, `${name}.cmd`)
    fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "%~dp0${name}.mjs" %*\r\n`, "ascii")
    return cmdPath
  }
  const shPath = path.join(binDir, name)
  fs.writeFileSync(shPath, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/${name}.mjs" "$@"\n`, "utf8")
  fs.chmodSync(shPath, 0o755)
  return shPath
}

const fakeFfmpeg = writeExecutable(
  "fake-ffmpeg",
  [
    "import fs from 'node:fs'",
    "import path from 'node:path'",
    "const args = process.argv.slice(2)",
    "if (process.env.TW0CODE_FAKE_LOG) fs.appendFileSync(process.env.TW0CODE_FAKE_LOG, JSON.stringify(args) + '\\n')",
    "const vfIndex = args.indexOf('-vf')",
    "if (vfIndex >= 0 && process.env.TW0CODE_FAKE_TEXT_LOG) {",
    "  const match = /textfile='([^']+)'/.exec(args[vfIndex + 1] ?? '')",
    "  if (match) fs.appendFileSync(process.env.TW0CODE_FAKE_TEXT_LOG, fs.readFileSync(match[1], 'utf8'))",
    "}",
    "if (process.env.TW0CODE_FAKE_FFMPEG_FAIL) { console.error('fake ffmpeg failure'); process.exit(1) }",
    "const out = args[args.length - 1]",
    "if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, 'fake-media-output') }",
  ].join("\n"),
)

const fakeFfprobe = writeExecutable(
  "fake-ffprobe",
  [
    "import fs from 'node:fs'",
    "const args = process.argv.slice(2)",
    "if (process.env.TW0CODE_FAKE_PROBE_LOG) fs.appendFileSync(process.env.TW0CODE_FAKE_PROBE_LOG, JSON.stringify(args) + '\\n')",
    "const target = args[args.length - 1] ?? ''",
    "let file = process.env.TW0CODE_FAKE_PROBE_FILE",
    "if (target.includes('silent') && process.env.TW0CODE_FAKE_PROBE_SILENT_FILE) file = process.env.TW0CODE_FAKE_PROBE_SILENT_FILE",
    "if (!file) { console.error('fake ffprobe: missing probe file'); process.exit(2) }",
    "process.stdout.write(fs.readFileSync(file, 'utf8'))",
  ].join("\n"),
)

function probeJson(options: { duration?: number; width?: number; height?: number; fps?: string; audio?: boolean; video?: boolean } = {}) {
  const duration = String(options.duration ?? 10)
  const streams: Array<Record<string, unknown>> = []
  if (options.video !== false) {
    streams.push({
      codec_type: "video",
      codec_name: "h264",
      width: options.width ?? 1920,
      height: options.height ?? 1080,
      avg_frame_rate: options.fps ?? "30000/1001",
      duration,
    })
  }
  if (options.audio !== false) {
    streams.push({ codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2, duration })
  }
  return JSON.stringify({
    format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration, size: "12345", bit_rate: "1000000" },
    streams,
  })
}

function writeProbeFile(name: string, content: string): string {
  const file = path.join(root, name)
  fs.writeFileSync(file, content, "utf8")
  return file
}

function setupFakeMedia(options: { duration?: number; audio?: boolean; silentFileName?: string } = {}) {
  process.env.TWOCODE_FFPROBE_PATH = fakeFfprobe
  process.env.TWOCODE_FFMPEG_PATH = fakeFfmpeg
  process.env.TW0CODE_FAKE_PROBE_FILE = writeProbeFile("probe.json", probeJson({ duration: options.duration, audio: options.audio }))
  if (options.silentFileName) {
    process.env.TW0CODE_FAKE_PROBE_SILENT_FILE = writeProbeFile("probe-silent.json", probeJson({ duration: options.duration, audio: false }))
  }
  const ffmpegLog = path.join(root, "ffmpeg-args.log")
  const probeLog = path.join(root, "ffprobe-args.log")
  fs.rmSync(ffmpegLog, { force: true })
  fs.rmSync(probeLog, { force: true })
  process.env.TW0CODE_FAKE_LOG = ffmpegLog
  process.env.TW0CODE_FAKE_PROBE_LOG = probeLog
  return {
    ffmpegLog,
    probeLog,
    ffmpegCalls(): string[][] {
      if (!fs.existsSync(ffmpegLog)) return []
      return fs.readFileSync(ffmpegLog, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as string[])
    },
    probeCalls(): string[][] {
      if (!fs.existsSync(probeLog)) return []
      return fs.readFileSync(probeLog, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as string[])
    },
  }
}

function makeInput(name: string): string {
  const file = path.join(workspace, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, "fake-media-input")
  return file
}

function sessionFor(permissionMode: SessionInfo["permissionMode"] = "auto"): SessionInfo {
  const now = Date.now()
  return {
    id: "ses_test",
    title: "Test outils modernes",
    workspace,
    provider: "test",
    model: "test",
    permissionMode,
    createdAt: now,
    updatedAt: now,
    inputTokens: 0,
    outputTokens: 0,
    todos: [],
  }
}

function callFor(name: string, args: Record<string, unknown>): ToolCall {
  return { id: `call_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }
}

async function runTool(toolbox: ToolboxService, name: string, args: Record<string, unknown>, permissionMode: SessionInfo["permissionMode"] = "auto") {
  return Effect.runPromise(toolbox.execute(callFor(name, args), { session: sessionFor(permissionMode), messageID: "msg_test" }))
}

async function withToolbox<T>(fn: (toolbox: ToolboxService) => Promise<T>): Promise<T> {
  const program = Effect.gen(function* () {
    const toolbox = yield* core.Toolbox
    return yield* Effect.promise(() => fn(toolbox))
  })
  return Effect.runPromise(program.pipe(Effect.provide(core.makeAppLayer(dbPath))))
}

beforeEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
  fs.mkdirSync(workspace, { recursive: true })
  fs.mkdirSync(home, { recursive: true })
  for (const key of ENV_KEYS) {
    if (key === "TWOCODE_HOME") continue
    delete process.env[key]
  }
  process.env.TWOCODE_HOME = home
  process.env.TWOCODE_FFPROBE_PATH = fakeFfprobe
  process.env.TWOCODE_FFMPEG_PATH = fakeFfmpeg
  for (const file of ["ffmpeg-args.log", "ffprobe-args.log", "probe.json", "probe-silent.json"]) {
    fs.rmSync(path.join(root, file), { force: true })
  }
  globalThis.fetch = originalFetch
})

afterAll(() => {
  globalThis.fetch = originalFetch
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  fs.rmSync(root, { recursive: true, force: true })
})

test("expose les outils modernes dans le catalogue avec leurs schémas", async () => {
  await withToolbox(async (toolbox) => {
    const definitions = toolbox.definitions()
    const byName = new Map(definitions.map((definition) => [definition.function.name, definition.function]))
    for (const name of ["video_probe", "video_edit", "image_generate", "computer_use"]) {
      expect(byName.has(name)).toBe(true)
    }
    expect(byName.get("video_edit")?.parameters).toMatchObject({ required: ["action", "output"] })
    expect(byName.get("image_generate")?.parameters).toMatchObject({ required: ["prompt", "output"] })
    expect(byName.get("computer_use")?.parameters).toMatchObject({ required: ["action"] })
  })
})

test("video_probe formate les métadonnées retournées par ffprobe", async () => {
  const env = setupFakeMedia()
  makeInput("clip.mp4")
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "video_probe", { path: "clip.mp4" })
    expect(result.isError).toBe(false)
    expect(result.output).toContain("Fichier : clip.mp4")
    expect(result.output).toContain("durée 10.000 s")
    expect(result.output).toContain("h264 · 1920x1080 · 29.970 i/s")
    expect(result.output).toContain("aac · 48000 Hz · 2 canal(aux)")
    const probeArgs = env.probeCalls()[0]!
    expect(probeArgs).toContain("-print_format")
    expect(probeArgs).toContain("json")
    expect(probeArgs[probeArgs.length - 1]).toBe(path.join(workspace, "clip.mp4"))
  })
})

test("video_probe et video_edit signalent les fichiers et binaires manquants", async () => {
  await withToolbox(async (toolbox) => {
    const missing = await runTool(toolbox, "video_probe", { path: "absent.mp4" })
    expect(missing.isError).toBe(true)
    expect(missing.output).toContain("Média introuvable")

    makeInput("clip.mp4")
    process.env.TWOCODE_FFPROBE_PATH = path.join(root, "ffprobe-introuvable")
    const noBinary = await runTool(toolbox, "video_probe", { path: "clip.mp4" })
    expect(noBinary.isError).toBe(true)
    expect(noBinary.output).toContain("ffprobe introuvable")
    expect(noBinary.output).toContain("TWOCODE_FFPROBE_PATH")
  })
})

test("video_edit valide les arguments et confine les sorties au workspace", async () => {
  await withToolbox(async (toolbox) => {
    const missing = await runTool(toolbox, "video_edit", { action: "trim" })
    expect(missing.isError).toBe(true)
    expect(missing.output).toContain("Arguments invalides")

    const both = await runTool(toolbox, "video_edit", { action: "trim", input: "a.mp4", output: "b.mp4", end: 4, duration: 2 })
    expect(both.isError).toBe(true)
    expect(both.output).toContain("end ou duration")

    makeInput("a.mp4")
    const escape = await runTool(toolbox, "video_edit", { action: "trim", input: "a.mp4", output: "../escape.mp4" })
    expect(escape.isError).toBe(true)
    expect(escape.output).toContain("hors du workspace")

    const same = await runTool(toolbox, "video_edit", { action: "trim", input: "a.mp4", output: "a.mp4" })
    expect(same.isError).toBe(true)
    expect(same.output).toContain("différent des fichiers d'entrée")
  })
})

test("video_edit trim calcule la durée et construit une commande ffmpeg sûre", async () => {
  const env = setupFakeMedia({ duration: 10 })
  makeInput("input.mp4")
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "video_edit", {
      action: "trim",
      input: "input.mp4",
      output: "out/cut.mp4",
      start: 1.5,
      end: 4,
      crf: 20,
      preset: "fast",
    })
    expect(result.isError).toBe(false)
    expect(result.output).toContain("Extrait vidéo créé : out/cut.mp4")
    expect(fs.existsSync(path.join(workspace, "out", "cut.mp4"))).toBe(true)
    const args = env.ffmpegCalls()[0]!
    const inputAt = args.indexOf("-i")
    expect(args.slice(0, inputAt)).toEqual(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-ss", "1.5"])
    expect(args[inputAt + 1]).toBe(path.join(workspace, "input.mp4"))
    expect(args.slice(inputAt + 2, inputAt + 4)).toEqual(["-t", "2.5"])
    expect(args).toContain("libx264")
    expect(args).toContain("20")
    expect(args).toContain("fast")
    expect(args).toContain("192k")
    expect(args).toContain("+faststart")
    expect(args[args.length - 1]).toBe(path.join(workspace, "out", "cut.mp4"))
  })
})

test("video_edit concat normalise les clips, gère le silence et applique le fondu", async () => {
  const env = setupFakeMedia({ duration: 5, silentFileName: "silent.mp4" })
  makeInput("a.mp4")
  makeInput("silent.mp4")
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "video_edit", {
      action: "concat",
      inputs: ["a.mp4", "silent.mp4"],
      output: "montage.mp4",
      width: 1280,
      height: 720,
      fps: 30,
      transition: 1,
    })
    expect(result.isError).toBe(false)
    expect(result.output).toContain("Montage concaténé (2 clips) créé")
    const args = env.ffmpegCalls()[0]!
    const filter = args[args.indexOf("-filter_complex") + 1]!
    expect(filter).toContain("scale=1280:720:force_original_aspect_ratio=decrease")
    expect(filter).toContain("pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=black")
    expect(filter).toContain("fps=30")
    expect(filter).toContain("[0:a:0]aresample=48000")
    expect(filter).toContain("anullsrc=r=48000:cl=stereo,atrim=duration=5,asetpts=PTS-STARTPTS[a1]")
    expect(filter).toContain("[v0][v1]xfade=transition=fade:duration=1:offset=4[vx1]")
    expect(filter).toContain("[a0][a1]acrossfade=d=1:c1=tri:c2=tri[ax1]")
    expect(args).toContain("[vx1]")
    expect(args).toContain("[ax1]")
  })
})

test("video_edit refuse un fondu plus long que les clips et gère concat sans fondu", async () => {
  const env = setupFakeMedia({ duration: 1 })
  makeInput("a.mp4")
  makeInput("b.mp4")
  await withToolbox(async (toolbox) => {
    const tooShort = await runTool(toolbox, "video_edit", {
      action: "concat",
      inputs: ["a.mp4", "b.mp4"],
      output: "bad.mp4",
      transition: 2,
    })
    expect(tooShort.isError).toBe(true)
    expect(tooShort.output).toContain("trop court")
    expect(env.ffmpegCalls()).toHaveLength(0)

    const noTransition = await runTool(toolbox, "video_edit", {
      action: "concat",
      inputs: ["a.mp4", "b.mp4"],
      output: "simple.mp4",
      mute: true,
    })
    expect(noTransition.isError).toBe(false)
    const args = env.ffmpegCalls()[0]!
    const filter = args[args.indexOf("-filter_complex") + 1]!
    expect(filter).toContain("[v0][v1]concat=n=2:v=1:a=0[outv]")
    expect(filter).not.toContain("anullsrc")
    expect(args).toContain("-an")
    expect(args).not.toContain("[outa]")
  })
})

test("video_edit transform combine échelle, recadrage, rotation, vitesse et filtre audio", async () => {
  const env = setupFakeMedia({ duration: 10, audio: true })
  makeInput("input.mp4")
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "video_edit", {
      action: "transform",
      input: "input.mp4",
      output: "out.mp4",
      width: 640,
      cropWidth: 300,
      cropHeight: 200,
      cropX: 10,
      cropY: 20,
      rotate: 90,
      grayscale: true,
      speed: 2,
      fps: 24,
      mute: false,
    })
    expect(result.isError).toBe(false)
    const args = env.ffmpegCalls()[0]!
    const vf = args[args.indexOf("-vf") + 1]
    expect(vf).toBe("scale=640:-2,crop=300:200:10:20,transpose=1,hue=s=0,setpts=PTS/2,fps=24")
    expect(args[args.indexOf("-af") + 1]).toBe("atempo=2")
    expect(args).toContain("aac")
  })
})

test("video_edit text passe le texte par textfile, gère les caractères spéciaux et nettoie le fichier temporaire", async () => {
  const env = setupFakeMedia()
  makeInput("input.mp4")
  const textLog = path.join(root, "drawtext-content.txt")
  process.env.TW0CODE_FAKE_TEXT_LOG = textLog
  const text = "Bonjour: 100% 'test' — l'été\nseconde ligne"
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "video_edit", {
      action: "text",
      input: "input.mp4",
      output: "titre.mp4",
      text,
      start: 1,
      end: 3,
      textPosition: "top-left",
      fontSize: 36,
      fontColor: "yellow@0.9",
    })
    expect(result.isError).toBe(false)
    const args = env.ffmpegCalls()[0]!
    const vf = args[args.indexOf("-vf") + 1]!
    expect(vf).toMatch(/^drawtext=textfile='\.twocode-drawtext-[^']+\/texte\.txt'/)
    expect(vf).not.toContain("Bonjour")
    expect(vf).toContain("expansion=none")
    expect(vf).toContain("fontsize=36")
    expect(vf).toContain("fontcolor=yellow@0.9")
    expect(vf).toContain("x=40")
    expect(vf).toContain("y=40")
    expect(vf).toContain("enable='between(t,1,3)'")
    expect(fs.readFileSync(textLog, "utf8")).toBe(text)
    expect(fs.readdirSync(workspace).filter((name) => name.startsWith(".twocode-drawtext-"))).toEqual([])
  })
})

test("video_edit audio extrait, remplace ou coupe la piste audio", async () => {
  const env = setupFakeMedia({ audio: true })
  makeInput("input.mp4")
  makeInput("music.mp3")
  await withToolbox(async (toolbox) => {
    const extract = await runTool(toolbox, "video_edit", {
      action: "audio", input: "input.mp4", output: "audio.mp3", audioMode: "extract",
    })
    expect(extract.isError).toBe(false)
    expect(extract.output).toContain("Piste audio extraite : audio.mp3")
    const extractArgs = env.ffmpegCalls()[0]!
    expect(extractArgs).toContain("-vn")
    expect(extractArgs.slice(extractArgs.indexOf("-c:a"), extractArgs.indexOf("-c:a") + 4)).toEqual(["-c:a", "libmp3lame", "-q:a", "2"])

    const replace = await runTool(toolbox, "video_edit", {
      action: "audio", input: "input.mp4", output: "scored.mp4", audioMode: "replace", audio: "music.mp3",
    })
    expect(replace.isError).toBe(false)
    const replaceArgs = env.ffmpegCalls()[1]!
    expect(replaceArgs).toContain("-map")
    expect(replaceArgs).toContain("0:v:0")
    expect(replaceArgs).toContain("1:a:0")
    expect(replaceArgs).toContain("-shortest")

    const mute = await runTool(toolbox, "video_edit", {
      action: "audio", input: "input.mp4", output: "muet.mp4", audioMode: "mute",
    })
    expect(mute.isError).toBe(false)
    expect(env.ffmpegCalls()[2]).toContain("-an")

    const missingAudio = await runTool(toolbox, "video_edit", {
      action: "audio", input: "input.mp4", output: "bad.mp4", audioMode: "replace",
    })
    expect(missingAudio.isError).toBe(true)
    expect(missingAudio.output).toContain("audio requis")
  })
})

test("video_edit thumbnail extrait une image à un instant donné", async () => {
  const env = setupFakeMedia({ duration: 10 })
  makeInput("input.mp4")
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "video_edit", {
      action: "thumbnail", input: "input.mp4", output: "thumbs/mini.jpg", timestamp: 2, width: 320,
    })
    expect(result.isError).toBe(false)
    expect(result.output).toContain("Miniature extraite : thumbs/mini.jpg")
    const args = env.ffmpegCalls()[0]!
    const ssAt = args.indexOf("-ss")
    expect(args.slice(ssAt, ssAt + 4)).toEqual(["-ss", "2", "-i", path.join(workspace, "input.mp4")])
    expect(args).toContain("scale=320:-2")
    expect(args).toContain("-frames:v")
    expect(args).toContain("1")
    expect(args).toContain("-q:v")
  })
})

test("image_generate exige une clé API explicite et refuse les chemins hors workspace", async () => {
  await withToolbox(async (toolbox) => {
    const noKey = await runTool(toolbox, "image_generate", { prompt: "un chat", output: "chat.png" })
    expect(noKey.isError).toBe(true)
    expect(noKey.output).toContain("Aucune clé API image configurée")
    expect(noKey.output).toContain("OPENAI_IMAGE_API_KEY")
    expect(noKey.output).toContain("jeton OAuth ChatGPT")

    const escape = await runTool(toolbox, "image_generate", { prompt: "un chat", output: "../chat.png" })
    expect(escape.isError).toBe(true)
    expect(escape.output).toContain("hors du workspace")
  })
})

test("image_generate appelle l'API Images avec la clé env et enregistre le PNG", async () => {
  process.env.OPENAI_IMAGE_API_KEY = "test-image-secret"
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake-png-body")])
  const requests: Array<{ url: string; init?: RequestInit }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    requests.push({ url, init })
    if (url.endsWith("/images/generations")) {
      return new Response(JSON.stringify({ data: [{ b64_json: png.toString("base64"), revised_prompt: "un chat roux" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    if (url === "https://cdn.example.test/image.png") {
      return new Response(png, { status: 200, headers: { "content-type": "image/png" } })
    }
    throw new Error(`URL inattendue : ${url}`)
  }) as typeof fetch
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "image_generate", {
      prompt: "un chat roux",
      output: "assets/chat.png",
      size: "1024x1024",
      quality: "high",
    })
    expect(result.isError).toBe(false)
    expect(result.output).toContain("Image générée : assets/chat.png")
    expect(result.output).toContain("clé via OPENAI_IMAGE_API_KEY")
    expect(result.output).not.toContain("test-image-secret")
    expect(fs.readFileSync(path.join(workspace, "assets", "chat.png")).subarray(0, 8)).toEqual(png.subarray(0, 8))
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe("https://api.openai.com/v1/images/generations")
    expect((requests[0]!.init?.headers as Record<string, string>).Authorization).toBe("Bearer test-image-secret")
    const body = JSON.parse(String(requests[0]!.init?.body)) as Record<string, unknown>
    expect(body).toMatchObject({ model: "gpt-image-1", prompt: "un chat roux", n: 1, size: "1024x1024", quality: "high" })
    expect(body).not.toHaveProperty("output_format")
  })
})

test("image_generate utilise la clé OpenAI enregistrée, un base URL personnalisé et le format WebP", async () => {
  credentials.setSavedCredential("openai", "saved-image-secret")
  process.env.OPENAI_IMAGE_BASE_URL = "https://images.example.test/v1/"
  const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([1, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from("fake-webp")])
  const requests: Array<{ url: string; init?: RequestInit }> = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    requests.push({ url, init })
    if (url === "https://images.example.test/v1/images/generations") {
      return new Response(JSON.stringify({ data: [{ b64_json: webp.toString("base64") }] }), { status: 200 })
    }
    throw new Error(`URL inattendue : ${url}`)
  }) as typeof fetch
  await withToolbox(async (toolbox) => {
    const result = await runTool(toolbox, "image_generate", {
      prompt: "montagne",
      output: "montagne.webp",
      background: "transparent",
      model: "gpt-image-1.5",
    })
    expect(result.isError).toBe(false)
    expect(result.output).toContain("clé via clé OpenAI enregistrée localement")
    expect(result.output).not.toContain("saved-image-secret")
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe("https://images.example.test/v1/images/generations")
    expect((requests[0]!.init?.headers as Record<string, string>).Authorization).toBe("Bearer saved-image-secret")
    const body = JSON.parse(String(requests[0]!.init?.body)) as Record<string, unknown>
    expect(body).toMatchObject({ model: "gpt-image-1.5", output_format: "webp", background: "transparent" })
    expect(fs.existsSync(path.join(workspace, "montagne.webp"))).toBe(true)
  })
})

test("image_generate masque la clé dans les erreurs API et vérifie le format reçu", async () => {
  process.env.OPENAI_IMAGE_API_KEY = "very-secret-image-key"
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: { message: "clé refusée : very-secret-image-key" } }),
    { status: 401 },
  )) as typeof fetch
  await withToolbox(async (toolbox) => {
    const denied = await runTool(toolbox, "image_generate", { prompt: "test", output: "test.png" })
    expect(denied.isError).toBe(true)
    expect(denied.output).toContain("HTTP 401")
    expect(denied.output).not.toContain("very-secret-image-key")
    expect(denied.output).toContain("[clé masquée]")
  })

  globalThis.fetch = (async () => new Response(
    JSON.stringify({ data: [{ b64_json: Buffer.from("not-an-image").toString("base64") }] }),
    { status: 200 },
  )) as typeof fetch
  await withToolbox(async (toolbox) => {
    const invalid = await runTool(toolbox, "image_generate", { prompt: "test", output: "test.png" })
    expect(invalid.isError).toBe(true)
    expect(invalid.output).toContain("PNG/JPEG/WebP")
    expect(fs.existsSync(path.join(workspace, "test.png"))).toBe(false)
  })
})

test("computer_use est désactivé par défaut et s'active uniquement avec l'opt-in", async () => {
  expect(modern.computerUseEnabled({})).toBe(false)
  expect(modern.computerUseEnabled({ TWOCODE_COMPUTER_USE: "0" })).toBe(false)
  expect(modern.computerUseEnabled({ TWOCODE_COMPUTER_USE: "yes" })).toBe(true)
  expect(modern.computerUseEnabled({ TWOCODE_COMPUTER_USE: "TRUE" })).toBe(true)
  await withToolbox(async (toolbox) => {
    const disabled = await runTool(toolbox, "computer_use", { action: "list_windows" })
    expect(disabled.isError).toBe(true)
    expect(disabled.output).toContain("TWOCODE_COMPUTER_USE=1")
    expect(core.getModernToolStatus().computerUseEnabled).toBe(false)
  })
})

test("computer_use activé valide les actions et effectue une attente", async () => {
  process.env.TWOCODE_COMPUTER_USE = "1"
  await withToolbox(async (toolbox) => {
    const invalid = await runTool(toolbox, "computer_use", { action: "open_app" })
    expect(invalid.isError).toBe(true)
    expect(invalid.output).toContain("app requis")

    const invalidClick = await runTool(toolbox, "computer_use", { action: "click", x: 10 })
    expect(invalidClick.isError).toBe(true)
    expect(invalidClick.output).toContain("x et y requis")

    const waited = await runTool(toolbox, "computer_use", { action: "wait", milliseconds: 50 })
    expect(waited.isError).toBe(false)
    expect(waited.output).toContain("Attente terminée (50 ms)")
    expect(core.getModernToolStatus().computerUseEnabled).toBe(true)
  })
})

test("parseKeyCombo normalise modificateurs et touches", () => {
  expect(modern.parseKeyCombo("CTRL+SHIFT+S")).toEqual({ modifiers: ["ctrl", "shift"], key: "s" })
  expect(modern.parseKeyCombo("Alt+F4")).toEqual({ modifiers: ["alt"], key: "f4" })
  expect(modern.parseKeyCombo("ENTER")).toEqual({ modifiers: [], key: "enter" })
  expect(modern.parseKeyCombo("WIN+R")).toEqual({ modifiers: ["win"], key: "r" })
  expect(() => modern.parseKeyCombo("CTRL+UNKNOWN")).toThrow("Touche non prise en charge")
  expect(() => modern.parseKeyCombo("HYPER+S")).toThrow("Modificateur clavier inconnu")
})

test("les outils mutants respectent le mode lecture seule", async () => {
  process.env.OPENAI_IMAGE_API_KEY = "test-key"
  await withToolbox(async (toolbox) => {
    const readonly = await runTool(toolbox, "image_generate", { prompt: "test", output: "x.png" }, "readonly")
    expect(readonly.isError).toBe(true)
    expect(readonly.output).toContain("mode lecture seule")
  })
})

import fs from "node:fs"
import path from "node:path"
import { spawn as spawnDetachedNode } from "node:child_process"
import { z } from "zod"
import { getSavedCredential } from "./credentials"
import { ToolError } from "./tool-runtime"
import type { ToolContext, ToolDefinition, ToolRawResult } from "./tool-runtime"

const MAX_CAPTURE_BYTES = 50 * 1024 * 1024

function clip(text: string, max = 12_000): string {
  if (text.length <= max) return text
  return `${text.slice(0, max)}\n… [sortie tronquée : ${text.length - max} caractères masqués]`
}

function displayRel(rel: string): string {
  return rel.split(path.sep).join("/") || "."
}

function realpathOr(target: string): string {
  try {
    return fs.realpathSync.native(target)
  } catch {
    return target
  }
}

function resolveWorkspacePath(workspace: string, rawPath: string): { abs: string; rel: string } {
  if (typeof rawPath !== "string" || !rawPath.trim()) throw new ToolError("Chemin vide refusé.")
  if (rawPath.includes("\u0000")) throw new ToolError("Chemin invalide (octet nul).")
  const root = path.resolve(workspace)
  const abs = path.resolve(root, rawPath)
  const rel = path.relative(root, abs)
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ToolError(`Chemin refusé (hors du workspace) : ${rawPath}`)
  }
  const rootReal = realpathOr(root)
  let probe = abs
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  const probeReal = realpathOr(probe)
  const realRel = path.relative(rootReal, probeReal)
  if (probeReal !== rootReal && (realRel.startsWith("..") || path.isAbsolute(realRel))) {
    throw new ToolError(`Chemin refusé (lien symbolique hors du workspace) : ${rawPath}`)
  }
  return { abs, rel: displayRel(rel) }
}

function requireInputFile(workspace: string, rawPath: string, label = "Fichier"): { abs: string; rel: string } {
  const target = resolveWorkspacePath(workspace, rawPath)
  if (!fs.existsSync(target.abs)) throw new ToolError(`${label} introuvable : ${target.rel}`)
  if (!fs.statSync(target.abs).isFile()) throw new ToolError(`${label} n'est pas un fichier : ${target.rel}`)
  return target
}

function prepareOutputPath(workspace: string, rawPath: string, inputAbsPaths: string[] = []): { abs: string; rel: string } {
  const target = resolveWorkspacePath(workspace, rawPath)
  if (inputAbsPaths.some((input) => path.resolve(input) === path.resolve(target.abs))) {
    throw new ToolError(`Le fichier de sortie doit être différent des fichiers d'entrée : ${target.rel}`)
  }
  fs.mkdirSync(path.dirname(target.abs), { recursive: true })
  return target
}

function parseWith<T>(schema: z.ZodType<T>, args: unknown): T {
  const parsed = schema.safeParse(args)
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.length ? issue.path.join(".") : "arguments"}: ${issue.message}`)
      .join("; ")
    throw new ToolError(`Arguments invalides : ${details}`)
  }
  return parsed.data
}

// ---------------------------------------------------------------------------
// Exécution de binaires externes
// ---------------------------------------------------------------------------

interface ProcessResult {
  exitCode: number
  stdout: string
  stderr: string
  timedOut: boolean
  aborted: boolean
}

async function runProcess(
  command: string,
  args: string[],
  options: { cwd: string; signal?: AbortSignal; timeoutMs?: number; env?: Record<string, string | undefined> },
): Promise<ProcessResult> {
  if (options.signal?.aborted) throw new ToolError("Action annulée avant exécution.")
  const timeoutMs = options.timeoutMs ?? 120_000
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onAbort = () => controller.abort()
  options.signal?.addEventListener("abort", onAbort, { once: true })
  let proc: ReturnType<typeof Bun.spawn>
  try {
    proc = Bun.spawn({
      cmd: [command, ...args],
      cwd: options.cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, ...(options.env ?? {}) },
    })
  } catch (error) {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onAbort)
    throw new ToolError(`Impossible de lancer ${path.basename(command)} : ${error instanceof Error ? error.message : String(error)}`)
  }
  const onKill = () => {
    try {
      proc.kill()
    } catch {
      // Le processus est déjà terminé.
    }
  }
  controller.signal.addEventListener("abort", onKill, { once: true })
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout as ReadableStream<Uint8Array>).text(),
      new Response(proc.stderr as ReadableStream<Uint8Array>).text(),
      proc.exited,
    ])
    return { exitCode, stdout, stderr, timedOut, aborted: options.signal?.aborted === true }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onAbort)
    controller.signal.removeEventListener("abort", onKill)
  }
}

function findConfiguredBinary(
  envName: string,
  fallback: string,
  label: string,
  hint: string,
): string {
  const configured = process.env[envName]?.trim()
  if (configured) {
    const resolved = configured.includes("/") || configured.includes("\\") || path.isAbsolute(configured)
      ? configured
      : Bun.which(configured)
    if (!resolved || !fs.existsSync(resolved)) {
      throw new ToolError(`${label} introuvable (${envName}=${configured}). ${hint}`)
    }
    return resolved
  }
  const found = Bun.which(fallback)
  if (!found) throw new ToolError(`${label} introuvable dans le PATH. ${hint}`)
  return found
}

function ffprobeBinary(): string {
  return findConfiguredBinary(
    "TWOCODE_FFPROBE_PATH",
    "ffprobe",
    "ffprobe",
    "Installez ffmpeg/ffprobe (par ex. `winget install Gyan.FFmpeg`, `brew install ffmpeg`, `sudo apt install ffmpeg`) ou définissez TWOCODE_FFPROBE_PATH.",
  )
}

function ffmpegBinary(): string {
  return findConfiguredBinary(
    "TWOCODE_FFMPEG_PATH",
    "ffmpeg",
    "ffmpeg",
    "Installez ffmpeg (par ex. `winget install Gyan.FFmpeg`, `brew install ffmpeg`, `sudo apt install ffmpeg`) ou définissez TWOCODE_FFMPEG_PATH.",
  )
}

// ---------------------------------------------------------------------------
// Vidéo : ffprobe / ffmpeg
// ---------------------------------------------------------------------------

interface MediaInfo {
  duration: number
  hasVideo: boolean
  hasAudio: boolean
  width: number
  height: number
  fps: number
  videoCodec?: string
  audioCodec?: string
  formatNames?: string
  size?: number
  bitRate?: number
  channels?: number
  sampleRate?: number
}

function parseFiniteNumber(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

function parseFraction(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value !== "string") return undefined
  const [num, den] = value.split("/").map(Number)
  if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
    const result = num / den
    return Number.isFinite(result) && result > 0 ? result : undefined
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

async function probeMedia(absPath: string, cwd: string, signal?: AbortSignal): Promise<MediaInfo> {
  const probe = ffprobeBinary()
  const result = await runProcess(
    probe,
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absPath],
    { cwd, signal, timeoutMs: 30_000 },
  )
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout).trim()
    throw new ToolError(`ffprobe a échoué (code ${result.exitCode})${detail ? ` : ${clip(detail, 1500)}` : ""}`)
  }
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(result.stdout) as Record<string, unknown>
  } catch {
    throw new ToolError("ffprobe a retourné un JSON invalide.")
  }
  const streams = Array.isArray(parsed.streams) ? parsed.streams as Array<Record<string, unknown>> : []
  const format = parsed.format && typeof parsed.format === "object" ? parsed.format as Record<string, unknown> : {}
  const video = streams.find((stream) => stream.codec_type === "video")
  const audio = streams.find((stream) => stream.codec_type === "audio")
  const duration = parseFiniteNumber(format.duration)
    ?? parseFiniteNumber(video?.duration)
    ?? parseFiniteNumber(audio?.duration)
    ?? 0
  return {
    duration,
    hasVideo: Boolean(video),
    hasAudio: Boolean(audio),
    width: parseFiniteNumber(video?.width) ?? 0,
    height: parseFiniteNumber(video?.height) ?? 0,
    fps: parseFraction(video?.avg_frame_rate) ?? parseFraction(video?.r_frame_rate) ?? 0,
    ...(typeof video?.codec_name === "string" ? { videoCodec: video.codec_name } : {}),
    ...(typeof audio?.codec_name === "string" ? { audioCodec: audio.codec_name } : {}),
    ...(typeof format.format_name === "string" ? { formatNames: format.format_name } : {}),
    ...(parseFiniteNumber(format.size) !== undefined ? { size: parseFiniteNumber(format.size) } : {}),
    ...(parseFiniteNumber(format.bit_rate) !== undefined ? { bitRate: parseFiniteNumber(format.bit_rate) } : {}),
    ...(parseFiniteNumber(audio?.channels) !== undefined ? { channels: parseFiniteNumber(audio?.channels) } : {}),
    ...(parseFiniteNumber(audio?.sample_rate) !== undefined ? { sampleRate: parseFiniteNumber(audio?.sample_rate) } : {}),
  }
}

function formatMediaSummary(rel: string, info: MediaInfo): string {
  const lines = [`Fichier : ${rel}`]
  lines.push(
    `Format : ${info.formatNames ?? "inconnu"} · durée ${info.duration.toFixed(3)} s` +
    (info.size !== undefined ? ` · taille ${info.size} octets` : "") +
    (info.bitRate !== undefined ? ` · débit ${Math.round(info.bitRate / 1000)} kb/s` : ""),
  )
  if (info.hasVideo) {
    lines.push(
      `Vidéo : ${info.videoCodec ?? "inconnu"} · ${info.width}x${info.height}` +
      (info.fps > 0 ? ` · ${info.fps.toFixed(3)} i/s` : ""),
    )
  } else {
    lines.push("Vidéo : aucune")
  }
  if (info.hasAudio) {
    lines.push(
      `Audio : ${info.audioCodec ?? "inconnu"}` +
      (info.sampleRate ? ` · ${info.sampleRate} Hz` : "") +
      (info.channels ? ` · ${info.channels} canal(aux)` : ""),
    )
  } else {
    lines.push("Audio : aucun")
  }
  return lines.join("\n")
}

function fmtSeconds(value: number): string {
  return value.toFixed(3).replace(/\.?0+$/, "") || "0"
}

function videoCodecArgs(crf: number, preset: string): string[] {
  return ["-c:v", "libx264", "-preset", preset, "-crf", String(crf), "-pix_fmt", "yuv420p"]
}

function audioCodecArgs(): string[] {
  return ["-c:a", "aac", "-b:a", "192k"]
}

function faststartArgs(absOutput: string): string[] {
  return [".mp4", ".mov", ".m4v"].includes(path.extname(absOutput).toLowerCase()) ? ["-movflags", "+faststart"] : []
}

function escapeFilterValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/:/g, "\\:")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
}

function buildAtempoChain(speed: number): string {
  const parts: string[] = []
  let remaining = speed
  while (remaining > 2) {
    parts.push("atempo=2")
    remaining /= 2
  }
  while (remaining < 0.5) {
    parts.push("atempo=0.5")
    remaining /= 0.5
  }
  parts.push(`atempo=${remaining.toFixed(6).replace(/\.?0+$/, "")}`)
  return parts.join(",")
}

function resolveFontFile(workspace: string, raw: string): { abs: string; display: string } {
  if (raw.includes("\u0000")) throw new ToolError("Chemin de police invalide.")
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : resolveWorkspacePath(workspace, raw).abs
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new ToolError(`Police introuvable : ${raw}`)
  return { abs, display: raw }
}

function resultFromFfmpeg(rel: string, result: ProcessResult, context: string): ToolRawResult {
  if (result.aborted) return { title: rel, output: "Édition annulée par l'utilisateur.", isError: true }
  if (result.timedOut) return { title: rel, output: `${context} interrompu (timeout).`, isError: true }
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout).trim()
    return {
      title: rel,
      output: `ffmpeg a échoué (code ${result.exitCode})${detail ? ` :\n${clip(detail, 6000)}` : ""}`,
      isError: true,
    }
  }
  return { title: rel, output: `${context} : ${rel}` }
}

function describeOutput(rel: string, abs: string, prefix: string): string {
  if (!fs.existsSync(abs)) return `${prefix} : ${rel} (fichier de sortie introuvable après traitement)`
  const size = fs.statSync(abs).size
  if (size <= 0) return `${prefix} : ${rel} (fichier vide — vérifiez les paramètres)`
  return `${prefix} : ${rel} (${size} octets)`
}

const videoProbeSchema = z.object({
  path: z.string().min(1),
})

const videoEditSchema = z.object({
  action: z.enum(["trim", "concat", "transform", "text", "audio", "thumbnail"]),
  input: z.string().min(1).optional(),
  inputs: z.array(z.string().min(1)).min(2).max(20).optional(),
  output: z.string().min(1),
  start: z.number().finite().min(0).optional(),
  end: z.number().finite().positive().optional(),
  duration: z.number().finite().positive().optional(),
  width: z.number().int().min(16).max(7680).optional(),
  height: z.number().int().min(16).max(4320).optional(),
  fps: z.number().finite().min(1).max(120).optional(),
  cropWidth: z.number().int().min(2).max(7680).optional(),
  cropHeight: z.number().int().min(2).max(4320).optional(),
  cropX: z.number().int().min(0).max(7680).optional(),
  cropY: z.number().int().min(0).max(4320).optional(),
  rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  speed: z.number().finite().min(0.25).max(4).optional(),
  grayscale: z.boolean().optional(),
  mute: z.boolean().optional(),
  crf: z.number().int().min(0).max(51).optional(),
  preset: z.enum(["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower", "veryslow"]).optional(),
  text: z.string().min(1).max(2000).optional(),
  textPosition: z.enum(["top-left", "top", "top-right", "center", "bottom-left", "bottom", "bottom-right"]).optional(),
  fontSize: z.number().int().min(8).max(300).optional(),
  fontColor: z.string().regex(/^(?:[a-zA-Z]+|#[0-9a-fA-F]{6}|0x[0-9a-fA-F]{1,8})(?:@(?:0|1|0?\.\d+))?$/, "couleur invalide").optional(),
  fontFile: z.string().min(1).max(500).optional(),
  transition: z.number().finite().min(0).max(5).optional(),
  audioMode: z.enum(["extract", "replace", "mute"]).optional(),
  audio: z.string().min(1).optional(),
  timestamp: z.number().finite().min(0).optional(),
}).superRefine((value, ctx) => {
  const add = (message: string, field?: string) => ctx.addIssue({
    code: "custom",
    message,
    ...(field ? { path: [field] } : {}),
  })
  if (value.width !== undefined && value.width % 2 !== 0) add("width doit être pair pour H.264", "width")
  if (value.height !== undefined && value.height % 2 !== 0) add("height doit être pair pour H.264", "height")
  if (value.action === "trim") {
    if (!value.input) add("input requis pour trim", "input")
    if (value.end !== undefined && value.duration !== undefined) add("Utilisez end ou duration, pas les deux")
    if (value.end !== undefined && value.end <= (value.start ?? 0)) add("end doit être supérieur à start", "end")
  } else if (value.action === "concat") {
    if (!value.inputs) add("inputs (2 à 20 fichiers) requis pour concat", "inputs")
  } else if (value.action === "transform") {
    if (!value.input) add("input requis pour transform", "input")
    if ((value.cropWidth === undefined) !== (value.cropHeight === undefined)) add("cropWidth et cropHeight vont ensemble")
  } else if (value.action === "text") {
    if (!value.input) add("input requis pour text", "input")
    if (!value.text) add("text requis pour text", "text")
    if (value.end !== undefined && value.end <= (value.start ?? 0)) add("end doit être supérieur à start", "end")
  } else if (value.action === "audio") {
    if (!value.input) add("input requis pour audio", "input")
    if ((value.audioMode ?? "extract") === "replace" && !value.audio) add("audio requis pour audioMode=replace", "audio")
  } else if (value.action === "thumbnail") {
    if (!value.input) add("input requis pour thumbnail", "input")
  }
})

const videoProbeParameters = {
  type: "object",
  properties: {
    path: { type: "string", description: "Vidéo ou audio relatif au workspace" },
  },
  required: ["path"],
}

const videoEditParameters = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["trim", "concat", "transform", "text", "audio", "thumbnail"],
      description:
        "trim=extraire un segment; concat=assembler plusieurs clips normalisés avec fondu optionnel; transform=recadrer/redimensionner/pivoter/vitesse/grayscale/fps; text=incruster du texte (drawtext); audio=extraire/remplacer/couper l'audio; thumbnail=extraire une image à un instant.",
    },
    input: { type: "string", description: "Fichier source relatif au workspace (sauf concat)" },
    inputs: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 20, description: "Clips pour concat" },
    output: { type: "string", description: "Fichier de sortie relatif au workspace (différent des entrées)" },
    start: { type: "number", description: "Début en secondes (trim/text, défaut 0)" },
    end: { type: "number", description: "Fin en secondes (trim/text)" },
    duration: { type: "number", description: "Durée en secondes (trim; exclusif avec end)" },
    width: { type: "integer", description: "Largeur cible (paire) pour transform/concat" },
    height: { type: "integer", description: "Hauteur cible (paire) pour transform/concat" },
    fps: { type: "number", description: "Images par seconde (transform/concat)" },
    cropWidth: { type: "integer", description: "Largeur du recadrage (transform)" },
    cropHeight: { type: "integer", description: "Hauteur du recadrage (transform)" },
    cropX: { type: "integer", description: "Origine X du recadrage (défaut 0)" },
    cropY: { type: "integer", description: "Origine Y du recadrage (défaut 0)" },
    rotate: { type: "integer", enum: [0, 90, 180, 270], description: "Rotation en degrés (transform)" },
    speed: { type: "number", description: "Facteur de vitesse 0.25 à 4 (transform)" },
    grayscale: { type: "boolean", description: "Noir et blanc (transform)" },
    mute: { type: "boolean", description: "Supprimer l'audio" },
    crf: { type: "integer", description: "Qualité H.264 (0-51, défaut 18; plus bas = meilleure)" },
    preset: { type: "string", description: "Preset x264 (défaut medium)" },
    text: { type: "string", description: "Texte à incruster (action text)" },
    textPosition: { type: "string", enum: ["top-left", "top", "top-right", "center", "bottom-left", "bottom", "bottom-right"] },
    fontSize: { type: "integer", description: "Taille du texte (défaut 48)" },
    fontColor: { type: "string", description: "Couleur ffmpeg (défaut white, ex. #ffffff ou yellow@0.9)" },
    fontFile: { type: "string", description: "Police .ttf/.otf (chemin workspace ou absolu)" },
    transition: { type: "number", description: "Durée du fondu croisé pour concat (secondes, 0-5, défaut 0)" },
    audioMode: { type: "string", enum: ["extract", "replace", "mute"], description: "Action audio (défaut extract)" },
    audio: { type: "string", description: "Piste audio à intégrer pour audioMode=replace" },
    timestamp: { type: "number", description: "Instant de la miniature (secondes, défaut 0)" },
  },
  required: ["action", "output"],
}

async function runVideoEdit(args: unknown, ctx: ToolContext): Promise<ToolRawResult> {
  const a = parseWith(videoEditSchema, args)
  const cwd = path.resolve(ctx.session.workspace)
  const crf = a.crf ?? 18
  const preset = a.preset ?? "medium"

  if (a.action === "trim") {
    const input = requireInputFile(cwd, a.input!, "Vidéo d'entrée")
    const output = prepareOutputPath(cwd, a.output, [input.abs])
    const info = await probeMedia(input.abs, cwd, ctx.signal)
    if (!info.hasVideo) throw new ToolError("trim nécessite une entrée vidéo.")
    const start = a.start ?? 0
    const duration = a.duration ?? (a.end !== undefined ? a.end - start : undefined)
    const ffmpeg = ffmpegBinary()
    const ffArgs = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-ss", fmtSeconds(start), "-i", input.abs]
    if (duration !== undefined) ffArgs.push("-t", fmtSeconds(duration))
    ffArgs.push(...videoCodecArgs(crf, preset))
    if (a.mute || !info.hasAudio) ffArgs.push("-an")
    else ffArgs.push(...audioCodecArgs())
    ffArgs.push(...faststartArgs(output.abs), output.abs)
    const result = await runProcess(ffmpeg, ffArgs, { cwd, signal: ctx.signal, timeoutMs: 300_000 })
    const outcome = resultFromFfmpeg(output.rel, result, "Extrait vidéo créé")
    if (outcome.isError) return outcome
    return { ...outcome, output: describeOutput(output.rel, output.abs, "Extrait vidéo créé"), action: "created" }
  }

  if (a.action === "concat") {
    const inputs = a.inputs!.map((raw, index) => requireInputFile(cwd, raw, `Vidéo ${index + 1}`))
    const output = prepareOutputPath(cwd, a.output, inputs.map((entry) => entry.abs))
    const infos: MediaInfo[] = []
    for (const input of inputs) {
      const info = await probeMedia(input.abs, cwd, ctx.signal)
      if (!info.hasVideo) throw new ToolError(`Le fichier ${input.rel} ne contient pas de vidéo.`)
      if (!(info.duration > 0)) throw new ToolError(`Durée inconnue pour ${input.rel}.`)
      infos.push(info)
    }
    const transition = a.transition ?? 0
    if (transition > 0) {
      for (const [index, info] of infos.entries()) {
        if (info.duration <= transition + 0.05) {
          throw new ToolError(`Le clip ${index + 1} (${info.duration.toFixed(3)} s) est trop court pour un fondu de ${transition} s.`)
        }
      }
    }
    const width = a.width ?? Math.round((infos[0]!.width || 1280) / 2) * 2
    const height = a.height ?? Math.round((infos[0]!.height || 720) / 2) * 2
    const fps = a.fps ?? Math.max(1, Math.round(infos[0]!.fps || 30))
    const mute = a.mute === true
    const ffmpeg = ffmpegBinary()
    const ffArgs = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y"]
    for (const input of inputs) ffArgs.push("-i", input.abs)
    const chains: string[] = []
    for (let index = 0; index < infos.length; index++) {
      const duration = fmtSeconds(infos[index]!.duration)
      chains.push(
        `[${index}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p,trim=duration=${duration},setpts=PTS-STARTPTS[v${index}]`,
      )
      if (!mute) {
        if (infos[index]!.hasAudio) {
          chains.push(
            `[${index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${duration},asetpts=PTS-STARTPTS[a${index}]`,
          )
        } else {
          chains.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${duration},asetpts=PTS-STARTPTS[a${index}]`)
        }
      }
    }
    let outVideo = "v0"
    if (transition > 0) {
      let cumulative = infos[0]!.duration
      for (let index = 1; index < infos.length; index++) {
        const offset = Math.max(0, cumulative - transition)
        const label = `vx${index}`
        chains.push(`[${outVideo}][v${index}]xfade=transition=fade:duration=${fmtSeconds(transition)}:offset=${fmtSeconds(offset)}[${label}]`)
        outVideo = label
        cumulative = cumulative + infos[index]!.duration - transition
      }
    } else {
      chains.push(`${infos.map((_, index) => `[v${index}]`).join("")}concat=n=${infos.length}:v=1:a=0[outv]`)
      outVideo = "outv"
    }
    let outAudio = ""
    if (!mute) {
      if (transition > 0) {
        let current = "a0"
        for (let index = 1; index < infos.length; index++) {
          const label = `ax${index}`
          chains.push(`[${current}][a${index}]acrossfade=d=${fmtSeconds(transition)}:c1=tri:c2=tri[${label}]`)
          current = label
        }
        outAudio = current
      } else {
        chains.push(`${infos.map((_, index) => `[a${index}]`).join("")}concat=n=${infos.length}:v=0:a=1[outa]`)
        outAudio = "outa"
      }
    }
    ffArgs.push("-filter_complex", chains.join(";"), "-map", `[${outVideo}]`)
    if (!mute) ffArgs.push("-map", `[${outAudio}]`)
    ffArgs.push(...videoCodecArgs(crf, preset))
    if (mute) ffArgs.push("-an")
    else ffArgs.push(...audioCodecArgs())
    ffArgs.push(...faststartArgs(output.abs), output.abs)
    const result = await runProcess(ffmpeg, ffArgs, { cwd, signal: ctx.signal, timeoutMs: 600_000 })
    const outcome = resultFromFfmpeg(output.rel, result, `Montage concaténé (${infos.length} clips) créé`)
    if (outcome.isError) return outcome
    return { ...outcome, output: describeOutput(output.rel, output.abs, `Montage concaténé (${infos.length} clips) créé`), action: "created" }
  }

  if (a.action === "transform") {
    const input = requireInputFile(cwd, a.input!, "Vidéo d'entrée")
    const output = prepareOutputPath(cwd, a.output, [input.abs])
    const info = await probeMedia(input.abs, cwd, ctx.signal)
    if (!info.hasVideo) throw new ToolError("transform nécessite une entrée vidéo.")
    const videoFilters: string[] = []
    if (a.width !== undefined || a.height !== undefined) {
      videoFilters.push(`scale=${a.width ?? -2}:${a.height ?? -2}`)
    }
    if (a.cropWidth !== undefined && a.cropHeight !== undefined) {
      videoFilters.push(`crop=${a.cropWidth}:${a.cropHeight}:${a.cropX ?? 0}:${a.cropY ?? 0}`)
    }
    if (a.rotate === 90) videoFilters.push("transpose=1")
    else if (a.rotate === 180) videoFilters.push("hflip,vflip")
    else if (a.rotate === 270) videoFilters.push("transpose=2")
    if (a.grayscale) videoFilters.push("hue=s=0")
    const speed = a.speed ?? 1
    if (speed !== 1) videoFilters.push(`setpts=PTS/${fmtSeconds(speed)}`)
    if (a.fps !== undefined) videoFilters.push(`fps=${fmtSeconds(a.fps)}`)
    const audioFilters: string[] = []
    if (speed !== 1 && info.hasAudio && !a.mute) audioFilters.push(buildAtempoChain(speed))
    const ffmpeg = ffmpegBinary()
    const ffArgs = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", input.abs]
    if (videoFilters.length) ffArgs.push("-vf", videoFilters.join(","))
    if (audioFilters.length) ffArgs.push("-af", audioFilters.join(","))
    ffArgs.push(...videoCodecArgs(crf, preset))
    if (a.mute || !info.hasAudio) ffArgs.push("-an")
    else ffArgs.push(...audioCodecArgs())
    ffArgs.push(...faststartArgs(output.abs), output.abs)
    const result = await runProcess(ffmpeg, ffArgs, { cwd, signal: ctx.signal, timeoutMs: 600_000 })
    const outcome = resultFromFfmpeg(output.rel, result, "Transformations appliquées")
    if (outcome.isError) return outcome
    return { ...outcome, output: describeOutput(output.rel, output.abs, "Transformations appliquées"), action: "created" }
  }

  if (a.action === "text") {
    const input = requireInputFile(cwd, a.input!, "Vidéo d'entrée")
    const output = prepareOutputPath(cwd, a.output, [input.abs])
    const info = await probeMedia(input.abs, cwd, ctx.signal)
    if (!info.hasVideo) throw new ToolError("text nécessite une entrée vidéo.")
    const position = a.textPosition ?? "bottom"
    const positions: Record<string, { x: string; y: string }> = {
      "top-left": { x: "40", y: "40" },
      "top": { x: "(w-text_w)/2", y: "40" },
      "top-right": { x: "w-text_w-40", y: "40" },
      "center": { x: "(w-text_w)/2", y: "(h-text_h)/2" },
      "bottom-left": { x: "40", y: "h-text_h-40" },
      "bottom": { x: "(w-text_w)/2", y: "h-text_h-60" },
      "bottom-right": { x: "w-text_w-40", y: "h-text_h-40" },
    }
    const pos = positions[position]!
    const ffmpeg = ffmpegBinary()
    const tempDir = fs.mkdtempSync(path.join(cwd, ".twocode-drawtext-"))
    const textFile = path.join(tempDir, "texte.txt")
    fs.writeFileSync(textFile, a.text!, "utf8")
    const relativeTextFile = path.relative(cwd, textFile).split(path.sep).join("/")
    const filterParts = [
      `drawtext=textfile='${escapeFilterValue(relativeTextFile)}'`,
      "expansion=none",
      `fontsize=${a.fontSize ?? 48}`,
      `fontcolor=${a.fontColor ?? "white"}`,
      `x=${pos.x}`,
      `y=${pos.y}`,
      "box=1",
      "boxcolor=black@0.45",
      "boxborderw=12",
    ]
    if (a.fontFile) {
      const font = resolveFontFile(cwd, a.fontFile)
      filterParts.push(`fontfile='${escapeFilterValue(font.abs.split(path.sep).join("/"))}'`)
    }
    const start = a.start ?? 0
    if (a.start !== undefined || a.end !== undefined || a.duration !== undefined) {
      const end = a.end ?? (a.duration !== undefined ? start + a.duration : 1e9)
      filterParts.push(`enable='between(t,${fmtSeconds(start)},${fmtSeconds(end)})'`)
    }
    let result: ProcessResult
    try {
      const ffArgs = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", input.abs, "-vf", filterParts.join(":")]
      ffArgs.push(...videoCodecArgs(crf, preset))
      if (a.mute || !info.hasAudio) ffArgs.push("-an")
      else ffArgs.push(...audioCodecArgs())
      ffArgs.push(...faststartArgs(output.abs), output.abs)
      result = await runProcess(ffmpeg, ffArgs, { cwd, signal: ctx.signal, timeoutMs: 600_000 })
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
    const outcome = resultFromFfmpeg(output.rel, result, "Texte incrusté")
    if (outcome.isError) return outcome
    return { ...outcome, output: describeOutput(output.rel, output.abs, "Texte incrusté"), action: "created" }
  }

  if (a.action === "audio") {
    const input = requireInputFile(cwd, a.input!, "Média d'entrée")
    const output = prepareOutputPath(cwd, a.output, [input.abs])
    const info = await probeMedia(input.abs, cwd, ctx.signal)
    const mode = a.audioMode ?? "extract"
    const ffmpeg = ffmpegBinary()
    if (mode === "extract") {
      if (!info.hasAudio) throw new ToolError("Aucune piste audio dans le fichier d'entrée.")
      const ext = path.extname(output.abs).toLowerCase()
      const codecs: Record<string, string[]> = {
        ".mp3": ["-c:a", "libmp3lame", "-q:a", "2"],
        ".wav": ["-c:a", "pcm_s16le"],
        ".m4a": ["-c:a", "aac", "-b:a", "192k"],
        ".aac": ["-c:a", "aac", "-b:a", "192k"],
        ".flac": ["-c:a", "flac"],
        ".ogg": ["-c:a", "libvorbis", "-q:a", "5"],
        ".opus": ["-c:a", "libopus", "-b:a", "128k"],
      }
      const audioArgs = codecs[ext]
      if (!audioArgs) throw new ToolError("Extension audio non prise en charge (utilisez .mp3, .wav, .m4a, .aac, .flac, .ogg ou .opus).")
      const result = await runProcess(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", input.abs, "-vn", ...audioArgs, output.abs], { cwd, signal: ctx.signal, timeoutMs: 300_000 })
      const outcome = resultFromFfmpeg(output.rel, result, "Piste audio extraite")
      if (outcome.isError) return outcome
      return { ...outcome, output: describeOutput(output.rel, output.abs, "Piste audio extraite"), action: "created" }
    }
    if (mode === "replace") {
      const audioInput = requireInputFile(cwd, a.audio!, "Piste audio")
      if (!info.hasVideo) throw new ToolError("audioMode=replace nécessite une vidéo d'entrée.")
      const audioInfo = await probeMedia(audioInput.abs, cwd, ctx.signal)
      if (!audioInfo.hasAudio) throw new ToolError(`Le fichier ${audioInput.rel} ne contient pas d'audio.`)
      const ffArgs = [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-i", input.abs, "-i", audioInput.abs,
        "-map", "0:v:0", "-map", "1:a:0",
        ...videoCodecArgs(crf, preset), ...audioCodecArgs(), "-shortest",
        ...faststartArgs(output.abs), output.abs,
      ]
      const result = await runProcess(ffmpeg, ffArgs, { cwd, signal: ctx.signal, timeoutMs: 600_000 })
      const outcome = resultFromFfmpeg(output.rel, result, "Piste audio remplacée")
      if (outcome.isError) return outcome
      return { ...outcome, output: describeOutput(output.rel, output.abs, "Piste audio remplacée"), action: "created" }
    }
    if (!info.hasVideo) throw new ToolError("audioMode=mute nécessite une vidéo d'entrée.")
    const ffArgs = [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", input.abs,
      ...videoCodecArgs(crf, preset), "-an", ...faststartArgs(output.abs), output.abs,
    ]
    const result = await runProcess(ffmpeg, ffArgs, { cwd, signal: ctx.signal, timeoutMs: 600_000 })
    const outcome = resultFromFfmpeg(output.rel, result, "Audio retiré")
    if (outcome.isError) return outcome
    return { ...outcome, output: describeOutput(output.rel, output.abs, "Audio retiré"), action: "created" }
  }

  // thumbnail
  const input = requireInputFile(cwd, a.input!, "Vidéo d'entrée")
  const output = prepareOutputPath(cwd, a.output, [input.abs])
  const ext = path.extname(output.abs).toLowerCase()
  if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
    throw new ToolError("La miniature doit être un fichier .png, .jpg, .jpeg ou .webp.")
  }
  const info = await probeMedia(input.abs, cwd, ctx.signal)
  if (!info.hasVideo) throw new ToolError("Aucune vidéo dans le fichier d'entrée.")
  const timestamp = a.timestamp ?? 0
  if (info.duration > 0 && timestamp >= info.duration) {
    throw new ToolError(`timestamp (${timestamp} s) hors de la vidéo (${info.duration.toFixed(3)} s).`)
  }
  const ffArgs = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-ss", fmtSeconds(timestamp), "-i", input.abs]
  if (a.width !== undefined) ffArgs.push("-vf", `scale=${a.width}:-2`)
  ffArgs.push("-frames:v", "1", "-an")
  if (ext === ".jpg" || ext === ".jpeg") ffArgs.push("-q:v", "2")
  ffArgs.push(output.abs)
  const ffmpeg = ffmpegBinary()
  const result = await runProcess(ffmpeg, ffArgs, { cwd, signal: ctx.signal, timeoutMs: 120_000 })
  const outcome = resultFromFfmpeg(output.rel, result, "Miniature extraite")
  if (outcome.isError) return outcome
  return { ...outcome, output: describeOutput(output.rel, output.abs, "Miniature extraite"), action: "created" }
}

// ---------------------------------------------------------------------------
// Génération d'image (API Images compatible OpenAI, clé explicite uniquement)
// ---------------------------------------------------------------------------

const imageGenerateSchema = z.object({
  prompt: z.string().min(1).max(32_000),
  output: z.string().min(1),
  model: z.string().min(1).max(120).optional(),
  size: z.enum(["auto", "1024x1024", "1024x1536", "1536x1024"]).optional(),
  quality: z.enum(["auto", "low", "medium", "high"]).optional(),
  background: z.enum(["auto", "opaque", "transparent"]).optional(),
})

const imageGenerateParameters = {
  type: "object",
  properties: {
    prompt: { type: "string", description: "Description détaillée de l'image à générer" },
    output: { type: "string", description: "Chemin de sortie .png, .jpg/.jpeg ou .webp dans le workspace" },
    model: { type: "string", description: "Modèle Images (défaut gpt-image-1)" },
    size: { type: "string", enum: ["auto", "1024x1024", "1024x1536", "1536x1024"], description: "Dimensions demandées" },
    quality: { type: "string", enum: ["auto", "low", "medium", "high"], description: "Qualité demandée" },
    background: { type: "string", enum: ["auto", "opaque", "transparent"], description: "Arrière-plan (PNG/WebP)" },
  },
  required: ["prompt", "output"],
}

function imageConfig(): { apiKey: string; baseURL: string; source: string } {
  const dedicated = process.env.OPENAI_IMAGE_API_KEY?.trim()
  const standard = process.env.OPENAI_API_KEY?.trim()
  const saved = dedicated || standard ? undefined : getSavedCredential("openai")
  const apiKey = dedicated || standard || saved
  if (!apiKey) {
    throw new ToolError(
      "Aucune clé API image configurée. Définissez OPENAI_IMAGE_API_KEY (ou OPENAI_API_KEY) ou enregistrez une clé OpenAI avec `2code auth login openai`. Le jeton OAuth ChatGPT n'est pas utilisé pour l'API Images.",
    )
  }
  const baseURL = (process.env.OPENAI_IMAGE_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "")
  const source = dedicated ? "OPENAI_IMAGE_API_KEY" : standard ? "OPENAI_API_KEY" : "clé OpenAI enregistrée localement"
  return { apiKey, baseURL, source }
}

function imageMagic(buffer: Buffer): "png" | "jpeg" | "webp" | undefined {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png"
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg"
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp"
  return undefined
}

async function runImageGenerate(args: unknown, ctx: ToolContext): Promise<ToolRawResult> {
  const a = parseWith(imageGenerateSchema, args)
  const cwd = path.resolve(ctx.session.workspace)
  const output = prepareOutputPath(cwd, a.output)
  const ext = path.extname(output.abs).toLowerCase()
  const format = ext === ".png" ? "png" : ext === ".jpg" || ext === ".jpeg" ? "jpeg" : ext === ".webp" ? "webp" : undefined
  if (!format) throw new ToolError("La sortie image doit être un fichier .png, .jpg, .jpeg ou .webp.")
  const config = imageConfig()
  const model = a.model ?? "gpt-image-1"
  const body: Record<string, unknown> = { model, prompt: a.prompt, n: 1 }
  if (a.size) body.size = a.size
  if (a.quality) body.quality = a.quality
  if (a.background) body.background = a.background
  if (format !== "png") body.output_format = format
  const timeout = AbortSignal.timeout(180_000)
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout
  let response: Response
  try {
    response = await fetch(`${config.baseURL}/images/generations`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    throw new ToolError(`Échec de l'appel Images : ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) {
    const raw = await response.text().catch(() => "")
    const safe = raw.split(config.apiKey).join("[clé masquée]")
    throw new ToolError(`API Images refusée (HTTP ${response.status})${safe.trim() ? ` : ${clip(safe.trim(), 1200)}` : ""}`)
  }
  let payload: { data?: Array<{ b64_json?: unknown; url?: unknown; revised_prompt?: unknown }> }
  try {
    payload = await response.json() as typeof payload
  } catch {
    throw new ToolError("Réponse Images invalide (JSON attendu).")
  }
  const item = Array.isArray(payload.data) ? payload.data[0] : undefined
  if (!item) throw new ToolError("Réponse Images vide ou invalide.")
  let bytes: Buffer
  if (typeof item.b64_json === "string" && item.b64_json.length > 0) {
    bytes = Buffer.from(item.b64_json, "base64")
  } else if (typeof item.url === "string" && /^https?:\/\//i.test(item.url)) {
    let imageResponse: Response
    try {
      imageResponse = await fetch(item.url, { signal })
    } catch (error) {
      throw new ToolError(`Téléchargement de l'image échoué : ${error instanceof Error ? error.message : String(error)}`)
    }
    if (!imageResponse.ok) throw new ToolError(`Téléchargement de l'image refusé (HTTP ${imageResponse.status}).`)
    const declared = Number(imageResponse.headers.get("content-length") ?? "0")
    if (declared > MAX_CAPTURE_BYTES) throw new ToolError("Image refusée : plus de 50 MiB.")
    bytes = Buffer.from(await imageResponse.arrayBuffer())
  } else {
    throw new ToolError("La réponse Images ne contient ni b64_json ni URL exploitable.")
  }
  if (bytes.length === 0) throw new ToolError("L'API Images a renvoyé une image vide.")
  if (bytes.length > MAX_CAPTURE_BYTES) throw new ToolError("Image refusée : plus de 50 MiB.")
  const actual = imageMagic(bytes)
  if (!actual) throw new ToolError("Les octets reçus ne sont pas une image PNG/JPEG/WebP reconnue.")
  if (actual !== format) throw new ToolError(`Format d'image inattendu : reçu ${actual}, attendu ${format} (extension ${ext}).`)
  fs.writeFileSync(output.abs, bytes)
  const revised = typeof item.revised_prompt === "string" && item.revised_prompt.trim()
    ? `\nPrompt révisé : ${clip(item.revised_prompt.trim(), 800)}`
    : ""
  return {
    title: output.rel,
    output: `Image générée : ${output.rel} (${format}, ${bytes.length} octets, modèle ${model}, clé via ${config.source}).${revised}`,
    action: "created",
  }
}

// ---------------------------------------------------------------------------
// Pilotage du bureau (opt-in strict)
// ---------------------------------------------------------------------------

export function computerUseEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const raw = env.TWOCODE_COMPUTER_USE?.trim().toLowerCase()
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on"
}

const COMPUTER_USE_HELP =
  "Pilotage du bureau désactivé. Définissez TWOCODE_COMPUTER_USE=1 pour l'autoriser (outil sensible : captures d'écran, clavier et souris). Utilisez de préférence une session avec permissions explicites."

const computerUseSchema = z.object({
  action: z.enum(["screenshot", "list_windows", "open_app", "focus_window", "click", "type_text", "press_key", "wait"]),
  output: z.string().min(1).optional(),
  app: z.string().min(1).max(260).optional(),
  args: z.array(z.string().max(500)).max(20).optional(),
  title: z.string().min(1).max(240).optional(),
  x: z.number().int().min(0).max(100_000).optional(),
  y: z.number().int().min(0).max(100_000).optional(),
  button: z.enum(["left", "right", "middle"]).optional(),
  clicks: z.number().int().min(1).max(3).optional(),
  text: z.string().min(1).max(10_000).optional(),
  keys: z.string().min(1).max(80).optional(),
  milliseconds: z.number().int().min(50).max(30_000).optional(),
  ocr: z.boolean().optional(),
}).superRefine((value, ctx) => {
  const add = (message: string, field?: string) => ctx.addIssue({ code: "custom", message, ...(field ? { path: [field] } : {}) })
  if (value.action === "open_app" && !value.app) add("app requis pour open_app", "app")
  if (value.action === "focus_window" && !value.title) add("title requis pour focus_window", "title")
  if (value.action === "click" && (value.x === undefined || value.y === undefined)) add("x et y requis pour click")
  if (value.action === "type_text" && !value.text) add("text requis pour type_text", "text")
  if (value.action === "press_key" && !value.keys) add("keys requis pour press_key", "keys")
})

const computerUseParameters = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["screenshot", "list_windows", "open_app", "focus_window", "click", "type_text", "press_key", "wait"],
      description:
        "screenshot=capture l'écran (fichier PNG + OCR si tesseract disponible); list_windows=liste les fenêtres; open_app=lance une application; focus_window=met au premier plan; click=souris aux coordonnées; type_text=saisit du texte; press_key=raccourci clavier (ex. CTRL+S); wait=pause.",
    },
    output: { type: "string", description: "Chemin PNG de capture (screenshot; défaut screenshots/screen-<horodatage>.png)" },
    app: { type: "string", description: "Exécutable ou nom d'application (open_app)" },
    args: { type: "array", items: { type: "string" }, description: "Arguments de l'application (open_app)" },
    title: { type: "string", description: "Titre de fenêtre ou nom d'application à activer (focus_window)" },
    x: { type: "integer", description: "Coordonnée X écran (click)" },
    y: { type: "integer", description: "Coordonnée Y écran (click)" },
    button: { type: "string", enum: ["left", "right", "middle"], description: "Bouton souris (défaut left)" },
    clicks: { type: "integer", description: "Nombre de clics 1-3 (défaut 1)" },
    text: { type: "string", description: "Texte à saisir dans la fenêtre active (type_text)" },
    keys: { type: "string", description: "Combinaison clavier, ex. CTRL+S, ENTER, ALT+F4 (press_key)" },
    milliseconds: { type: "integer", description: "Durée d'attente 50-30000 ms (wait, défaut 1000)" },
    ocr: { type: "boolean", description: "Lancer tesseract sur la capture si disponible (défaut true)" },
  },
  required: ["action"],
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function encodePowerShell(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64")
}

function powershellBinary(): string {
  return Bun.which("powershell.exe") ?? Bun.which("pwsh") ?? Bun.which("powershell") ?? "powershell.exe"
}

async function runPowerShell(
  script: string,
  cwd: string,
  signal?: AbortSignal,
  extraEnv?: Record<string, string>,
  timeoutMs = 30_000,
): Promise<ProcessResult> {
  const binary = powershellBinary()
  const result = await runProcess(
    binary,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encodePowerShell(script)],
    { cwd, signal, timeoutMs, ...(extraEnv ? { env: extraEnv } : {}) },
  )
  return result
}

async function runOsascript(lines: string[], args: string[], cwd: string, signal?: AbortSignal): Promise<ProcessResult> {
  const binary = Bun.which("osascript")
  if (!binary) throw new ToolError("osascript introuvable (macOS requis).")
  const cmdArgs = lines.flatMap((line) => ["-e", line])
  if (args.length) cmdArgs.push("--", ...args)
  return runProcess(binary, cmdArgs, { cwd, signal, timeoutMs: 30_000 })
}

function requireProcessOk(result: ProcessResult, label: string): string {
  if (result.aborted) throw new ToolError(`${label} annulé.`)
  if (result.timedOut) throw new ToolError(`${label} interrompu (timeout).`)
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout).trim()
    throw new ToolError(`${label} a échoué (code ${result.exitCode})${detail ? ` : ${clip(detail, 1500)}` : ""}`)
  }
  return result.stdout.trim()
}

function requireCommand(name: string, hint: string): string {
  const found = Bun.which(name)
  if (!found) throw new ToolError(`${name} introuvable. ${hint}`)
  return found
}

const KEY_ALIASES: Record<string, string> = {
  enter: "enter", return: "enter", tab: "tab", esc: "escape", escape: "escape",
  backspace: "backspace", del: "delete", delete: "delete", space: "space",
  up: "up", down: "down", left: "left", right: "right", home: "home", end: "end",
  pageup: "pageup", pagedown: "pagedown", insert: "insert", ins: "insert",
  printscreen: "printscreen", prtsc: "printscreen", pause: "pause", capslock: "capslock",
  f1: "f1", f2: "f2", f3: "f3", f4: "f4", f5: "f5", f6: "f6",
  f7: "f7", f8: "f8", f9: "f9", f10: "f10", f11: "f11", f12: "f12",
}

export function parseKeyCombo(combo: string): { modifiers: string[]; key: string } {
  const parts = combo.split("+").map((part) => part.trim().toLowerCase()).filter(Boolean)
  if (!parts.length) throw new ToolError("Combinaison clavier vide.")
  const rawKey = parts.pop()!
  const aliases: Record<string, string> = {
    ctrl: "ctrl", control: "ctrl", shift: "shift", alt: "alt", option: "alt",
    cmd: "meta", command: "meta", meta: "meta", super: "meta", win: "win", windows: "win",
  }
  const modifiers: string[] = []
  for (const part of parts) {
    const modifier = aliases[part]
    if (!modifier) throw new ToolError(`Modificateur clavier inconnu : ${part}`)
    if (!modifiers.includes(modifier)) modifiers.push(modifier)
  }
  let key = KEY_ALIASES[rawKey]
  if (!key) {
    if (/^[a-z0-9]$/.test(rawKey)) key = rawKey
    else throw new ToolError(`Touche non prise en charge : ${rawKey}`)
  }
  return { modifiers, key }
}

function sendKeysSyntax(combo: string): string {
  const parsed = parseKeyCombo(combo)
  let prefix = ""
  for (const modifier of parsed.modifiers) {
    if (modifier === "ctrl") prefix += "^"
    else if (modifier === "shift") prefix += "+"
    else if (modifier === "alt") prefix += "%"
    else throw new ToolError("La touche Windows/Meta n'est pas prise en charge par SendKeys sous Windows.")
  }
  const map: Record<string, string> = {
    enter: "{ENTER}", tab: "{TAB}", escape: "{ESC}", backspace: "{BACKSPACE}", delete: "{DELETE}",
    space: " ", up: "{UP}", down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}", home: "{HOME}",
    end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}", insert: "{INSERT}", printscreen: "{PRTSC}",
    pause: "{PAUSE}", capslock: "{CAPSLOCK}",
  }
  const key = map[parsed.key] ?? (/^f\d{1,2}$/.test(parsed.key) ? `{${parsed.key.toUpperCase()}}` : parsed.key)
  return `${prefix}${key}`
}

function appleScriptModifiers(modifiers: string[]): string {
  const names = modifiers.map((modifier) => {
    if (modifier === "ctrl") return "control down"
    if (modifier === "alt") return "option down"
    if (modifier === "shift") return "shift down"
    if (modifier === "meta") return "command down"
    if (modifier === "win") return "command down"
    return "control down"
  })
  return names.length ? ` using {${names.join(", ")}}` : ""
}

function linuxKeyName(key: string): string {
  const map: Record<string, string> = {
    enter: "Return", escape: "Escape", tab: "Tab", backspace: "BackSpace", delete: "Delete", space: "space",
    up: "Up", down: "Down", left: "Left", right: "Right", home: "Home", end: "End",
    pageup: "Prior", pagedown: "Next", insert: "Insert", printscreen: "Print", pause: "Pause", capslock: "Caps_Lock",
  }
  return map[key] ?? key
}

async function launchDetached(command: string, args: string[], cwd: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let settled = false
    let child: ReturnType<typeof spawnDetachedNode>
    try {
      child = spawnDetachedNode(command, args, { cwd, detached: true, stdio: "ignore", env: process.env })
    } catch (error) {
      reject(new ToolError(`Lancement impossible : ${error instanceof Error ? error.message : String(error)}`))
      return
    }
    child.once("error", (error) => {
      if (settled) return
      settled = true
      reject(new ToolError(`Lancement impossible : ${error.message}`))
    })
    child.once("spawn", () => {
      if (settled) return
      settled = true
      child.unref()
      resolve(child.pid ?? 0)
    })
  })
}

function permissionTitle(args: unknown): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "Piloter l’ordinateur"
  const action = String((args as Record<string, unknown>).action ?? "")
  const labels: Record<string, string> = {
    screenshot: "Capturer l’écran", list_windows: "Lister les fenêtres", open_app: "Ouvrir une application",
    focus_window: "Activer une fenêtre", click: "Cliquer sur l’écran", type_text: "Saisir du texte",
    press_key: "Envoyer un raccourci clavier", wait: "Attendre",
  }
  return labels[action] ?? "Piloter l’ordinateur"
}

async function runComputerUse(args: unknown, ctx: ToolContext): Promise<ToolRawResult> {
  if (!computerUseEnabled()) throw new ToolError(COMPUTER_USE_HELP)
  const a = parseWith(computerUseSchema, args)
  const cwd = path.resolve(ctx.session.workspace)
  const signal = ctx.signal

  if (a.action === "wait") {
    const ms = a.milliseconds ?? 1000
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort)
        resolve()
      }, ms)
      const onAbort = () => {
        clearTimeout(timer)
        reject(new ToolError("Attente annulée par l'utilisateur."))
      }
      if (signal?.aborted) {
        clearTimeout(timer)
        reject(new ToolError("Attente annulée par l'utilisateur."))
        return
      }
      signal?.addEventListener("abort", onAbort, { once: true })
    })
    return { title: `${ms} ms`, output: `Attente terminée (${ms} ms).` }
  }

  if (a.action === "screenshot") {
    const target = a.output
      ? prepareOutputPath(cwd, a.output)
      : prepareOutputPath(cwd, path.join("screenshots", `screen-${new Date().toISOString().replace(/[:.]/g, "-")}.png`))
    if (path.extname(target.abs).toLowerCase() !== ".png") throw new ToolError("La capture doit être un fichier .png.")
    let result: ProcessResult
    if (process.platform === "win32") {
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "Add-Type -AssemblyName System.Drawing",
        "Add-Type @\"",
        "using System;",
        "using System.Runtime.InteropServices;",
        "public class TwocodeDpi {",
        "  [DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();",
        "}",
        "\"@",
        "[TwocodeDpi]::SetProcessDPIAware() | Out-Null",
        "$b = [System.Windows.Forms.SystemInformation]::VirtualScreen",
        "$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height",
        "$g = [System.Drawing.Graphics]::FromImage($bmp)",
        "$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)",
        `$bmp.Save(${psQuote(target.abs)}, [System.Drawing.Imaging.ImageFormat]::Png)`,
        "$g.Dispose()",
        "$bmp.Dispose()",
      ].join("\n")
      result = await runPowerShell(script, cwd, signal)
    } else if (process.platform === "darwin") {
      const binary = requireCommand("screencapture", "Commande macOS screencapture introuvable.")
      result = await runProcess(binary, ["-x", target.abs], { cwd, signal, timeoutMs: 30_000 })
    } else {
      const gnome = Bun.which("gnome-screenshot")
      const scrot = Bun.which("scrot")
      const importCmd = Bun.which("import")
      if (gnome) result = await runProcess(gnome, ["-f", target.abs], { cwd, signal, timeoutMs: 30_000 })
      else if (scrot) result = await runProcess(scrot, [target.abs], { cwd, signal, timeoutMs: 30_000 })
      else if (importCmd) result = await runProcess(importCmd, ["-window", "root", target.abs], { cwd, signal, timeoutMs: 30_000 })
      else throw new ToolError("Aucun outil de capture trouvé (installez gnome-screenshot, scrot ou ImageMagick import).")
    }
    requireProcessOk(result, "Capture d'écran")
    if (!fs.existsSync(target.abs) || fs.statSync(target.abs).size === 0) {
      throw new ToolError("La capture d'écran n'a produit aucun fichier exploitable.")
    }
    const size = fs.statSync(target.abs).size
    let ocrText = ""
    if (a.ocr !== false) {
      const tesseract = Bun.which("tesseract")
      if (tesseract) {
        try {
          const ocr = await runProcess(tesseract, [target.abs, "stdout"], { cwd, signal, timeoutMs: 30_000 })
          if (ocr.exitCode === 0 && ocr.stdout.trim()) ocrText = `\nTexte OCR :\n${clip(ocr.stdout.trim(), 6000)}`
          else if (ocr.exitCode !== 0) ocrText = "\nOCR indisponible ou sans texte exploitable."
        } catch (error) {
          ocrText = `\nOCR échoué : ${error instanceof Error ? error.message : String(error)}`
        }
      } else {
        ocrText = "\nOCR indisponible (installez tesseract pour extraire le texte de l'écran)."
      }
    }
    return {
      title: target.rel,
      output: `Capture d'écran enregistrée : ${target.rel} (${size} octets).${ocrText}`,
      action: "created",
    }
  }

  if (a.action === "list_windows") {
    let output = ""
    if (process.platform === "win32") {
      const script = [
        "$items = Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } | Select-Object -First 80 Id, ProcessName, MainWindowTitle",
        "if (-not $items) { exit 0 }",
        "$items | ConvertTo-Json -Compress",
      ].join("; ")
      const result = await runPowerShell(script, cwd, signal)
      const raw = requireProcessOk(result, "Liste des fenêtres")
      if (!raw) return { title: "Fenêtres", output: "Aucune fenêtre visible." }
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown> | Array<Record<string, unknown>>
        const rows = Array.isArray(parsed) ? parsed : [parsed]
        output = rows.map((row) => `${String(row.Id ?? "?")}  ${String(row.ProcessName ?? "?")} — ${String(row.MainWindowTitle ?? "")}`).join("\n")
      } catch {
        output = raw
      }
    } else if (process.platform === "darwin") {
      const script = [
        "on run argv",
        "tell application \"System Events\"",
        "set out to \"\"",
        "repeat with p in (every application process whose visible is true)",
        "try",
        "repeat with w in (every window of p)",
        "set out to out & (name of p as text) & \" — \" & (name of w as text) & linefeed",
        "end repeat",
        "end try",
        "end repeat",
        "return out",
        "end tell",
        "end run",
      ]
      const result = await runOsascript(script, [], cwd, signal)
      output = requireProcessOk(result, "Liste des fenêtres") || "Aucune fenêtre visible."
    } else {
      const wmctrl = requireCommand("wmctrl", "Installez wmctrl pour lister les fenêtres sous Linux.")
      const result = await runProcess(wmctrl, ["-lp"], { cwd, signal, timeoutMs: 15_000 })
      output = requireProcessOk(result, "Liste des fenêtres") || "Aucune fenêtre visible."
    }
    return { title: "Fenêtres visibles", output: clip(output, 8000) }
  }

  if (a.action === "open_app") {
    const extraArgs = a.args ?? []
    let pid = 0
    if (process.platform === "darwin") {
      const open = requireCommand("open", "Commande macOS open introuvable.")
      pid = await launchDetached(open, ["-a", a.app!, ...(extraArgs.length ? ["--args", ...extraArgs] : [])], cwd)
    } else {
      const command = a.app!
      if (command.includes("\u0000") || extraArgs.some((arg) => arg.includes("\u0000"))) throw new ToolError("Argument d'application invalide.")
      pid = await launchDetached(command, extraArgs, cwd)
    }
    return { title: a.app!, output: `Application lancée : ${a.app}${pid ? ` (PID ${pid})` : ""}.` }
  }

  if (a.action === "focus_window") {
    if (process.platform === "win32") {
      const script = [
        "$ws = New-Object -ComObject WScript.Shell",
        `if ($ws.AppActivate(${psQuote(a.title!)})) { 'ok' } else { exit 3 }`,
      ].join("; ")
      const result = await runPowerShell(script, cwd, signal)
      if (result.exitCode === 3) throw new ToolError(`Fenêtre introuvable ou non activable : ${a.title}`)
      requireProcessOk(result, "Activation de fenêtre")
    } else if (process.platform === "darwin") {
      const script = [
        "on run argv",
        "tell application \"System Events\"",
        "set targetProcess to first application process whose name contains (item 1 of argv)",
        "set frontmost of targetProcess to true",
        "end tell",
        "end run",
      ]
      const result = await runOsascript(script, [a.title!], cwd, signal)
      requireProcessOk(result, "Activation de fenêtre")
    } else {
      const wmctrl = requireCommand("wmctrl", "Installez wmctrl pour activer une fenêtre sous Linux.")
      const result = await runProcess(wmctrl, ["-a", a.title!], { cwd, signal, timeoutMs: 15_000 })
      requireProcessOk(result, "Activation de fenêtre")
    }
    return { title: a.title!, output: `Fenêtre activée : ${a.title}.` }
  }

  if (a.action === "click") {
    const x = a.x!
    const y = a.y!
    const button = a.button ?? "left"
    const clicks = a.clicks ?? 1
    if (process.platform === "win32") {
      const down = button === "left" ? 0x0002 : button === "right" ? 0x0008 : 0x0020
      const up = button === "left" ? 0x0004 : button === "right" ? 0x0010 : 0x0040
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "Add-Type @\"",
        "using System;",
        "using System.Runtime.InteropServices;",
        "public class TwocodeMouse {",
        "  [DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();",
        "  [DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y);",
        "  [DllImport(\"user32.dll\")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);",
        "}",
        "\"@",
        "[TwocodeMouse]::SetProcessDPIAware() | Out-Null",
        `[TwocodeMouse]::SetCursorPos(${x}, ${y}) | Out-Null`,
        "Start-Sleep -Milliseconds 80",
        `for ($i = 0; $i -lt ${clicks}; $i++) { [TwocodeMouse]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [TwocodeMouse]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60 }`,
      ].join("\n")
      const result = await runPowerShell(script, cwd, signal)
      requireProcessOk(result, "Clic souris")
    } else if (process.platform === "darwin") {
      const cliclick = requireCommand("cliclick", "Installez cliclick (`brew install cliclick`) pour contrôler la souris sous macOS.")
      const action = button === "left" ? "c" : button === "right" ? "rc" : "mc"
      for (let index = 0; index < clicks; index++) {
        const result = await runProcess(cliclick, [`${action}:${x},${y}`], { cwd, signal, timeoutMs: 15_000 })
        requireProcessOk(result, "Clic souris")
      }
    } else {
      const xdotool = requireCommand("xdotool", "Installez xdotool pour contrôler la souris sous Linux.")
      const number = button === "left" ? "1" : button === "right" ? "3" : "2"
      const result = await runProcess(xdotool, ["mousemove", String(x), String(y), "click", "--repeat", String(clicks), number], { cwd, signal, timeoutMs: 15_000 })
      requireProcessOk(result, "Clic souris")
    }
    return { title: `${x},${y}`, output: `Clic ${button} × ${clicks} à (${x}, ${y}).` }
  }

  if (a.action === "type_text") {
    const text = a.text!
    if (process.platform === "win32") {
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "$text = $env:TW0CODE_TYPE_TEXT",
        "if ($null -eq $text) { exit 2 }",
        "$sb = New-Object System.Text.StringBuilder",
        "$special = '+^%~(){}'",
        "foreach ($ch in $text.ToCharArray()) {",
        "  $s = [string]$ch",
        "  if ($s -eq \"`r\") { continue }",
        "  elseif ($s -eq \"`n\") { [void]$sb.Append('{ENTER}') }",
        "  elseif ($s -eq \"`t\") { [void]$sb.Append('{TAB}') }",
        "  elseif ($special.IndexOf($ch) -ge 0) { [void]$sb.Append('{').Append($s).Append('}') }",
        "  else { [void]$sb.Append($s) }",
        "}",
        "[System.Windows.Forms.SendKeys]::SendWait($sb.ToString())",
      ].join("\n")
      const result = await runPowerShell(script, cwd, signal, { TW0CODE_TYPE_TEXT: text }, 60_000)
      requireProcessOk(result, "Saisie de texte")
    } else if (process.platform === "darwin") {
      const script = [
        "on run argv",
        "tell application \"System Events\" to keystroke (item 1 of argv)",
        "end run",
      ]
      const result = await runOsascript(script, [text], cwd, signal)
      requireProcessOk(result, "Saisie de texte")
    } else {
      const xdotool = requireCommand("xdotool", "Installez xdotool pour saisir du texte sous Linux.")
      const result = await runProcess(xdotool, ["type", "--delay", "12", "--", text], { cwd, signal, timeoutMs: 60_000 })
      requireProcessOk(result, "Saisie de texte")
    }
    return { title: "Saisie clavier", output: `Texte saisi (${text.length} caractères).` }
  }

  if (a.action === "press_key") {
    const combo = a.keys!
    if (process.platform === "win32") {
      const syntax = sendKeysSyntax(combo)
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "[System.Windows.Forms.SendKeys]::SendWait($env:TW0CODE_KEYS)",
      ].join("\n")
      const result = await runPowerShell(script, cwd, signal, { TW0CODE_KEYS: syntax }, 30_000)
      requireProcessOk(result, "Raccourci clavier")
    } else if (process.platform === "darwin") {
      const parsed = parseKeyCombo(combo)
      const modifiers = appleScriptModifiers(parsed.modifiers)
      let line: string
      if (/^[a-z0-9]$/.test(parsed.key)) {
        line = `tell application "System Events" to keystroke "${parsed.key}"${modifiers}`
      } else {
        const keyCodes: Record<string, number> = {
          enter: 36, tab: 48, space: 49, backspace: 51, escape: 53, delete: 117,
          left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121,
          f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
        }
        const keyCode = keyCodes[parsed.key]
        if (keyCode === undefined) throw new ToolError(`Touche non prise en charge sous macOS : ${parsed.key}`)
        line = `tell application "System Events" to key code ${keyCode}${modifiers}`
      }
      const result = await runOsascript([line], [], cwd, signal)
      requireProcessOk(result, "Raccourci clavier")
    } else {
      const parsed = parseKeyCombo(combo)
      const xdotool = requireCommand("xdotool", "Installez xdotool pour envoyer des raccourcis sous Linux.")
      const modifierMap: Record<string, string> = { ctrl: "ctrl", shift: "shift", alt: "alt", meta: "super", win: "super" }
      const comboKeys = [...parsed.modifiers.map((modifier) => modifierMap[modifier]!), linuxKeyName(parsed.key)].join("+")
      const result = await runProcess(xdotool, ["key", "--clearmodifiers", comboKeys], { cwd, signal, timeoutMs: 15_000 })
      requireProcessOk(result, "Raccourci clavier")
    }
    return { title: combo, output: `Raccourci envoyé : ${combo}.` }
  }

  throw new ToolError(`Action computer_use inconnue : ${String((a as { action?: unknown }).action)}`)
}

export const modernTools: ToolDefinition[] = [
  {
    name: "video_probe",
    description:
      "Inspecter une vidéo ou un fichier audio du workspace avec ffprobe : durée, flux vidéo/audio, codecs, résolution, images par seconde. Nécessite ffmpeg/ffprobe installé ou TWOCODE_FFPROBE_PATH.",
    mutating: false,
    parameters: videoProbeParameters,
    schema: videoProbeSchema,
    async run(args, ctx) {
      const a = parseWith(videoProbeSchema, args)
      const cwd = path.resolve(ctx.session.workspace)
      const input = requireInputFile(cwd, a.path, "Média")
      const info = await probeMedia(input.abs, cwd, ctx.signal)
      return { title: input.rel, output: formatMediaSummary(input.rel, info) }
    },
  },
  {
    name: "video_edit",
    description:
      "Éditer une vidéo/audio dans le workspace avec ffmpeg sans shell arbitraire : trim (segment), concat (normaliser + assembler + fondu), transform (redimensionner, recadrer, pivoter, vitesse, N&B, fps), text (incruster drawtext), audio (extraire/remplacer/couper), thumbnail (image à un instant). Sorties confinées au workspace.",
    mutating: true,
    parameters: videoEditParameters,
    schema: videoEditSchema,
    run: runVideoEdit,
  },
  {
    name: "image_generate",
    description:
      "Générer une image (PNG/JPEG/WebP) dans le workspace via l'API Images compatible OpenAI. Nécessite une clé API explicite : OPENAI_IMAGE_API_KEY, OPENAI_API_KEY ou clé OpenAI enregistrée avec `2code auth login openai`. N'utilise jamais le jeton OAuth ChatGPT. Coût facturé par le fournisseur selon le modèle.",
    mutating: true,
    parameters: imageGenerateParameters,
    schema: imageGenerateSchema,
    run: runImageGenerate,
  },
  {
    name: "computer_use",
    description:
      "Piloter le bureau comme un humain : capture d'écran (PNG dans le workspace, OCR via tesseract si installé), lister/activer des fenêtres, ouvrir une application, cliquer, saisir du texte, envoyer un raccourci clavier, attendre. DÉSACTIVÉ par défaut : nécessite TWOCODE_COMPUTER_USE=1. Outil sensible — laisser les permissions explicites actives.",
    mutating: true,
    parameters: computerUseParameters,
    schema: computerUseSchema,
    run: runComputerUse,
  },
]

export interface ModernToolStatus {
  ffmpeg: string | false
  ffprobe: string | false
  tesseract: string | false
  computerUseEnabled: boolean
  imageApiConfigured: boolean
}

function locateForStatus(envName: string, fallback: string): string | false {
  const configured = process.env[envName]?.trim()
  if (configured) {
    if (configured.includes("/") || configured.includes("\\") || path.isAbsolute(configured)) {
      return fs.existsSync(configured) ? configured : false
    }
    return Bun.which(configured) ?? false
  }
  return Bun.which(fallback) ?? false
}

export function getModernToolStatus(): ModernToolStatus {
  let imageApiConfigured = Boolean(process.env.OPENAI_IMAGE_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim())
  if (!imageApiConfigured) {
    try {
      imageApiConfigured = Boolean(getSavedCredential("openai"))
    } catch {
      imageApiConfigured = false
    }
  }
  return {
    ffmpeg: locateForStatus("TWOCODE_FFMPEG_PATH", "ffmpeg"),
    ffprobe: locateForStatus("TWOCODE_FFPROBE_PATH", "ffprobe"),
    tesseract: Bun.which("tesseract") ?? false,
    computerUseEnabled: computerUseEnabled(),
    imageApiConfigured,
  }
}

export { permissionTitle as computerUsePermissionTitle }

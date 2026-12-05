/** ffmpeg / ffprobe helpers. Media never leaves the machine. */
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'

export const ffmpegBin = () => process.env.OPENCAPTIONS_FFMPEG || process.env.FFMPEG_PATH || 'ffmpeg'
export const ffprobeBin = () => process.env.OPENCAPTIONS_FFPROBE || process.env.FFPROBE_PATH || 'ffprobe'

/**
 * A local path as an ffmpeg URL. The `file:` prefix stops ffmpeg from reading a path as another
 * protocol (`http:…`, `concat:…`) or a leading `-` as an option.
 */
export function ffPath(file: string): string {
  return `file:${resolve(file)}`
}

/**
 * ffmpeg/ffprobe input options for an untrusted local file: only the `file` protocol may be
 * opened, also by nested demuxers (HLS playlists, concat lists, …), so a crafted media file
 * cannot make ffmpeg fetch URLs on the network.
 */
export function inputArgs(file: string): string[] {
  return ['-protocol_whitelist', 'file', '-i', ffPath(file)]
}

export class MediaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MediaError'
  }
}

export interface MediaInfo {
  duration: number
  hasVideo: boolean
  hasAudio: boolean
  width: number
  height: number
  fps: number
}

/** Run a binary, collecting stdout as a Buffer. Rejects with stderr on a non-zero exit. */
export function run(bin: string, args: readonly string[], opts: { input?: Buffer } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    p.stdout.on('data', (d: Buffer) => out.push(d))
    p.stderr.on('data', (d: Buffer) => (err += d.toString()))
    p.on('error', (e: NodeJS.ErrnoException) =>
      reject(new MediaError(e.code === 'ENOENT' ? `${bin} not found. Install ffmpeg (https://ffmpeg.org) or set OPENCAPTIONS_FFMPEG.` : e.message)),
    )
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new MediaError(`${bin} exited with ${code}: ${err.trim().slice(-800)}`))))
    if (opts.input) p.stdin.end(opts.input)
    else p.stdin.end()
  })
}

function parseRate(r: string | undefined): number {
  if (!r) return 0
  const [a, b] = r.split('/').map(Number)
  return b ? a / b : a || 0
}

export async function probe(file: string): Promise<MediaInfo> {
  const json = JSON.parse(
    (await run(ffprobeBin(), ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_format', '-show_streams', ffPath(file)])).toString(),
  ) as { format?: { duration?: string }; streams?: { codec_type: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; duration?: string; disposition?: { attached_pic?: number } }[] }
  const streams = json.streams ?? []
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const a = streams.find((s) => s.codec_type === 'audio')
  const duration = Number(json.format?.duration ?? v?.duration ?? a?.duration ?? 0)
  const fps = parseRate(v?.avg_frame_rate) || parseRate(v?.r_frame_rate) || 30
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    hasVideo: !!v,
    hasAudio: !!a,
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    fps: Math.min(60, Math.max(1, Math.round(fps * 1000) / 1000)),
  }
}

/** Decode any media file to 16 kHz mono float samples (what Whisper and the silence detector want). */
export async function decodeAudio16k(file: string): Promise<Float32Array> {
  const buf = await run(ffmpegBin(), ['-v', 'error', '-nostdin', ...inputArgs(file), '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'])
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf)
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4))
}

/** ffmpeg expression that is true inside any of the ranges. */
export function rangesExpr(ranges: readonly { start: number; end: number }[]): string {
  return ranges.map((r) => `between(t,${r.start.toFixed(3)},${r.end.toFixed(3)})`).join('+')
}

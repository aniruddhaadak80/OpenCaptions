import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { composeFrame, frameCount, sourceTimeForFrame, spliceAudio, type RenderPlan } from './render-plan'
import type { FrameSource } from './sources'

export interface ExportProgress {
  phase: 'prepare' | 'audio' | 'video' | 'finalize'
  progress: number
  /** Frames rendered per second (video phase). */
  fps?: number
  /** Seconds remaining (video phase). */
  eta?: number
  detail?: string
}

export type ExportProgressFn = (p: ExportProgress) => void

const VIDEO_CODECS: { codec: string; mux: 'avc' | 'vp9' | 'av1' }[] = [
  { codec: 'avc1.640028', mux: 'avc' },
  { codec: 'avc1.4d0028', mux: 'avc' },
  { codec: 'avc1.42002a', mux: 'avc' },
  { codec: 'vp09.00.40.08', mux: 'vp9' },
  { codec: 'av01.0.08M.08', mux: 'av1' },
]

export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined'
}

export async function pickVideoCodec(width: number, height: number, fps: number): Promise<{ config: VideoEncoderConfig; mux: 'avc' | 'vp9' | 'av1' } | null> {
  if (!webCodecsAvailable()) return null
  const bitrate = Math.round(width * height * fps * 0.12)
  for (const c of VIDEO_CODECS) {
    const config: VideoEncoderConfig = {
      codec: c.codec,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: 'quality',
      ...(c.mux === 'avc' ? { avc: { format: 'avc' as const } } : {}),
    }
    try {
      const res = await VideoEncoder.isConfigSupported(config)
      if (res.supported) return { config: res.config ?? config, mux: c.mux }
    } catch {
      /* try next */
    }
  }
  return null
}

async function pickAudioCodec(sampleRate: number, channels: number): Promise<{ config: AudioEncoderConfig; mux: 'aac' | 'opus' } | null> {
  if (typeof AudioEncoder === 'undefined') return null
  const candidates: { config: AudioEncoderConfig; mux: 'aac' | 'opus' }[] = [
    { config: { codec: 'mp4a.40.2', sampleRate, numberOfChannels: channels, bitrate: 160_000 }, mux: 'aac' },
    { config: { codec: 'opus', sampleRate: 48000, numberOfChannels: channels, bitrate: 128_000 }, mux: 'opus' },
  ]
  for (const c of candidates) {
    if (c.mux === 'opus' && sampleRate !== 48000) continue
    try {
      const res = await AudioEncoder.isConfigSupported(c.config)
      if (res.supported) return c
    } catch {
      /* next */
    }
  }
  return null
}

function abortError(): Error {
  return new DOMException('Export cancelled', 'AbortError')
}

/**
 * Render the plan to an MP4 with WebCodecs + mp4-muxer. Frames are composed on an
 * OffscreenCanvas with the same renderer as the preview.
 */
export async function exportWithWebCodecs(
  plan: RenderPlan,
  source: FrameSource,
  audio: { channels: Float32Array[]; sampleRate: number } | null,
  onProgress: ExportProgressFn,
  signal?: AbortSignal,
): Promise<Blob> {
  const video = await pickVideoCodec(plan.width, plan.height, plan.fps)
  if (!video) throw new Error('No supported WebCodecs video encoder')

  let audioCodec: Awaited<ReturnType<typeof pickAudioCodec>> = null
  let pcm: Float32Array[] | null = null
  if (audio && audio.channels.length) {
    audioCodec = await pickAudioCodec(audio.sampleRate, audio.channels.length)
    if (audioCodec) pcm = spliceAudio(audio.channels, audio.sampleRate, plan.kept)
  }

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: video.mux, width: plan.width, height: plan.height, frameRate: plan.fps },
    ...(audioCodec && audio
      ? { audio: { codec: audioCodec.mux, sampleRate: audioCodec.config.sampleRate, numberOfChannels: audio.channels.length } }
      : {}),
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  })

  let encodeError: Error | null = null
  const vEnc = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (encodeError = e as Error),
  })
  vEnc.configure(video.config)

  // ── audio ──
  if (audioCodec && pcm && audio) {
    onProgress({ phase: 'audio', progress: 0 })
    const aEnc = new AudioEncoder({
      output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
      error: (e) => (encodeError = e as Error),
    })
    aEnc.configure(audioCodec.config)
    const sr = audio.sampleRate
    const total = pcm[0].length
    const block = 4096
    for (let off = 0; off < total; off += block) {
      if (signal?.aborted) throw abortError()
      const n = Math.min(block, total - off)
      const data = new Float32Array(n * pcm.length)
      pcm.forEach((ch, c) => data.set(ch.subarray(off, off + n), c * n))
      const ad = new AudioData({
        format: 'f32-planar',
        sampleRate: sr,
        numberOfFrames: n,
        numberOfChannels: pcm.length,
        timestamp: Math.round((off / sr) * 1e6),
        data,
      })
      aEnc.encode(ad)
      ad.close()
      if (aEnc.encodeQueueSize > 32) await new Promise((r) => setTimeout(r, 0))
    }
    await aEnc.flush()
    aEnc.close()
    onProgress({ phase: 'audio', progress: 1 })
  }

  // ── video ──
  const canvas = new OffscreenCanvas(plan.width, plan.height)
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Canvas 2D unavailable')
  const frames = frameCount(plan)
  const started = performance.now()
  const keyEvery = plan.fps * 2
  for (let i = 0; i < frames; i++) {
    if (signal?.aborted) {
      vEnc.close()
      throw abortError()
    }
    if (encodeError) throw encodeError
    const t = sourceTimeForFrame(plan, i)
    await source.seek(t)
    composeFrame(ctx, plan, source.video, source.width, source.height, t)
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / plan.fps), duration: Math.round(1e6 / plan.fps) })
    vEnc.encode(frame, { keyFrame: i % keyEvery === 0 })
    frame.close()
    while (vEnc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 1))
    if (i % 5 === 0 || i === frames - 1) {
      const elapsed = (performance.now() - started) / 1000
      const fps = (i + 1) / Math.max(0.001, elapsed)
      onProgress({ phase: 'video', progress: (i + 1) / frames, fps, eta: (frames - i - 1) / fps })
    }
  }
  onProgress({ phase: 'finalize', progress: 0.5 })
  await vEnc.flush()
  vEnc.close()
  if (encodeError) throw encodeError
  muxer.finalize()
  onProgress({ phase: 'finalize', progress: 1 })
  return new Blob([muxer.target.buffer], { type: 'video/mp4' })
}

import { composeFrame, frameCount, sourceTimeForFrame, spliceAudio, type RenderPlan } from './render-plan'
import { encodeWav, type FrameSource } from './sources'
import type { ExportProgressFn } from './webcodecs'

// Single-threaded core: works without cross-origin isolation (GitHub Pages / Vercel defaults).
const CORE_BASE = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm'

/**
 * Fallback exporter for browsers without WebCodecs encoders (older Safari / Firefox):
 * renders JPEG frames with the same compositor and encodes them with ffmpeg.wasm (libx264).
 * Slower, and downloads ~30 MB of ffmpeg core on first use (cached by the service worker).
 */
export async function exportWithFfmpeg(
  plan: RenderPlan,
  source: FrameSource,
  audio: { channels: Float32Array[]; sampleRate: number } | null,
  onProgress: ExportProgressFn,
  signal?: AbortSignal,
): Promise<Blob> {
  onProgress({ phase: 'prepare', progress: 0, detail: 'Loading ffmpeg.wasm' })
  const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import('@ffmpeg/ffmpeg'), import('@ffmpeg/util')])
  const ffmpeg = new FFmpeg()
  await ffmpeg.load({
    coreURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, 'text/javascript'),
    wasmURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm'),
  })
  const abort = () => ffmpeg.terminate()
  signal?.addEventListener('abort', abort)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = plan.width
    canvas.height = plan.height
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Canvas 2D unavailable')
    const frames = frameCount(plan)
    const started = performance.now()
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
      const t = sourceTimeForFrame(plan, i)
      await source.seek(t)
      composeFrame(ctx, plan, source.video, source.width, source.height, t)
      const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/jpeg', 0.92))
      await ffmpeg.writeFile(`f${String(i).padStart(6, '0')}.jpg`, new Uint8Array(await blob.arrayBuffer()))
      if (i % 5 === 0) {
        const fps = (i + 1) / ((performance.now() - started) / 1000)
        onProgress({ phase: 'video', progress: ((i + 1) / frames) * 0.6, fps, detail: 'Rendering frames' })
      }
    }
    const args = ['-framerate', String(plan.fps), '-i', 'f%06d.jpg']
    if (audio && audio.channels.length) {
      await ffmpeg.writeFile('a.wav', encodeWav(spliceAudio(audio.channels, audio.sampleRate, plan.kept), audio.sampleRate))
      args.push('-i', 'a.wav', '-c:a', 'aac', '-b:a', '160k', '-shortest')
    }
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', 'out.mp4')
    ffmpeg.on('progress', ({ progress }) => onProgress({ phase: 'finalize', progress: 0.6 + Math.min(1, progress) * 0.4, detail: 'Encoding with ffmpeg.wasm' }))
    await ffmpeg.exec(args)
    const data = (await ffmpeg.readFile('out.mp4')) as Uint8Array
    onProgress({ phase: 'finalize', progress: 1 })
    return new Blob([data.slice().buffer as ArrayBuffer], { type: 'video/mp4' })
  } finally {
    signal?.removeEventListener('abort', abort)
    ffmpeg.terminate()
  }
}

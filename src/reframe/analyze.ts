/**
 * Face analysis pass for auto-reframe: sample the source at a few frames per second, detect faces
 * on a small canvas and smooth the result into a crop path. Runs in a worker (WebCodecs decode +
 * MediaPipe) so long videos never block the editor; browsers without WebCodecs in workers fall
 * back to seeking a hidden <video> on the main thread. The path is saved on the project and
 * replayed by preview and the export worker.
 */
import { createObjectUrl, setMediaSource } from '../lib/object-url'
import { detectFaces, faceModelUrl, loadFaceDetector } from './detector'
import { isFaceWorkerResponse, type FaceWorkerRequest } from './face-protocol'
import { pickFace, smoothTrack, type FaceSample, type FaceTrack } from './track'

export interface AnalyzeOptions {
  /** Samples per second (default 3). */
  fps?: number
  /** Only analyse this source range (default the whole video). */
  from?: number
  to?: number
  onProgress?: (p: number) => void
  signal?: AbortSignal
  /** Set false to force the main-thread path. */
  worker?: boolean
}

function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      v.removeEventListener('seeked', done)
      v.removeEventListener('error', fail)
      resolve()
    }
    const fail = () => {
      v.removeEventListener('seeked', done)
      v.removeEventListener('error', fail)
      reject(new Error('Video could not be read for face tracking'))
    }
    v.addEventListener('seeked', done)
    v.addEventListener('error', fail)
    v.currentTime = t
  })
}

function abortError(): Error {
  return new DOMException('Face tracking cancelled', 'AbortError')
}

/** Where the last analysis ran (for tests and diagnostics). */
export let lastFaceAnalysis: 'worker' | 'main' | null = null

function workerUsable(): boolean {
  return typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof VideoDecoder !== 'undefined'
}

class FaceWorkerSetupError extends Error {}

async function analyzeInWorker(media: Blob, from: number, to: number, fps: number, opts: AnalyzeOptions): Promise<FaceTrack> {
  const [loader, binary] = await Promise.all([
    import('@mediapipe/tasks-vision/vision_wasm_module_internal.js?url'),
    import('@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url'),
  ])
  const abs = (u: string) => new URL(u, location.href).href
  const req: FaceWorkerRequest = {
    type: 'analyze',
    media,
    from,
    to,
    fps,
    wasmLoader: abs(loader.default),
    wasmBinary: abs(binary.default),
    model: abs(faceModelUrl()),
  }
  return new Promise<FaceTrack>((resolve, reject) => {
    const worker = new Worker(new URL('./face.worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-faces' })
    let started = false
    const finish = () => {
      opts.signal?.removeEventListener('abort', onAbort)
      worker.terminate()
    }
    const onAbort = () => {
      finish()
      reject(abortError())
    }
    if (opts.signal?.aborted) return onAbort()
    opts.signal?.addEventListener('abort', onAbort)
    worker.onmessage = (e: MessageEvent<unknown>) => {
      const msg = e.data
      if (!isFaceWorkerResponse(msg)) return
      if (msg.type === 'progress') {
        started = true
        opts.onProgress?.(msg.progress)
      } else if (msg.type === 'done') {
        finish()
        resolve(msg.track)
      } else {
        finish()
        reject(msg.setup && !started ? new FaceWorkerSetupError(msg.message) : new Error(msg.message))
      }
    }
    worker.onerror = (e) => {
      e.preventDefault()
      finish()
      reject(new FaceWorkerSetupError(e.message || 'Face worker failed to start'))
    }
    worker.postMessage(req)
  })
}

export async function analyzeFaces(media: Blob, duration: number, opts: AnalyzeOptions = {}): Promise<FaceTrack> {
  const fps = opts.fps ?? 3
  if (workerUsable() && opts.worker !== false && duration > 0) {
    try {
      const track = await analyzeInWorker(media, Math.max(0, opts.from ?? 0), Math.min(duration, opts.to ?? Infinity), fps, opts)
      lastFaceAnalysis = 'worker'
      return track
    } catch (e) {
      // Only a worker that could not start (no WebCodecs decode for this file, runtime blocked)
      // falls back; a cancel or a failure mid-way is reported as is.
      if (!(e instanceof FaceWorkerSetupError)) throw e
      console.warn('[reframe] face worker unavailable, analysing on the main thread:', e.message)
    }
  }
  lastFaceAnalysis = 'main'
  const det = await loadFaceDetector()
  if (opts.signal?.aborted) throw abortError()
  // A private object URL for the hidden analysis video, revoked when the pass ends.
  const url = createObjectUrl(media)
  const v = document.createElement('video')
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  try {
    setMediaSource(v, url)
    return await trackFaces(v, det, duration, fps, opts)
  } finally {
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
  }
}

async function trackFaces(
  v: HTMLVideoElement,
  det: Awaited<ReturnType<typeof loadFaceDetector>>,
  duration: number,
  fps: number,
  opts: AnalyzeOptions,
): Promise<FaceTrack> {
  await new Promise<void>((resolve, reject) => {
    if (v.readyState >= 1) return resolve()
    v.addEventListener('loadedmetadata', () => resolve(), { once: true })
    v.addEventListener('error', () => reject(new Error('Video could not be read for face tracking')), { once: true })
  })
  const vw = v.videoWidth
  const vh = v.videoHeight
  const scale = Math.min(1, 384 / Math.max(vw, vh))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(2, Math.round(vw * scale))
  canvas.height = Math.max(2, Math.round(vh * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D unavailable')
  const from = Math.max(0, opts.from ?? 0)
  const to = Math.min(duration || v.duration, opts.to ?? Infinity)
  const n = Math.max(2, Math.ceil((to - from) * fps) + 1)
  const samples: FaceSample[] = []
  let prev: { x: number; y: number } | null = null
  for (let i = 0; i < n; i++) {
    if (opts.signal?.aborted) throw abortError()
    const t = Math.min(to - 0.02, from + i / fps)
    await seekTo(v, Math.max(0, t))
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    const face = pickFace(detectFaces(det, canvas, canvas.width, canvas.height), prev)
    if (face) prev = face
    samples.push(face ? { t, ...face } : { t, x: 0.5, y: 0.5, size: 0, score: 0 })
    opts.onProgress?.((i + 1) / n)
  }
  return smoothTrack(samples)
}

/**
 * Face analysis off the main thread: Mediabunny decodes the video with WebCodecs straight to
 * small OffscreenCanvases at a few samples per second, MediaPipe (CPU, self-hosted) finds the
 * faces, and only the smoothed crop path goes back to the page. The editor stays responsive on
 * hour-long videos and no full frame is ever kept in memory.
 */
import type { FaceDetector } from '@mediapipe/tasks-vision'
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny'
import { isFaceWorkerRequest, type FaceWorkerRequest, type FaceWorkerResponse } from './face-protocol'
import { detectFaces } from './detector'
import { pickFace, smoothTrack, type FaceSample } from './track'

const scope = self as unknown as {
  postMessage(msg: FaceWorkerResponse): void
  onmessage: ((e: MessageEvent<unknown>) => void) | null
  location: Location
}

// MediaPipe's WASM runtime prints routine status lines ("INFO: Created TensorFlow Lite XNNPACK
// delegate for CPU.") to stderr, which surfaces as console.error from the worker. Demote only those.
const consoleError = console.error.bind(console)
console.error = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].startsWith('INFO:')) console.info(...args)
  else consoleError(...args)
}

class SetupError extends Error {}

/** Longest side of the analysis frames (BlazeFace's short-range input is 128 px). */
const ANALYSIS_SIZE = 384

async function createDetector(req: FaceWorkerRequest): Promise<FaceDetector> {
  const vision = await import('@mediapipe/tasks-vision')
  // The ES-module build of the runtime: a module worker cannot importScripts() the classic one.
  return vision.FaceDetector.createFromOptions(
    { wasmLoaderPath: req.wasmLoader, wasmBinaryPath: req.wasmBinary },
    { baseOptions: { modelAssetPath: req.model, delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 },
  )
}

async function analyze(req: FaceWorkerRequest): Promise<void> {
  if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new SetupError('WebCodecs is not available in workers')
  const input = new Input({ source: new BlobSource(req.media), formats: ALL_FORMATS })
  let det: FaceDetector | null = null
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) throw new SetupError('This video cannot be decoded in a worker')
    const w = await track.getDisplayWidth()
    const h = await track.getDisplayHeight()
    const scale = Math.min(1, ANALYSIS_SIZE / Math.max(w, h))
    const cw = Math.max(2, Math.round(w * scale))
    const ch = Math.max(2, Math.round(h * scale))
    try {
      det = await createDetector(req)
    } catch (e) {
      throw new SetupError(`Face detector failed to start in the worker: ${(e as Error).message}`)
    }
    // poolSize 1: one small canvas is reused for every sample.
    const sink = new CanvasSink(track, { width: cw, height: ch, fit: 'fill', poolSize: 1 })
    const first = await track.getFirstTimestamp()
    const n = Math.max(2, Math.ceil((req.to - req.from) * req.fps) + 1)
    const times = Array.from({ length: n }, (_, i) => Math.max(first, Math.min(req.to - 0.02, req.from + i / req.fps)))
    const samples: FaceSample[] = []
    let prev: { x: number; y: number } | null = null
    let i = 0
    let lastPost = 0
    for await (const wrapped of sink.canvasesAtTimestamps(times)) {
      const t = times[i]
      const face: ReturnType<typeof pickFace> = wrapped ? pickFace(detectFaces(det, wrapped.canvas as OffscreenCanvas, cw, ch), prev) : null
      if (face) prev = face
      samples.push(face ? { t, ...face } : { t, x: 0.5, y: 0.5, size: 0, score: 0 })
      i++
      const now = performance.now()
      if (now - lastPost > 100 || i === n) {
        lastPost = now
        scope.postMessage({ type: 'progress', progress: i / n })
      }
      if (i >= n) break
    }
    scope.postMessage({ type: 'done', track: smoothTrack(samples), samples: samples.length })
  } finally {
    det?.close()
    input.dispose()
  }
}

scope.onmessage = (e) => {
  // Only the page that spawned this worker may drive it.
  if (e.origin !== '' && e.origin !== scope.location.origin) return
  const req = e.data
  if (!isFaceWorkerRequest(req, scope.location.origin)) {
    scope.postMessage({ type: 'error', message: 'Malformed face analysis request', setup: true })
    return
  }
  analyze(req).catch((err: Error) => scope.postMessage({ type: 'error', message: err.message, setup: err instanceof SetupError }))
}

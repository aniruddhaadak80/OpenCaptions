import { isRecord } from '../lib/worker-message'
import type { FaceTrack } from './track'

/** Main thread -> face worker. */
export interface FaceWorkerRequest {
  type: 'analyze'
  media: Blob
  /** Seconds. */
  from: number
  to: number
  /** Samples per second. */
  fps: number
  /** Self-hosted MediaPipe runtime + BlazeFace model (same-origin URLs). */
  wasmLoader: string
  wasmBinary: string
  model: string
}

/** Face worker -> main thread. `setup`: failed before the first frame (fall back to the main thread). */
export type FaceWorkerResponse =
  | { type: 'progress'; progress: number }
  | { type: 'done'; track: FaceTrack; samples: number }
  | { type: 'error'; message: string; setup: boolean }

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function isFaceWorkerRequest(v: unknown, origin: string): v is FaceWorkerRequest {
  if (!isRecord(v) || v.type !== 'analyze' || !(v.media instanceof Blob)) return false
  if (!finite(v.from) || !finite(v.to) || !finite(v.fps) || v.fps <= 0 || v.fps > 30 || v.to < v.from) return false
  // Runtime and model only from our own origin (never a URL a message could point elsewhere).
  return [v.wasmLoader, v.wasmBinary, v.model].every((u) => {
    if (typeof u !== 'string') return false
    try {
      return new URL(u, origin).origin === origin
    } catch {
      return false
    }
  })
}

export function isFaceWorkerResponse(v: unknown): v is FaceWorkerResponse {
  if (!isRecord(v)) return false
  if (v.type === 'progress') return finite(v.progress)
  if (v.type === 'error') return typeof v.message === 'string' && typeof v.setup === 'boolean'
  if (v.type !== 'done' || !finite(v.samples) || !isRecord(v.track)) return false
  const t = v.track
  return finite(t.coverage) && finite(t.fps) && Array.isArray(t.points) && t.points.every((p) => isRecord(p) && finite(p.t) && finite(p.x) && finite(p.y))
}

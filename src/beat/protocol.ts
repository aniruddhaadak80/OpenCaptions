/** Messages between the editor and the beat-detection worker. */
import { isRecord } from '../lib/worker-message'
import type { BeatGrid } from './detect'

export type BeatRequest = { id: number; data: Float32Array; sampleRate: number }
export type BeatResponse = { id: number; type: 'done'; grid: Omit<BeatGrid, 'key'> | null } | { id: number; type: 'error'; message: string }

/** Accept only the request shape above. */
export function isBeatRequest(v: unknown): v is BeatRequest {
  return (
    isRecord(v) &&
    typeof v.id === 'number' &&
    Number.isFinite(v.id) &&
    v.data instanceof Float32Array &&
    typeof v.sampleRate === 'number' &&
    Number.isFinite(v.sampleRate) &&
    v.sampleRate >= 8000 &&
    v.sampleRate <= 192000
  )
}


import type { EngineProgress } from '../engine/types'
import { isIdRequest, isRecord } from '../lib/worker-message'
import { MAX_FIX_CHARS } from './types'
import { REF_MAX_SEC, WORDFIX_MODEL } from './model'

/** Main thread -> word-fix worker. The model id is fixed in the worker, never sent. */
export type FixRequest =
  | { id: number; type: 'load' }
  | { id: number; type: 'speak'; text: string; reference: Float32Array; exaggeration: number }
  | { id: number; type: 'unload' }

export interface FixSpeech {
  sampleRate: number
  audio: Float32Array
}

/** Word-fix worker -> main thread. */
export type FixResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  | { id: number; type: 'ok'; result: FixSpeech | null }
  | { id: number; type: 'error'; message: string }

const MAX_REF_SAMPLES = Math.ceil(REF_MAX_SEC * WORDFIX_MODEL.sampleRate) + 1
/** Longest generated clip we accept back (seconds). */
const MAX_OUT_SEC = 30

export function isFixRequest(v: unknown): v is FixRequest {
  if (!isIdRequest(v, ['load', 'speak', 'unload'] as const)) return false
  if (v.type !== 'speak') return true
  return (
    typeof v.text === 'string' &&
    v.text.trim().length > 0 &&
    v.text.length <= MAX_FIX_CHARS &&
    v.reference instanceof Float32Array &&
    v.reference.length > 0 &&
    v.reference.length <= MAX_REF_SAMPLES &&
    typeof v.exaggeration === 'number' &&
    Number.isFinite(v.exaggeration) &&
    v.exaggeration >= 0 &&
    v.exaggeration <= 1
  )
}

export function isFixResponse(v: unknown): v is FixResponse {
  if (!isRecord(v) || typeof v.id !== 'number') return false
  if (v.type === 'progress') return isRecord(v.progress)
  if (v.type === 'error') return typeof v.message === 'string'
  if (v.type !== 'ok') return false
  if (v.result === null) return true
  const r = v.result
  return (
    isRecord(r) &&
    typeof r.sampleRate === 'number' &&
    Number.isInteger(r.sampleRate) &&
    r.sampleRate >= 8000 &&
    r.sampleRate <= 48000 &&
    r.audio instanceof Float32Array &&
    r.audio.length <= r.sampleRate * MAX_OUT_SEC
  )
}

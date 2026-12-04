import type { EngineProgress } from '../engine/types'
import { isIdRequest, isStringArray } from '../lib/worker-message'
import type { DubEngine } from './settings'
import { DUB_LANGS, validVoice } from './voices'

export type TtsEngine = Exclude<DubEngine, 'system'>

/** Main thread -> TTS worker. */
export type TtsRequest =
  | { id: number; type: 'speak'; engine: TtsEngine; lang: string; voice: string; texts: string[] }
  | { id: number; type: 'unload' }

export interface TtsResult {
  sampleRate: number
  clips: Float32Array[]
}

/** TTS worker -> main thread. */
export type TtsResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  | { id: number; type: 'ok'; result: TtsResult | null }
  | { id: number; type: 'error'; message: string }

/** Upper bounds that keep a malformed request from tying up the worker. */
export const MAX_LINES = 4000
export const MAX_LINE_CHARS = 1200

/** Accept only the request shapes above, with a catalogued engine/voice/language. */
export function isTtsRequest(v: unknown): v is TtsRequest {
  if (!isIdRequest(v, ['speak', 'unload'] as const)) return false
  if (v.type === 'unload') return true
  return (
    (v.engine === 'kokoro' || v.engine === 'mms') &&
    typeof v.lang === 'string' &&
    (DUB_LANGS as readonly string[]).includes(v.lang) &&
    typeof v.voice === 'string' &&
    validVoice(v.engine, v.voice, v.lang) &&
    isStringArray(v.texts) &&
    v.texts.length <= MAX_LINES &&
    v.texts.every((t) => t.length <= MAX_LINE_CHARS)
  )
}

/** Validate a worker reply before trusting it. */
export function isTtsResponse(v: unknown): v is TtsResponse {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  if (typeof r.id !== 'number') return false
  if (r.type === 'progress') return typeof r.progress === 'object' && r.progress !== null
  if (r.type === 'error') return typeof r.message === 'string'
  if (r.type !== 'ok') return false
  if (r.result === null) return true
  const res = r.result as Record<string, unknown> | undefined
  return !!res && typeof res.sampleRate === 'number' && Array.isArray(res.clips) && res.clips.every((c) => c instanceof Float32Array)
}

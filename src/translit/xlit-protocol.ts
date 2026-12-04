import type { EngineProgress } from '../engine/types'
import { isRecord } from '../lib/worker-message'

export interface XlitWord {
  word: string
  lang: 'bn' | 'hi'
}

/** Main thread → transliteration worker. */
export type XlitRequest = { id: number; type: 'load' } | { id: number; type: 'xlit'; words: XlitWord[] }

/** Transliteration worker → main thread. */
export type XlitResponse =
  | { id: number; type: 'progress'; progress: EngineProgress }
  | { id: number; type: 'ok'; result: string[] }
  | { id: number; type: 'error'; message: string }

export const MAX_XLIT_WORDS = 5000
export const MAX_XLIT_WORD_CHARS = 48

export function isXlitWords(v: unknown): v is XlitWord[] {
  return (
    Array.isArray(v) &&
    v.length <= MAX_XLIT_WORDS &&
    v.every(
      (w) =>
        isRecord(w) &&
        typeof w.word === 'string' &&
        w.word.length > 0 &&
        w.word.length <= MAX_XLIT_WORD_CHARS &&
        (w.lang === 'bn' || w.lang === 'hi'),
    )
  )
}

/** Main-thread check of a worker reply. */
export function isXlitResponse(v: unknown): v is XlitResponse {
  if (!isRecord(v) || typeof v.id !== 'number') return false
  if (v.type === 'progress') return isRecord(v.progress) && typeof v.progress.stage === 'string' && typeof v.progress.progress === 'number'
  if (v.type === 'ok') return Array.isArray(v.result) && v.result.every((x) => typeof x === 'string')
  return v.type === 'error' && typeof v.message === 'string'
}

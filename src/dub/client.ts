/**
 * Main-thread client for the TTS worker. The worker (and its models) start on the first
 * "Generate dub", so opening the Dub panel downloads nothing.
 */
import type { ProgressCallback } from '../engine/types'
import { isTtsResponse, type TtsEngine, type TtsRequest, type TtsResult } from './protocol'

type Body = Extract<TtsRequest, { type: 'speak' }> extends infer R ? Omit<R, 'id'> : never
type Pending = { resolve: (v: TtsResult | null) => void; reject: (e: Error) => void; onProgress?: ProgressCallback }

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-tts' })
  worker.onmessage = (e: MessageEvent<unknown>) => {
    const msg = e.data
    if (!isTtsResponse(msg)) return
    const p = pending.get(msg.id)
    if (!p) return
    if (msg.type === 'progress') p.onProgress?.(msg.progress)
    else {
      pending.delete(msg.id)
      if (msg.type === 'ok') p.resolve(msg.result)
      else p.reject(new Error(msg.message))
    }
  }
  worker.onerror = (e) => {
    e.preventDefault()
    const err = new Error(e.message || 'TTS worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

/** Test hook: e2e runs set this so no model is downloaded (a synthetic voice is used instead). */
function fakeTts(): boolean {
  return (globalThis as { __OC_FAKE_TTS__?: unknown }).__OC_FAKE_TTS__ === true
}

/** Speech-like test signal (voiced buzz with syllable envelope), ~65 ms per character. */
export function syntheticSpeech(text: string, sampleRate = 24000): Float32Array {
  const chars = Array.from(text.replace(/\s+/g, '')).length
  const n = Math.round(Math.max(0.3, chars * 0.065) * sampleRate)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const env = 0.5 - 0.5 * Math.cos(2 * Math.PI * 4 * t)
    let v = 0
    for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * 140 * h * t) / h
    out[i] = 0.25 * env * v
  }
  return out
}

/** Synthesize one clip per line on-device. Downloads the voice model on first use. */
export function speakLines(
  engine: TtsEngine,
  lang: string,
  voice: string,
  texts: string[],
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
): Promise<TtsResult> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  if (fakeTts()) {
    const clips = texts.map((t, i) => {
      onProgress?.({ stage: 'speak', progress: (i + 1) / texts.length })
      return syntheticSpeech(t)
    })
    return Promise.resolve({ sampleRate: 24000, clips })
  }
  if (!texts.length) return Promise.resolve({ sampleRate: 24000, clips: [] })
  const id = nextId++
  const body: Body = { type: 'speak', engine, lang, voice, texts }
  return new Promise<TtsResult>((resolve, reject) => {
    pending.set(id, { resolve: (r) => (r ? resolve(r) : reject(new Error('TTS returned nothing'))), reject, onProgress })
    signal?.addEventListener(
      'abort',
      () => {
        // A running ONNX session can't be interrupted: stop the worker (models reload next time).
        pending.delete(id)
        disposeTts()
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    getWorker().postMessage({ ...body, id } satisfies TtsRequest)
  })
}

/** Free the voice models and stop the worker. */
export function disposeTts(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('TTS unloaded'))
  pending.clear()
}

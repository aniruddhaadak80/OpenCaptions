/**
 * The word-fix voice model as the app sees it: is it downloaded, download / cancel / delete, and
 * `speakFix` once it is ready. Nothing here fetches weights unless `downloadVoiceModel` is called
 * (the Download button in the word-fix dialog).
 */
import { createStore, useStore } from '../state/store'
import type { EngineProgress, ProgressCallback } from '../engine/types'
import { syntheticSpeech } from '../dub/client'
import { modelFileUrl, WORDFIX_MODEL } from './model'
import { isFixResponse, type FixRequest, type FixSpeech } from './protocol'

export type VoiceModelStatus = 'unknown' | 'absent' | 'downloading' | 'cached' | 'ready' | 'error'

export interface WordFixEngineState {
  status: VoiceModelStatus
  progress: EngineProgress | null
  error: string | null
}

export const wordFixEngine = createStore<WordFixEngineState>({ status: 'unknown', progress: null, error: null })

export function useWordFixEngine<S>(selector: (s: WordFixEngineState) => S): S {
  return useStore(wordFixEngine, selector)
}

const patch = (p: Partial<WordFixEngineState>) => wordFixEngine.set((s) => ({ ...s, ...p }))

const K_READY = 'oc:wordfix-ready'
const CACHE_NAMES = ['transformers-cache', 'oc-models']

function readFlag(): boolean {
  try {
    return localStorage.getItem(K_READY) === '1'
  } catch {
    return false
  }
}
function writeFlag(on: boolean): void {
  try {
    if (on) localStorage.setItem(K_READY, '1')
    else localStorage.removeItem(K_READY)
  } catch {
    /* private mode */
  }
}

/** Test hook shared with dubbing: e2e runs set it so a synthetic voice stands in for the model. */
export function fakeVoice(): boolean {
  return (globalThis as { __OC_FAKE_TTS__?: unknown }).__OC_FAKE_TTS__ === true
}

/** Is the model's main weight file in the browser cache? (No network.) */
export async function isVoiceModelCached(): Promise<boolean> {
  if (typeof caches === 'undefined') return readFlag()
  try {
    for (const name of CACHE_NAMES) {
      if (!(await caches.has(name))) continue
      const c = await caches.open(name)
      if (await c.match(modelFileUrl(WORDFIX_MODEL.mainFile))) return true
    }
  } catch {
    /* storage blocked */
  }
  return false
}

/** Check whether the model is downloaded (safe to call often, never downloads). */
export async function refreshVoiceModel(): Promise<void> {
  const s = wordFixEngine.get()
  if (s.status === 'downloading' || s.status === 'ready') return
  const cached = await isVoiceModelCached()
  patch({ status: cached ? 'cached' : 'absent' })
}

// ── worker ─────────────────────────────────────────────────────────────

type Pending = { resolve: (v: FixSpeech | null) => void; reject: (e: Error) => void; onProgress?: ProgressCallback }
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./wordfix.worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-wordfix' })
  worker.onmessage = (e: MessageEvent<unknown>) => {
    const msg = e.data
    if (!isFixResponse(msg)) return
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
    const err = new Error(e.message || 'Word-fix worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

type Body = FixRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

function call(body: Body, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<FixSpeech | null> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    signal?.addEventListener(
      'abort',
      () => {
        // A running ONNX session can't be interrupted: stop the worker (the model reloads from cache).
        pending.delete(id)
        disposeVoiceModel()
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    const transfer = body.type === 'speak' ? [body.reference.buffer as ArrayBuffer] : []
    getWorker().postMessage({ ...body, id } as FixRequest, transfer)
  })
}

/** Stop the worker and free the model (it stays downloaded). */
export function disposeVoiceModel(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('Voice model unloaded'))
  pending.clear()
  if (wordFixEngine.get().status === 'ready') patch({ status: 'cached' })
}

let download: AbortController | null = null

/** Download and initialise the model: the only path that fetches weights. */
export async function downloadVoiceModel(): Promise<boolean> {
  if (wordFixEngine.get().status === 'downloading') return false
  download = new AbortController()
  patch({ status: 'downloading', progress: { stage: 'download', progress: 0 }, error: null })
  try {
    if (!fakeVoice()) await call({ type: 'load' }, (progress) => patch({ progress }), download.signal)
    writeFlag(true)
    patch({ status: 'ready', progress: null })
    return true
  } catch (err) {
    const aborted = (err as Error).name === 'AbortError'
    patch({ status: (await isVoiceModelCached()) ? 'cached' : aborted ? 'absent' : 'error', progress: null, error: aborted ? null : (err as Error).message || 'Download failed' })
    return false
  } finally {
    download = null
  }
}

export function cancelVoiceDownload(): void {
  download?.abort()
}

/** Remove the model's files from every cache. */
export async function deleteVoiceModel(): Promise<void> {
  disposeVoiceModel()
  writeFlag(false)
  if (typeof caches !== 'undefined') {
    const prefix = `https://huggingface.co/${WORDFIX_MODEL.id}/`
    for (const name of CACHE_NAMES) {
      try {
        if (!(await caches.has(name))) continue
        const c = await caches.open(name)
        for (const req of await c.keys()) if (req.url.startsWith(prefix)) await c.delete(req)
      } catch {
        /* ignore */
      }
    }
  }
  patch({ status: 'absent', error: null })
}

/** Is the model usable right now (downloaded, or the e2e stand-in)? */
export function voiceModelUsable(): boolean {
  const s = wordFixEngine.get().status
  return s === 'ready' || s === 'cached'
}

/**
 * Speak `text` in the voice of `reference` (mono, model rate). Throws when the model is not
 * downloaded: callers offer Cut / Beep instead.
 */
export async function speakFix(text: string, reference: Float32Array, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<FixSpeech> {
  if (!voiceModelUsable()) throw new Error('Voice model is not downloaded')
  if (fakeVoice()) {
    onProgress?.({ stage: 'speak', progress: 1 })
    return { sampleRate: WORDFIX_MODEL.sampleRate, audio: syntheticSpeech(text, WORDFIX_MODEL.sampleRate) }
  }
  const r = await call({ type: 'speak', text, reference: new Float32Array(reference), exaggeration: 0.5 }, onProgress, signal)
  if (!r || !r.audio.length) throw new Error('The voice model returned no audio')
  if (wordFixEngine.get().status === 'cached') patch({ status: 'ready' })
  return r
}

/**
 * Main-thread client for the IndicXlit worker. Nothing is created or downloaded until the
 * user turns on AI spelling.
 */
import type { ProgressCallback } from '../engine/types'
import { isXlitResponse, MAX_XLIT_WORDS, type XlitRequest, type XlitWord } from './xlit-protocol'

type Body = XlitRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never
type Pending = { resolve: (v: string[]) => void; reject: (e: Error) => void; onProgress?: ProgressCallback }

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./xlit.worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-xlit' })
  worker.onmessage = (e: MessageEvent<unknown>) => {
    const msg = e.data
    if (!isXlitResponse(msg)) return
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
    const err = new Error(e.message || 'Transliteration worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    disposeXlit()
  }
  return worker
}

function call(body: Body, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<string[]> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  const id = nextId++
  return new Promise<string[]>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    signal?.addEventListener(
      'abort',
      () => {
        pending.delete(id)
        disposeXlit()
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    getWorker().postMessage({ ...body, id } as XlitRequest)
  })
}

/** Transliterate native-script words with IndicXlit (downloads ~13 MB on first use). */
export async function transliterateWithModel(words: XlitWord[], onProgress?: ProgressCallback, signal?: AbortSignal): Promise<string[]> {
  const out: string[] = []
  for (let i = 0; i < words.length; i += MAX_XLIT_WORDS) {
    out.push(...(await call({ type: 'xlit', words: words.slice(i, i + MAX_XLIT_WORDS) }, onProgress, signal)))
  }
  return out
}

/** Free the model and stop the worker. */
export function disposeXlit(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new DOMException('Aborted', 'AbortError'))
  pending.clear()
}

/**
 * Main-thread client for the speaker worker (diarization + camera sync). The worker, and the
 * neural engine's runtime inside it, load lazily the first time they are used.
 */
import type { DiarizeResult } from './quick'
import type { SyncResult } from './sync'
import type { SpeakerRequest, SpeakerResponse } from './diarize.worker'

let worker: Worker | null = null
let seq = 0

function getWorker(): Worker {
  worker ??= new Worker(new URL('./diarize.worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-speakers' })
  return worker
}

type Req = SpeakerRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

function call<T>(req: Req, transfer: Transferable[], onProgress?: (stage: string, p: number) => void, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined') return reject(new Error('Speaker detection needs Web Workers'))
    const w = getWorker()
    const id = ++seq
    const cleanup = () => {
      w.removeEventListener('message', onMsg)
      w.removeEventListener('error', onError)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      cleanup()
      // A running inference can't be interrupted: drop the worker, a fresh one spins up next time.
      w.terminate()
      if (worker === w) worker = null
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const onError = (e: ErrorEvent) => {
      e.preventDefault()
      cleanup()
      w.terminate()
      if (worker === w) worker = null
      reject(new Error(e.message || 'Speaker worker failed'))
    }
    const onMsg = (e: MessageEvent<SpeakerResponse>) => {
      const m = e.data
      if (m.id !== id) return
      if (m.type === 'progress') onProgress?.(m.stage, m.progress)
      else if (m.type === 'error') {
        cleanup()
        reject(new Error(m.message))
      } else {
        cleanup()
        resolve(m.result as T)
      }
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)
    w.addEventListener('message', onMsg)
    w.addEventListener('error', onError)
    w.postMessage({ ...req, id }, transfer)
  })
}

/** Diarize 16 kHz mono audio in the worker. */
export function diarizeInWorker(
  samples: Float32Array,
  opts: { engine: 'quick' | 'neural'; numSpeakers?: number; onProgress?: (stage: string, p: number) => void; signal?: AbortSignal },
): Promise<DiarizeResult> {
  const copy = new Float32Array(samples)
  return call<DiarizeResult>({ type: 'diarize', engine: opts.engine, samples: copy, sampleRate: 16000, numSpeakers: opts.numSpeakers ?? 0 }, [copy.buffer], opts.onProgress, opts.signal)
}

/** Offset of camera B against the main audio (both 16 kHz mono). */
export function syncInWorker(main: Float32Array, camB: Float32Array, opts: { maxOffset?: number; signal?: AbortSignal } = {}): Promise<SyncResult> {
  const a = new Float32Array(main)
  const b = new Float32Array(camB)
  return call<SyncResult>({ type: 'sync', main: a, camB: b, sampleRate: 16000, maxOffset: opts.maxOffset ?? 120 }, [a.buffer, b.buffer], undefined, opts.signal)
}

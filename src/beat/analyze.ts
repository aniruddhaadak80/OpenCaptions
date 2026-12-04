/**
 * Main-thread client for beat analysis. The worker loads lazily on first use; without Workers
 * (tests, very old browsers) the same detector runs inline.
 */
import { detectBeats, type BeatGrid } from './detect'
import type { BeatRequest, BeatResponse } from './protocol'

let worker: Worker | null = null
let seq = 0

function getWorker(): Worker {
  worker ??= new Worker(new URL('./beat.worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-beat' })
  return worker
}

/** Detect the beat grid of a mono signal. */
export function analyzeBeats(data: Float32Array, sampleRate: number): Promise<Omit<BeatGrid, 'key'> | null> {
  if (typeof Worker === 'undefined') return Promise.resolve(detectBeats(data, sampleRate))
  return new Promise((resolve, reject) => {
    const w = getWorker()
    const id = ++seq
    const onMsg = (e: MessageEvent<BeatResponse>) => {
      const m = e.data
      if (!m || m.id !== id) return
      w.removeEventListener('message', onMsg)
      w.removeEventListener('error', onErr)
      if (m.type === 'done') resolve(m.grid)
      else reject(new Error(m.message))
    }
    const onErr = (e: ErrorEvent) => {
      w.removeEventListener('message', onMsg)
      w.removeEventListener('error', onErr)
      w.terminate()
      if (worker === w) worker = null
      reject(new Error(e.message || 'Beat worker failed'))
    }
    w.addEventListener('message', onMsg)
    w.addEventListener('error', onErr)
    const copy = new Float32Array(data)
    w.postMessage({ id, data: copy, sampleRate } satisfies BeatRequest, [copy.buffer])
  })
}

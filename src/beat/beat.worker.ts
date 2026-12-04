/// <reference lib="webworker" />
/**
 * Beat-detection worker: spectral-flux onsets + tempo/phase for one mono music track per request,
 * off the main thread so long uploads never stall the editor.
 */
import { isRecord } from '../lib/worker-message'
import { detectBeats } from './detect'
import { isBeatRequest, type BeatResponse } from './protocol'

const post = (m: BeatResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

self.onmessage = (e: MessageEvent<unknown>) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req = e.data
  if (!isBeatRequest(req)) {
    const id = isRecord(req) && typeof req.id === 'number' ? req.id : -1
    post({ id, type: 'error', message: 'Malformed beat request' })
    return
  }
  try {
    post({ id: req.id, type: 'done', grid: detectBeats(req.data, req.sampleRate) })
  } catch (err) {
    post({ id: req.id, type: 'error', message: (err as Error).message })
  }
}

/// <reference lib="webworker" />
/**
 * Speaker worker: diarization (quick DSP engine, or the neural pyannote + WeSpeaker engine loaded
 * lazily) and second-camera audio sync. Keeps the heavy maths off the main thread.
 */
import { isRecord } from '../lib/worker-message'
import { quickDiarize, type DiarizeResult } from './quick'
import { findOffset, type SyncResult } from './sync'
import { relabelSegments } from './segments'

export type SpeakerRequest =
  | { id: number; type: 'diarize'; engine: 'quick' | 'neural'; samples: Float32Array; sampleRate: number; numSpeakers: number }
  | { id: number; type: 'sync'; main: Float32Array; camB: Float32Array; sampleRate: number; maxOffset: number }

export type SpeakerResponse =
  | { id: number; type: 'progress'; stage: string; progress: number }
  | { id: number; type: 'diarized'; result: DiarizeResult }
  | { id: number; type: 'synced'; result: SyncResult }
  | { id: number; type: 'error'; message: string }

const finite = (v: unknown, min = -Infinity, max = Infinity): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max

/** Accept only the request shapes above. */
export function isSpeakerRequest(v: unknown): v is SpeakerRequest {
  if (!isRecord(v) || !finite(v.id) || !finite(v.sampleRate, 1, 384000)) return false
  if (v.type === 'diarize') return (v.engine === 'quick' || v.engine === 'neural') && v.samples instanceof Float32Array && finite(v.numSpeakers, 0, 16)
  if (v.type === 'sync') return v.main instanceof Float32Array && v.camB instanceof Float32Array && finite(v.maxOffset, 0, 3600)
  return false
}

const post = (m: SpeakerResponse) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)

self.onmessage = async (e: MessageEvent<unknown>) => {
  // Only the page that spawned this worker may drive it.
  const origin = e.origin
  if (origin !== '' && origin !== self.location.origin) return
  const req = e.data
  if (!isSpeakerRequest(req)) {
    const id = isRecord(req) && typeof req.id === 'number' ? req.id : -1
    post({ id, type: 'error', message: 'Malformed speaker request' })
    return
  }
  const { id } = req
  const onProgress = (stage: string, progress: number) => post({ id, type: 'progress', stage, progress })
  try {
    if (req.type === 'sync') {
      onProgress('sync', 0.1)
      post({ id, type: 'synced', result: findOffset(req.main, req.camB, req.sampleRate, req.maxOffset) })
      return
    }
    let result: DiarizeResult
    if (req.engine === 'neural') {
      const { neuralDiarize } = await import('./neural')
      result = await neuralDiarize(req.samples, { numSpeakers: req.numSpeakers, onProgress })
    } else result = quickDiarize(req.samples, req.sampleRate, { numSpeakers: req.numSpeakers, onProgress })
    post({ id, type: 'diarized', result: { ...result, segments: relabelSegments(result.segments) } })
  } catch (err) {
    post({ id, type: 'error', message: (err as Error).message })
  }
}

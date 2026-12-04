/**
 * Thin client for the app's own Whisper worker (src/engine/worker.ts), reused unchanged: the
 * same model ids, dtypes, self-hosted ONNX Runtime and request validation as the web app.
 * The app's client.ts runs whole-file pipelines; live captions need single-window calls.
 */
import type { DetectResult, LoadResult, WorkerRequest, WorkerResponse } from '../../../../src/engine/protocol'
import type { EngineProgress, ModelSize, Word } from '../../../../src/engine/types'
import { sanitizeWords } from '../shared/messages'

type Body = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

/** Accept only the response shapes in the engine protocol. */
export function parseWorkerResponse(v: unknown): WorkerResponse | null {
  if (!isObj(v) || typeof v.id !== 'number' || typeof v.type !== 'string') return null
  if (v.type === 'error') return typeof v.message === 'string' ? { id: v.id, type: 'error', message: v.message.slice(0, 500) } : null
  if (v.type === 'progress') {
    const p = v.progress
    if (!isObj(p) || typeof p.stage !== 'string' || typeof p.progress !== 'number') return null
    return { id: v.id, type: 'progress', progress: { stage: p.stage, progress: p.progress, detail: typeof p.detail === 'string' ? p.detail : undefined } }
  }
  if (v.type === 'ok') return { id: v.id, type: 'ok', result: v.result as LoadResult | DetectResult | Word[] }
  return null
}

export class Engine {
  private worker: Worker
  private nextId = 1
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (p: EngineProgress) => void }>()

  constructor() {
    this.worker = new Worker(new URL('../../../../src/engine/worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-whisper' })
    this.worker.onmessage = (e: MessageEvent) => {
      const msg = parseWorkerResponse(e.data)
      if (!msg) return
      const p = this.pending.get(msg.id)
      if (!p) return
      if (msg.type === 'progress') p.onProgress?.(msg.progress)
      else {
        this.pending.delete(msg.id)
        if (msg.type === 'ok') p.resolve(msg.result)
        else p.reject(new Error(msg.message))
      }
    }
    this.worker.onerror = (e) => {
      const err = new Error(e.message || 'Whisper worker crashed')
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
    }
  }

  private call<T>(body: Body, onProgress?: (p: EngineProgress) => void, transfer: Transferable[] = []): Promise<T> {
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress })
      this.worker.postMessage({ ...body, id }, transfer)
    })
  }

  load(model: ModelSize, onProgress?: (p: EngineProgress) => void): Promise<LoadResult> {
    return this.call<LoadResult>({ type: 'load', model, device: 'webgpu' }, onProgress)
  }

  async detect(audio: Float32Array): Promise<string> {
    const copy = audio.slice()
    const r = await this.call<DetectResult>({ type: 'detect', audio: copy }, undefined, [copy.buffer])
    return typeof r?.language === 'string' ? r.language : 'en'
  }

  async transcribe(audio: Float32Array, language: string, offsetSec: number): Promise<Word[]> {
    const raw = await this.call<unknown>({ type: 'transcribe', audio, language, offsetSec }, undefined, [audio.buffer])
    return sanitizeWords(raw) ?? []
  }

  dispose(): void {
    this.worker.terminate()
    for (const p of this.pending.values()) p.reject(new Error('Engine disposed'))
    this.pending.clear()
  }
}

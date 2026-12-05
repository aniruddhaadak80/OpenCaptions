/**
 * Main-thread client for the AI worker. The worker (and transformers.js) is only created on
 * the first translate / generate / load call, so opening the AI panel downloads nothing.
 */
import type { Device, ProgressCallback } from '../engine/types'
import type { LlmDtype, LlmTier } from './llm/tiers'
import type { AiRequest, AiResponse, ChatMessage, LlmTarget } from './protocol'
import type { TranslationModel } from './translate'

type Body = AiRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: ProgressCallback; stage?: string }

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()
/** Model the LLM calls use when the caller doesn't name one (set from the AI panel's choice). */
let defaultTarget: Required<LlmTarget> | null = null

export function setDefaultLlmTarget(target: Required<LlmTarget> | null): void {
  defaultTarget = target
}

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'opencaptions-ai' })
  worker.onmessage = (e: MessageEvent<AiResponse>) => {
    const msg = e.data
    const p = pending.get(msg.id)
    if (!p) return
    if (msg.type === 'progress') {
      p.stage = msg.progress.stage
      p.onProgress?.(msg.progress)
    } else {
      pending.delete(msg.id)
      if (msg.type === 'ok') p.resolve(msg.result)
      else p.reject(new Error(msg.message))
    }
  }
  worker.onerror = (e) => {
    const err = new Error(e.message || 'AI worker crashed')
    for (const p of pending.values()) p.reject(err)
    pending.clear()
    worker?.terminate()
    worker = null
  }
  return worker
}

function call<T>(body: Body, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  const id = nextId++
  return new Promise<T>((resolve, reject) => {
    const entry: Pending = { resolve: resolve as (v: unknown) => void, reject, onProgress }
    pending.set(id, entry)
    signal?.addEventListener(
      'abort',
      () => {
        if (!pending.has(id)) return
        pending.delete(id)
        if (entry.stage === 'generate' && worker) {
          // The model is loaded and generating: stop it early and keep it in memory.
          worker.postMessage({ id: nextId++, type: 'interrupt' } satisfies AiRequest)
        } else {
          // Downloading / loading can't be interrupted: terminate the worker (cached files stay).
          disposeAi()
        }
        reject(new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
    getWorker().postMessage({ ...body, id } as AiRequest)
  })
}

/** Translate sentences on-device. Downloads the model on first use. */
export function translateTexts(model: TranslationModel, texts: string[], onProgress?: ProgressCallback, signal?: AbortSignal): Promise<string[]> {
  if (!texts.length) return Promise.resolve([])
  return call<string[]>({ type: 'translate', model, texts }, onProgress, signal)
}

export interface GenerateOptions {
  device?: Device
  tier?: LlmTier
  dtype?: LlmDtype
  maxNewTokens?: number
  onProgress?: ProgressCallback
  signal?: AbortSignal
}

function target(opts: { device?: Device; tier?: LlmTier; dtype?: LlmDtype }): LlmTarget {
  if (opts.tier) return { device: opts.device ?? 'webgpu', tier: opts.tier, dtype: opts.dtype }
  if (defaultTarget) return defaultTarget
  return { device: opts.device ?? 'webgpu' }
}

/** Run the instruct LLM on a chat (greedy). Uses the AI panel's model unless one is named. */
export function generateText(messages: ChatMessage[], opts: GenerateOptions = {}): Promise<string> {
  const maxNewTokens = Math.max(1, Math.min(1024, Math.round(opts.maxNewTokens ?? 200)))
  return call<string>({ type: 'generate', ...target(opts), messages, maxNewTokens }, opts.onProgress, opts.signal)
}

/** Download (when not cached) and initialise an LLM. Resolves with the device it runs on. */
export function loadLlm(t: Required<LlmTarget>, onProgress?: ProgressCallback, signal?: AbortSignal): Promise<{ device: Device }> {
  return call<{ device: Device }>({ type: 'load', ...t }, onProgress, signal)
}

/** Free every AI model and stop the worker. */
export function disposeAi(): void {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error('AI models unloaded'))
  pending.clear()
}

/** True while the AI worker exists (a model may be in memory). */
export function aiWorkerAlive(): boolean {
  return worker != null
}

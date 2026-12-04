/// <reference lib="webworker" />
/**
 * Noise-removal worker: loads the self-hosted RNNoise wasm (bundled, ~110 kB) on first use and
 * denoises one mono signal per request, posting progress as it goes.
 */
import createRNNWasmModule, { type RnnoiseModule } from '@jitsi/rnnoise-wasm/dist/rnnoise.js'
import wasmUrl from '@jitsi/rnnoise-wasm/dist/rnnoise.wasm?url'
import { denoiseMono } from './denoise-core'

export type DenoiseRequest = { id: number; data: Float32Array; sampleRate: number }
export type DenoiseResponse =
  | { id: number; type: 'progress'; progress: number }
  | { id: number; type: 'done'; data: Float32Array; vad: Float32Array }
  | { id: number; type: 'error'; message: string }

let mod: Promise<RnnoiseModule> | null = null

self.onmessage = async (e: MessageEvent<DenoiseRequest>) => {
  const { id, data, sampleRate } = e.data
  const post = (m: DenoiseResponse, t: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t)
  try {
    mod ??= createRNNWasmModule({ locateFile: () => wasmUrl })
    const m = await mod
    const r = denoiseMono(m, data, sampleRate, (p) => post({ id, type: 'progress', progress: p }))
    post({ id, type: 'done', data: r.data, vad: r.vad }, [r.data.buffer, r.vad.buffer])
  } catch (err) {
    post({ id, type: 'error', message: (err as Error).message })
  }
}

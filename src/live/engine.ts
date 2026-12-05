/**
 * Recognisers for live captions. `whisper` is the app's on-device Whisper worker (WebGPU, WASM
 * fallback), fed one rolling window at a time. `demo` needs no download: it "hears" a fixed
 * script wherever the audio is loud enough, so the page, the styles and an OBS overlay can be
 * set up and tested before the model is downloaded (and the end-to-end tests run without it).
 */
import { getWorkerRunner, loadEngine } from '../engine/client'
import type { Device, ModelSize, ProgressCallback, Word } from '../engine/types'
import { LIVE_RATE, rms } from './audio'

export type LiveEngineId = 'whisper' | 'demo'

export interface LiveEngine {
  readonly id: LiveEngineId
  /** Download / initialise. Resolves with the device in use. */
  load(onProgress?: ProgressCallback): Promise<{ device: Device | 'none' }>
  /** Spoken language of a stretch of 16 kHz audio. */
  detect(audio: Float32Array): Promise<string>
  /** Words in a window, in stream time (offsetSec = stream time of audio[0]). */
  transcribe(audio: Float32Array, opts: { language: string; offsetSec: number }): Promise<Word[]>
}

export function whisperEngine(model: ModelSize = 'base', device: Device = 'webgpu'): LiveEngine {
  return {
    id: 'whisper',
    async load(onProgress) {
      const r = await loadEngine({ model, device, onProgress })
      return { device: r.device }
    },
    async detect(audio) {
      return (await getWorkerRunner().detectLanguage(audio)).language
    },
    transcribe(audio, opts) {
      return getWorkerRunner().transcribeWindow(audio, opts)
    },
  }
}

/** Seconds per scripted demo word. */
export const DEMO_WORD_SEC = 0.42

/**
 * Deterministic stand-in for Whisper. Script word i belongs to stream time
 * [i·DEMO_WORD_SEC, i·DEMO_WORD_SEC + 0.36) and is "heard" when that stretch has any sound.
 * The same audio always gives the same words, so the rolling window commits them exactly as it
 * would commit agreeing Whisper hypotheses.
 */
export function demoEngine(script: string, opts: { delayMs?: number; language?: string } = {}): LiveEngine {
  const words = script.split(/\s+/).filter(Boolean)
  const delay = opts.delayMs ?? 120
  const language = opts.language ?? 'en'
  return {
    id: 'demo',
    async load(onProgress) {
      onProgress?.({ stage: 'ready', progress: 1, detail: 'demo' })
      return { device: 'none' }
    },
    async detect() {
      return language
    },
    async transcribe(audio, { offsetSec }) {
      if (delay) await new Promise((r) => setTimeout(r, delay))
      const out: Word[] = []
      if (!words.length) return out
      const endSec = offsetSec + audio.length / LIVE_RATE
      const first = Math.ceil(offsetSec / DEMO_WORD_SEC - 1e-9)
      for (let i = first; ; i++) {
        const start = i * DEMO_WORD_SEC
        const end = start + DEMO_WORD_SEC * 0.86
        if (end > endSec - 0.05) break
        const a = Math.floor((start - offsetSec) * LIVE_RATE)
        const b = Math.floor((end - offsetSec) * LIVE_RATE)
        if (rms(audio, a, b) < 0.004) continue
        out.push({ id: `d${i}`, text: words[i % words.length], start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 })
      }
      return out
    },
  }
}

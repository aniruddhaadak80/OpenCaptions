/**
 * Demo engine: a stand-in for Whisper that needs no model download. It "hears" a word wherever
 * the audio is loud for a while and names it after its absolute time, so overlapping chunks
 * agree on the same words, exactly like a real model would. Used by end-to-end tests of long
 * media (chunking, de-duplication, progress, cancel, resume) and for trying the editor offline.
 * Opt-in only: `?engine=demo` in the URL (kept for the tab's session).
 */
import { frameRms, SAMPLE_RATE } from './silence'
import type { WhisperRunner } from './pipeline'
import type { Word } from './types'

const FLAG = 'oc:engine'

/** True when this tab asked for the demo engine. */
export function isDemoEngine(): boolean {
  try {
    const q = new URLSearchParams(globalThis.location?.search ?? '').get('engine')
    if (q === 'demo') globalThis.sessionStorage?.setItem(FLAG, 'demo')
    else if (q) globalThis.sessionStorage?.removeItem(FLAG)
    return globalThis.sessionStorage?.getItem(FLAG) === 'demo'
  } catch {
    return false
  }
}

/** Milliseconds each chunk takes (`?demoDelay=40`), so progress and cancel can be observed. */
function demoDelayMs(): number {
  try {
    const v = Number(new URLSearchParams(globalThis.location?.search ?? '').get('demoDelay'))
    return Number.isFinite(v) && v > 0 ? Math.min(v, 5000) : 0
  } catch {
    return 0
  }
}

const VOCAB = ['open', 'captions', 'make', 'every', 'long', 'video', 'easy', 'to', 'follow', 'and', 'share', 'today']

/** The demo word heard at an absolute time: stable across chunks. */
export function demoWordAt(startSec: number): string {
  const k = Math.round(startSec * 10)
  return `${VOCAB[k % VOCAB.length]}${k}`
}

const FRAME = 0.05
const LOUD = 0.02

/** Words = loud runs of at least 0.15 s, split every 0.6 s, timed in absolute seconds. */
export function demoWords(audio: Float32Array, offsetSec: number, sampleRate = SAMPLE_RATE): Word[] {
  // Frames on the absolute 50 ms grid, so overlapping chunks see identical onsets.
  const skip = Math.min(audio.length, Math.round((Math.ceil(offsetSec / FRAME - 1e-6) * FRAME - offsetSec) * sampleRate))
  offsetSec += skip / sampleRate
  const rms = frameRms(audio.subarray(skip), sampleRate, FRAME)
  const words: Word[] = []
  let runStart = -1
  const flush = (endFrame: number) => {
    if (runStart < 0) return
    const s0 = runStart * FRAME
    const s1 = endFrame * FRAME
    const cutAtStart = runStart === 0 && offsetSec > FRAME
    runStart = -1
    // Half-heard at the window's left edge: the previous (overlapping) chunk heard it whole.
    if (s1 - s0 < 0.15 || cutAtStart) return
    for (let s = s0; s < s1 - 0.1; s += 0.6) {
      const start = Math.round((offsetSec + s) * 1000) / 1000
      const end = Math.round((offsetSec + Math.min(s1, s + 0.6)) * 1000) / 1000
      words.push({ id: `d${words.length}`, text: demoWordAt(start), start, end })
    }
  }
  for (let f = 0; f < rms.length; f++) {
    if (rms[f] >= LOUD) {
      if (runStart < 0) runStart = f
    } else flush(f)
  }
  // A run cut by the window edge is left out, as Whisper drops half-heard words; the next
  // (overlapping) chunk hears it whole.
  runStart = -1
  return words
}

export function demoRunner(delayMs = demoDelayMs()): WhisperRunner {
  const wait = () => (delayMs ? new Promise((r) => setTimeout(r, delayMs)) : Promise.resolve())
  return {
    detectLanguage: async () => {
      await wait()
      return { language: 'en', probability: 1 }
    },
    transcribeWindow: async (audio, { offsetSec }) => {
      await wait()
      return demoWords(audio, offsetSec)
    },
  }
}

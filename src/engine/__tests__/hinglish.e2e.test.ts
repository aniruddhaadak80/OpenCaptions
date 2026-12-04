// @vitest-environment node
/**
 * Real Hinglish Whisper run in Node (onnxruntime-node) on a sample clip from the model card of
 * Oriserve/Whisper-Hindi2Hinglish-Swift (Apache-2.0). Downloads ~135 MB of weights on first run,
 * so it is opt-in:  OC_HINGLISH_E2E=1 npx vitest run src/engine/__tests__/hinglish.e2e.test.ts
 */
import { describe, expect, it } from 'vitest'
import { decodeWav, downmix, resampleLinear } from '../audio'
import { transcribeSamples, type WhisperRunner } from '../pipeline'
import { createWhisper, detectLanguage, transcribeWindow } from '../whisper'

const RUN = process.env.OC_HINGLISH_E2E === '1'
// "vah bas din mein kitni baar chalti hai?" (reference text from the model card widget)
const CLIP_URL = 'https://huggingface.co/Oriserve/Whisper-Hindi2Hinglish-Swift/resolve/main/audios/f89b6428-c58a-4355-ad63-0752b69f2d30.wav'
const MAX_BYTES = 5 * 1024 * 1024

async function loadClip(): Promise<Float32Array> {
  const u = new URL(CLIP_URL)
  if (u.protocol !== 'https:' || u.hostname !== 'huggingface.co') throw new Error('unexpected host')
  const res = await fetch(u)
  if (!res.ok) throw new Error(`download failed: ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength > MAX_BYTES || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RIFF') throw new Error('not a small wav')
  const wav = decodeWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  if (!wav) throw new Error('not a wav')
  return resampleLinear(downmix(wav.channels), wav.sampleRate)
}

describe.skipIf(!RUN)('Hinglish Whisper (Node, real model)', () => {
  it(
    'writes Hindi speech in Roman letters with word timestamps',
    async () => {
      const audio = await loadClip()
      const h = await createWhisper('hinglish', 'cpu')
      const runner: WhisperRunner = {
        detectLanguage: (a) => detectLanguage(h, a),
        transcribeWindow: (a, o) => transcribeWindow(h, a, o),
      }
      const t = await transcribeSamples(audio, runner)
      expect(t.language).toBe('hi')
      const text = t.words.map((w) => w.text.toLowerCase()).join(' ')
      expect(text).not.toMatch(/[\u0900-\u097f]/)
      expect(text).toContain('kitni')
      expect(text).toContain('baar')
      for (const w of t.words) expect(w.end).toBeGreaterThan(w.start)
      for (let i = 1; i < t.words.length; i++) expect(t.words[i].start).toBeGreaterThanOrEqual(t.words[i - 1].start)
    },
    180_000,
  )
})

// @vitest-environment node
/**
 * Real Whisper run in Node (onnxruntime-node) on a public-domain clip: JFK's 1961 inaugural
 * address excerpt, hosted by Hugging Face for transformers.js docs. Downloads ~40 MB of model
 * weights on first run, so it is opt-in:  OC_WHISPER_E2E=1 npx vitest run src/engine
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeWav, downmix, resampleLinear } from '../audio'
import { buildCutList, keptDuration } from '../cutlist'
import { toASS, toSRT } from '../exporters'
import { transcribeSamples, type WhisperRunner } from '../pipeline'
import { createWhisper, detectLanguage, transcribeWindow } from '../whisper'

const RUN = process.env.OC_WHISPER_E2E === '1'
const CLIP_URL = 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav'

const FR_URL = 'https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/french-audio.mp3'
const dir = join(tmpdir(), 'opencaptions-e2e')

async function download(url: string, file: string) {
  if (existsSync(file)) return
  mkdirSync(dir, { recursive: true })
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`)
  writeFileSync(file, Buffer.from(await res.arrayBuffer()))
}

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

async function loadClip(name = 'jfk.wav'): Promise<Float32Array> {
  const file = join(dir, name)
  if (name === 'jfk.wav') await download(CLIP_URL, file)
  const buf = readFileSync(file)
  const wav = decodeWav(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
  if (!wav) throw new Error('not a wav')
  return resampleLinear(downmix(wav.channels), wav.sampleRate)
}

describe.skipIf(!RUN)('Whisper word timestamps (Node, real model)', () => {
  it(
    'transcribes, auto-detects English and times words across >30 s of audio',
    async () => {
      const clip = await loadClip()
      // clip + 4 s silence + clip  => ~26 s... repeat 3x so the pipeline must window it.
      const gap = new Float32Array(16000 * 4)
      const audio = new Float32Array(clip.length * 3 + gap.length * 2)
      audio.set(clip, 0)
      audio.set(clip, clip.length + gap.length)
      audio.set(clip, 2 * (clip.length + gap.length))

      const h = await createWhisper('tiny', 'cpu')
      const runner: WhisperRunner = {
        detectLanguage: (a) => detectLanguage(h, a),
        transcribeWindow: (a, o) => transcribeWindow(h, a, o),
      }
      const t0 = Date.now()
      const t = await transcribeSamples(audio, runner)
      const elapsed = (Date.now() - t0) / 1000

      const text = t.words.map((w) => w.text).join(' ')
      console.log(`[e2e] ${t.durationSec}s audio in ${elapsed.toFixed(1)}s, lang=${t.language}, ${t.words.length} words`)
      console.log('[e2e]', text)
      console.log('[e2e] first words', JSON.stringify(t.words.slice(0, 6)))
      console.log(toSRT(t).split('\n').slice(0, 12).join('\n'))

      expect(t.language).toBe('en')
      expect(t.durationSec).toBeGreaterThan(30)
      expect(text.match(/Americans/g)?.length).toBe(3)
      expect(text.match(/country/gi)?.length ?? 0).toBeGreaterThanOrEqual(5)
      // Monotonic, in-range timestamps.
      for (let i = 0; i < t.words.length; i++) {
        const w = t.words[i]
        expect(w.end).toBeGreaterThanOrEqual(w.start)
        expect(w.end).toBeLessThanOrEqual(t.durationSec + 0.01)
        if (i) expect(w.start).toBeGreaterThanOrEqual(t.words[i - 1].start)
      }
      // "Americans" in each copy starts ~clipLen+4 s apart.
      const am = t.words.filter((w) => /Americans/.test(w.text)).map((w) => w.start)
      const period = (clip.length + gap.length) / 16000
      expect(am[1] - am[0]).toBeGreaterThan(period - 1)
      expect(am[1] - am[0]).toBeLessThan(period + 1)
      // No word should swallow the 4 s gaps after tightening.
      expect(Math.max(...t.words.map((w) => w.end - w.start))).toBeLessThan(2)

      const kept = buildCutList(t, { minGapSec: 0.5, padSec: 0.1 })
      console.log(`[e2e] cut list keeps ${keptDuration(kept)}s of ${t.durationSec}s in ${kept.length} ranges`)
      expect(keptDuration(kept)).toBeLessThan(t.durationSec - 8)
      expect(toASS(t)).toMatch(/\{\\k\d+\}Americans/)
      await h.asr.dispose()
    },
    600_000,
  )

  it.skipIf(!hasFfmpeg())(
    'auto-detects French',
    async () => {
      const mp3 = join(dir, 'fr.mp3')
      await download(FR_URL, mp3)
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp3, '-ar', '16000', '-ac', '1', join(dir, 'fr.wav')])
      const audio = await loadClip('fr.wav')
      const h = await createWhisper('tiny', 'cpu')
      const lang = await detectLanguage(h, audio)
      const words = await transcribeWindow(h, audio, { language: lang.language })
      console.log('[e2e] fr', lang, words.map((w) => w.text).join(' '))
      expect(lang.language).toBe('fr')
      expect(words.length).toBeGreaterThan(3)
      await h.asr.dispose()
    },
    300_000,
  )
})

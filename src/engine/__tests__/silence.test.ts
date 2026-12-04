import { describe, expect, it } from 'vitest'
import { detectSilences, guardEdgeGaps, SAMPLE_RATE } from '../silence'
import { buildCutList } from '../cutlist'
import type { TimeRange, Transcript } from '../types'
import { words } from './helpers'

/** 16 kHz mono buffer: a 220 Hz tone inside each `voiced` range, digital silence elsewhere. */
function audio(durationSec: number, voiced: TimeRange[]): Float32Array {
  const out = new Float32Array(Math.round(durationSec * SAMPLE_RATE))
  for (const r of voiced) {
    for (let i = Math.round(r.start * SAMPLE_RATE); i < Math.min(out.length, Math.round(r.end * SAMPLE_RATE)); i++) {
      out[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE)
    }
  }
  return out
}

const covered = (kept: TimeRange[], from: number, to: number) =>
  kept.some((r) => r.start <= from + 1e-3 && r.end >= to - 1e-3)

describe('guardEdgeGaps (issue #20)', () => {
  // Speech runs 0.5-12.2 s and 12.5-15.8 s, but the transcript stops at 12.06 s:
  // Whisper dropped the last sentence, as in the 15.8 s QA clip.
  const duration = 15.8
  const samples = audio(duration, [
    { start: 0.5, end: 12.2 },
    { start: 12.5, end: 15.8 },
  ])
  const transcript: Transcript = {
    words: words('so@0.5-1.0 every@1.2-2.0 morning@4.0-6.0 that@6.8-9.0 is@9.2-12.06'),
    durationSec: duration,
    language: 'en',
  }
  const opts = { minGapSec: 0.5, padSec: 0.1 }

  it('without the guard, the untranscribed last sentence is cut as silence', () => {
    const kept = buildCutList(transcript, { removeFillers: false, silences: detectSilences(transcript, opts) })
    expect(covered(kept, 12.5, 15.8)).toBe(false)
  })

  it('keeps voiced audio after the last word (the last sentence stays in the video)', () => {
    const quiet = detectSilences(samples, opts)
    const gaps = guardEdgeGaps(detectSilences(transcript, opts), quiet, transcript.words)
    const kept = buildCutList(transcript, { removeFillers: false, silences: gaps })
    expect(covered(kept, 12.5, 15.8)).toBe(true)
    // Nothing voiced at the end is removed.
    for (const g of gaps) expect(g.end <= 12.5 || g.start >= 15.8).toBe(true)
  })

  it('still cuts the genuinely quiet lead-in before the first word', () => {
    const quiet = detectSilences(samples, opts)
    const gaps = guardEdgeGaps(detectSilences(transcript, opts), quiet, transcript.words)
    // 0-0.5 s is quiet but shorter than minGap, so nothing at the start; add a long quiet intro instead.
    const longIntro = audio(duration, [
      { start: 2.0, end: 12.2 },
      { start: 12.5, end: 15.8 },
    ])
    const t2: Transcript = { ...transcript, words: words('every@2.0-3.0 that@6.8-9.0 is@9.2-12.06') }
    const g2 = guardEdgeGaps(detectSilences(t2, opts), detectSilences(longIntro, opts), t2.words)
    expect(g2[0]).toEqual({ start: 0, end: 1.9 })
    expect(gaps.every((g) => g.start >= 0)).toBe(true)
  })

  it('leaves gaps between words unchanged', () => {
    const between: TimeRange[] = [{ start: 2.1, end: 3.9 }]
    // Audio says it is voiced there, but inner gaps are not edge gaps and pass through as-is.
    expect(guardEdgeGaps(between, [], transcript.words)).toEqual(between)
  })

  it('drops edge gaps entirely when there is no quiet audio at all', () => {
    const gaps = detectSilences(transcript, opts)
    const guarded = guardEdgeGaps(gaps, [], transcript.words)
    expect(guarded.some((g) => g.start >= 12)).toBe(false)
  })
})

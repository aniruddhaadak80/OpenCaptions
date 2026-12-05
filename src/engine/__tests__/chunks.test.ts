import { describe, expect, it } from 'vitest'
import { estimateEtaSec, mergeAllChunks, mergeChunkWords, normWord, planChunks, planChunksByDuration } from '../chunks'
import { transcribeSamples, type WhisperRunner } from '../pipeline'
import { checkpointKey, matchesPlan, memoryCheckpointStore, type CheckpointStore, type TranscriptCheckpoint } from '../resume'
import type { Word } from '../types'

const SR = 16000

/** Speech-like audio: 0.3 s tone bursts every 0.5 s, with a quiet gap at each `quietAt` second. */
function speech(seconds: number, quietAt: number[] = []): Float32Array {
  const a = new Float32Array(Math.round(seconds * SR))
  for (let i = 0; i < a.length; i++) {
    const t = i / SR
    const inWord = t % 0.5 < 0.3
    const quiet = quietAt.some((q) => Math.abs(t - q) < 0.25)
    a[i] = inWord && !quiet ? 0.3 * Math.sin(i / 5) : 0
  }
  return a
}

const w = (text: string, start: number, end = start + 0.3): Word => ({ id: text + start, text, start, end })

/** A fake Whisper that "hears" one word per 0.5 s of absolute time, like a real model would. */
function clockRunner(opts: { jitter?: number; dropEdge?: boolean } = {}): WhisperRunner & { calls: number[] } {
  const calls: number[] = []
  return {
    calls,
    detectLanguage: async () => ({ language: 'en', probability: 1 }),
    transcribeWindow: async (audio, { offsetSec }) => {
      calls.push(offsetSec)
      const dur = audio.length / SR
      const out: Word[] = []
      for (let k = Math.ceil(offsetSec / 0.5); k * 0.5 + 0.3 <= offsetSec + dur; k++) {
        // Real models drift a little between windows: shift by a jitter that depends on the window.
        const s = k * 0.5 + (opts.jitter ?? 0) * (calls.length % 2 ? 1 : -1)
        out.push({ id: `x${k}`, text: `word${k}`, start: s, end: s + 0.3 })
      }
      // Optionally lose the word cut by the window edge, as Whisper often does.
      if (opts.dropEdge && out.length > 2) out.pop()
      return out
    },
  }
}

describe('planChunks', () => {
  it('returns one chunk for short media', () => {
    expect(planChunks(speech(12))).toEqual([{ index: 0, start: 0, end: 12 }])
  })

  it('covers long media with overlapping windows no longer than chunkSec', () => {
    // 20 minutes keeps this fast on CI runners while still planning dozens of windows.
    const plan = planChunks(speech(1200))
    expect(plan.length).toBeGreaterThan(40)
    expect(plan[0].start).toBe(0)
    expect(plan[plan.length - 1].end).toBe(1200)
    for (let i = 0; i < plan.length; i++) {
      expect(plan[i].end - plan[i].start).toBeLessThanOrEqual(28 + 1e-6)
      expect(plan[i].index).toBe(i)
      if (i) {
        // Overlap of exactly 2 s, and always moving forward.
        expect(plan[i - 1].end - plan[i].start).toBeCloseTo(2, 3)
        expect(plan[i].start).toBeGreaterThan(plan[i - 1].start + 10)
      }
    }
  })

  it('cuts at a quiet point inside the search window', () => {
    // Continuous tone with one pause at 25.5 s.
    const a = new Float32Array(60 * SR).map((_, i) => (Math.abs(i / SR - 25.5) < 0.2 ? 0 : 0.3 * Math.sin(i / 5)))
    const plan = planChunks(a)
    expect(Math.abs(plan[0].end - 25.5)).toBeLessThan(0.3)
  })

  it('plans from a duration alone', () => {
    const plan = planChunksByDuration(100, { chunkSec: 30, overlapSec: 2 })
    expect(plan.map((c) => [c.start, c.end])).toEqual([
      [0, 30],
      [28, 58],
      [56, 86],
      [84, 100],
    ])
  })
})

describe('mergeChunkWords', () => {
  it('normalises words for matching', () => {
    expect(normWord('Hello,')).toBe('hello')
    expect(normWord('আমি।')).toBe('আমি')
    expect(normWord('...')).toBe('')
  })

  it('drops the copies both chunks heard in the overlap', () => {
    const a = [w('one', 10), w('two', 10.5), w('three', 11), w('four', 11.5)]
    const b = [w('three', 11.02), w('four', 11.48), w('five', 12), w('six', 12.5)]
    const m = mergeChunkWords(a, b, 10.9, 12)
    expect(m.map((x) => x.text)).toEqual(['one', 'two', 'three', 'four', 'five', 'six'])
  })

  it('splits at the middle of the overlap when the chunks disagree', () => {
    const a = [w('alpha', 20), w('bravo', 21.2), w('charlie', 22.6)]
    const b = [w('bravado', 21.25), w('charles', 22.62), w('delta', 23.5)]
    const m = mergeChunkWords(a, b, 21, 23)
    // Midpoint 22: "alpha bravo" from the first chunk, "charles delta" from the second.
    expect(m.map((x) => x.text)).toEqual(['alpha', 'bravo', 'charles', 'delta'])
  })

  it('removes a duplicate straddling the seam and keeps times monotonic', () => {
    const a = [w('hello', 5), w('there', 5.9)]
    const b = [w('there', 6.0), w('friend', 6.4)]
    const m = mergeChunkWords(a, b, 6.2, 6.3)
    expect(m.map((x) => x.text)).toEqual(['hello', 'there', 'friend'])
    for (let i = 1; i < m.length; i++) expect(m[i].start).toBeGreaterThanOrEqual(m[i - 1].start)
  })

  it('keeps everything when only one side heard the overlap', () => {
    const a = [w('a', 1)]
    const b = [w('b', 28.1), w('c', 28.6)]
    expect(mergeChunkWords(a, b, 28, 30).map((x) => x.text)).toEqual(['a', 'b', 'c'])
    expect(mergeChunkWords([w('a', 1), w('b', 28.2)], [w('z', 31)], 28, 30).map((x) => x.text)).toEqual(['a', 'b', 'z'])
  })

  it('keeps repeated words that are genuinely said twice', () => {
    const a = [w('no', 40), w('no', 40.5), w('no', 41)]
    const b = [w('no', 41.02), w('no', 41.5), w('way', 42)]
    const m = mergeChunkWords(a, b, 40.9, 42)
    expect(m.map((x) => x.text)).toEqual(['no', 'no', 'no', 'no', 'way'])
  })

  it('stitches a whole plan with no duplicates or losses (jitter + lost edge words)', () => {
    const plan = planChunksByDuration(300)
    const runner = clockRunner({ jitter: 0.04, dropEdge: true })
    return Promise.all(plan.map((c) => runner.transcribeWindow(new Float32Array(Math.round((c.end - c.start) * SR)), { language: 'en', offsetSec: c.start }))).then((results) => {
      const merged = mergeAllChunks(plan, results)
      const texts = merged.map((x) => x.text)
      expect(new Set(texts).size).toBe(texts.length)
      // Every word of the clock is there except possibly the last one lost at the very end.
      expect(texts.length).toBeGreaterThanOrEqual(Math.floor(300 / 0.5) - 2)
      for (let i = 1; i < merged.length; i++) expect(merged[i].start).toBeGreaterThanOrEqual(merged[i - 1].start)
    })
  })
})

describe('estimateEtaSec', () => {
  it('scales remaining media by the observed speed', () => {
    expect(estimateEtaSec(0, 10, 100)).toBeUndefined()
    expect(estimateEtaSec(60, 30, 120)).toBe(60)
    expect(estimateEtaSec(60, 30, 0)).toBe(0)
  })
})

describe('resumable transcription', () => {
  it('reports chunk progress with a time-left estimate', async () => {
    const seen: { chunk?: number; chunks?: number; etaSec?: number }[] = []
    const t = await transcribeSamples(speech(120), clockRunner(), { language: 'en', onProgress: (p) => p.stage === 'transcribe' && seen.push(p) })
    expect(seen[0]).toMatchObject({ chunk: 0, chunks: 5 })
    expect(seen.at(-1)).toMatchObject({ chunk: 5, chunks: 5, etaSec: 0 })
    expect(t.words.length).toBeGreaterThan(200)
    expect(new Set(t.words.map((x) => x.text)).size).toBe(t.words.length)
  })

  it('saves after each chunk, resumes after a cancel and clears when done', async () => {
    const audio = speech(150)
    const store = memoryCheckpointStore()
    const key = checkpointKey({ media: 'f1', model: 'base', durationSec: 150 })
    const ac = new AbortController()
    const first = clockRunner()
    const slow: WhisperRunner = {
      ...first,
      transcribeWindow: async (a, o) => {
        const r = await first.transcribeWindow(a, o)
        if (first.calls.length === 3) ac.abort()
        return r
      },
    }
    await expect(transcribeSamples(audio, slow, { language: 'en', signal: ac.signal, resume: { key, store } })).rejects.toThrow()
    const cp = await store.load(key)
    expect(cp?.done).toBe(2)

    const second = clockRunner()
    const progress: number[] = []
    const t = await transcribeSamples(audio, second, {
      language: 'en',
      resume: { key, store },
      onProgress: (p) => p.resumed != null && progress.push(p.resumed),
    })
    // Chunks 0 and 1 came from the checkpoint; only the rest ran again.
    expect(second.calls[0]).toBeGreaterThan(40)
    expect(second.calls.length).toBe(planChunks(audio).length - 2)
    expect(progress[0]).toBe(2)
    expect(await store.load(key)).toBeUndefined()

    const fresh = await transcribeSamples(audio, clockRunner(), { language: 'en' })
    expect(t.words.map((x) => x.text)).toEqual(fresh.words.map((x) => x.text))
  })

  it('ignores a checkpoint made for different audio', async () => {
    const store: CheckpointStore = memoryCheckpointStore()
    const key = 'k'
    const bogus: TranscriptCheckpoint = {
      v: 1,
      key,
      language: 'fr',
      plan: [{ index: 0, start: 0, end: 10 }, { index: 1, start: 8, end: 20 }],
      done: 1,
      words: [w('stale', 1)],
      elapsedSec: 1,
      updatedAt: 0,
    }
    await store.save(bogus)
    expect(matchesPlan(bogus, key, planChunks(speech(70)))).toBe(false)
    const t = await transcribeSamples(speech(70), clockRunner(), { language: 'en', resume: { key, store } })
    expect(t.language).toBe('en')
    expect(t.words.some((x) => x.text === 'stale')).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { LagClock, LiveChunker, StreamResampler, TARGET_RATE, appendWords, takeBatch } from '../src/shared/live'

const tone = (sec: number, rate = TARGET_RATE, amp = 0.3, f = 220) =>
  Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate))
const silence = (sec: number, rate = TARGET_RATE) => new Float32Array(Math.round(sec * rate))
const cat = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

describe('StreamResampler', () => {
  it.each([48000, 44100])('gives the same output in 128-sample blocks as in one call (%i Hz)', (rate) => {
    const input = tone(1, rate)
    const whole = new StreamResampler(rate).push(input)
    const r = new StreamResampler(rate)
    const parts: Float32Array[] = []
    for (let i = 0; i < input.length; i += 128) parts.push(r.push(input.subarray(i, i + 128)))
    const blocks = cat(...parts)
    expect(blocks.length).toBe(whole.length)
    for (let i = 0; i < whole.length; i++) expect(blocks[i]).toBeCloseTo(whole[i], 5)
  })

  it('produces about rate-ratio samples for 44.1 kHz input', () => {
    const r = new StreamResampler(44100)
    let n = 0
    const input = tone(2, 44100)
    for (let i = 0; i < input.length; i += 441) n += r.push(input.subarray(i, i + 441)).length
    expect(Math.abs(n - 2 * TARGET_RATE)).toBeLessThanOrEqual(2)
  })

  it('passes 16 kHz through and rejects bad rates', () => {
    const x = tone(0.1)
    expect(Array.from(new StreamResampler(16000).push(x))).toEqual(Array.from(x))
    expect(() => new StreamResampler(0)).toThrow(RangeError)
    expect(new StreamResampler(48000).push(new Float32Array(0)).length).toBe(0)
  })
})

describe('LiveChunker', () => {
  it('cuts at a pause after the minimum length', () => {
    const c = new LiveChunker()
    const out = c.push(cat(tone(3), silence(0.5), tone(1)))
    expect(out).toHaveLength(1)
    expect(out[0].offsetSec).toBe(0)
    const len = out[0].samples.length / TARGET_RATE
    expect(len).toBeGreaterThan(3)
    expect(len).toBeLessThan(3.5)
  })

  it('never cuts before minSec even at a pause', () => {
    const c = new LiveChunker({ minSec: 2.5 })
    expect(c.push(cat(tone(1), silence(0.5), tone(0.5)))).toHaveLength(0)
    expect(c.pendingSec).toBeCloseTo(2, 2)
  })

  it('cuts at maxSec without a pause, and windows are contiguous', () => {
    const c = new LiveChunker({ maxSec: 5 })
    const out = c.push(tone(16))
    expect(out.map((w) => w.samples.length / TARGET_RATE)).toEqual([5, 5, 5])
    expect(out.map((w) => w.offsetSec)).toEqual([0, 5, 10])
    const rest = c.flush()
    expect(rest?.offsetSec).toBe(15)
    expect(rest?.samples.length).toBe(TARGET_RATE)
  })

  it('accepts input bigger than its buffer and drops a tiny tail on flush', () => {
    const c = new LiveChunker({ maxSec: 2, minSec: 1 })
    const out = c.push(tone(8.3))
    expect(out.length).toBe(4)
    expect(c.flush()).toBeNull()
  })
})

describe('takeBatch', () => {
  const w = (offsetSec: number, sec: number) => ({ offsetSec, samples: tone(sec) })
  it('returns the single window as is', () => {
    const q = [w(0, 3)]
    const { batch, rest } = takeBatch(q)
    expect(batch).toBe(q[0])
    expect(rest).toEqual([])
  })
  it('merges a backlog up to maxSec', () => {
    const { batch, rest } = takeBatch([w(0, 7), w(7, 7), w(14, 7), w(21, 7), w(28, 7)], 28)
    expect(batch?.offsetSec).toBe(0)
    expect(batch?.samples.length).toBe(28 * TARGET_RATE)
    expect(rest.map((x) => x.offsetSec)).toEqual([28])
  })
  it('handles an empty queue', () => {
    expect(takeBatch([])).toEqual({ batch: null, rest: [] })
  })
})

describe('LagClock', () => {
  const word = (start: number) => ({ id: 'x', text: 'hi', start, end: start + 0.3 })
  it('returns null before the first batch', () => {
    expect(new LagClock().displayTime(1000)).toBeNull()
  })
  it('delays enough that the first word of a late batch is still ahead', () => {
    const c = new LagClock()
    c.onBatch(10_000, 5, [word(1)])
    const t = c.displayTime(10_000)!
    expect(t).toBeLessThanOrEqual(1)
    expect(c.delaySec).toBeCloseTo(4.25, 5)
  })
  it('eases the delay down slowly and keeps it within bounds', () => {
    const c = new LagClock(1, 0.6, 10)
    c.onBatch(0, 30, [word(0)])
    expect(c.delaySec).toBe(10)
    c.onBatch(1000, 31, [word(30.5)])
    expect(c.delaySec).toBeCloseTo(9.6, 5)
    c.onBatch(2000, 32, [])
    expect(c.delaySec).toBeCloseTo(9.6, 5)
    expect(c.displayTime(2000)).toBeCloseTo(32 - 9.6, 5)
  })
})

describe('appendWords', () => {
  it('keeps only the newest words', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `w${i}`, text: 'a', start: i, end: i + 0.5 }))
    const out = appendWords(mk(5), mk(3), 6)
    expect(out).toHaveLength(6)
    expect(out[0].id).toBe('w2')
  })
})

import { describe, expect, it } from 'vitest'
import { coverCrop, fitTitle, frameMetrics, sampleTimes, scoreFrame, THUMB_SIZES, wrapLines } from './thumbnail'

function image(w: number, h: number, px: (x: number, y: number) => number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = px(x, y)
      const i = (y * w + x) * 4
      d[i] = d[i + 1] = d[i + 2] = v
      d[i + 3] = 255
    }
  return d
}

describe('frame metrics and scoring', () => {
  it('measures sharpness, brightness and contrast', () => {
    const flat = frameMetrics(image(32, 32, () => 128), 32, 32)
    expect(flat.sharpness).toBeCloseTo(0)
    expect(flat.brightness).toBeCloseTo(128 / 255)
    expect(flat.contrast).toBeCloseTo(0)
    const checker = frameMetrics(image(32, 32, (x, y) => ((x + y) % 2 ? 230 : 30)), 32, 32)
    const soft = frameMetrics(image(32, 32, (x) => 30 + (200 * x) / 31), 32, 32)
    expect(checker.sharpness).toBeGreaterThan(soft.sharpness)
    expect(checker.contrast).toBeGreaterThan(0.3)
    expect(frameMetrics(new Uint8ClampedArray(0), 0, 0)).toEqual({ sharpness: 0, brightness: 0, contrast: 0 })
  })

  it('prefers a big centred face when the video has faces, sharpness otherwise', () => {
    const m = { sharpness: 300, brightness: 0.5, contrast: 0.2 }
    const face = { x: 0.5, y: 0.42, size: 0.35, score: 0.95, count: 1 }
    const edge = { ...face, x: 0.95, size: 0.08 }
    expect(scoreFrame(m, face, true)).toBeGreaterThan(scoreFrame(m, edge, true))
    expect(scoreFrame(m, edge, true)).toBeGreaterThan(scoreFrame(m, null, true))
    expect(scoreFrame({ ...m, sharpness: 900 }, null, false)).toBeGreaterThan(scoreFrame({ ...m, sharpness: 20 }, null, false))
    // Blown-out frames lose.
    expect(scoreFrame({ ...m, brightness: 0.97 }, null, false)).toBeLessThan(scoreFrame(m, null, false))
    for (const s of [scoreFrame(m, face, true), scoreFrame(m, null, false)]) {
      expect(s).toBeGreaterThanOrEqual(0)
      expect(s).toBeLessThanOrEqual(1)
    }
  })
})

describe('sampling and crop', () => {
  it('samples only kept parts of the edit', () => {
    const kept = [
      { start: 0, end: 10 },
      { start: 50, end: 60 },
    ]
    const times = sampleTimes(60, kept, 10)
    expect(times).toHaveLength(10)
    for (const t of times) expect((t >= 0 && t <= 10) || (t >= 50 && t <= 60)).toBe(true)
    expect(times[0]).toBeGreaterThan(0)
    expect(sampleTimes(0, [], 5)).toEqual([])
    expect(sampleTimes(20, [], 4)).toEqual([3.25, 7.75, 12.25, 16.75])
  })

  it('crops to cover the output aspect around the focus point', () => {
    const portrait = coverCrop(1920, 1080, THUMB_SIZES.portrait.width, THUMB_SIZES.portrait.height, { x: 0.8, y: 0.5 })
    expect(portrait.sh).toBe(1080)
    expect(portrait.sw).toBeCloseTo(607.5)
    expect(portrait.sx + portrait.sw / 2).toBeCloseTo(0.8 * 1920)
    const clamped = coverCrop(1920, 1080, 1080, 1920, { x: 1, y: 0.5 })
    expect(clamped.sx + clamped.sw).toBeCloseTo(1920)
    const land = coverCrop(1080, 1920, 1280, 720)
    expect(land.sw).toBe(1080)
    expect(land.sh).toBeCloseTo(607.5)
    expect(land.sy).toBeGreaterThanOrEqual(0)
  })
})

describe('title layout', () => {
  const measure = (s: string, size = 10) => s.length * size * 0.5
  it('wraps on words, or per character for scripts without spaces', () => {
    expect(wrapLines('one two three four', 40, (s) => measure(s))).toEqual(['one two', 'three', 'four'])
    expect(wrapLines('  ', 40, (s) => measure(s))).toEqual([])
    expect(wrapLines('これはテストです', 20, (s) => measure(s))).toEqual(['これはテ', 'ストです'])
  })

  it('finds the largest size that fits in the line budget', () => {
    const r = fitTitle('THIS CHANGES EVERYTHING', 300, 2, measure, { max: 200, min: 20 })
    expect(r.lines.length).toBeLessThanOrEqual(2)
    for (const l of r.lines) expect(measure(l, r.size)).toBeLessThanOrEqual(300)
    const smaller = fitTitle('THIS CHANGES EVERYTHING FOR EVERY CREATOR ON EARTH TODAY', 300, 2, measure, { max: 200, min: 20 })
    expect(smaller.size).toBeLessThan(r.size)
    const floor = fitTitle('x'.repeat(400), 100, 1, measure, { max: 50, min: 10 })
    expect(floor.size).toBe(10)
    expect(floor.lines).toHaveLength(1)
  })
})

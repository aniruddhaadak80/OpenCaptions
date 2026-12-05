import { describe, expect, it } from 'vitest'
import { estimateExportMemory, estimateFileSize, formatBytesShort, is4k, memoryBudgetBytes, planExportMemory, type ExportShape } from './memory'
import { PcmAccumulator } from '../lib/audio-stream'
import { formatClock } from '../lib/clock'

const MB = 1024 * 1024
const GB = 1024 * MB

const shape = (o: Partial<ExportShape> = {}): ExportShape => ({
  width: 1080,
  height: 1920,
  fps: 30,
  durationSec: 60,
  sourceDurationSec: 60,
  sourceWidth: 1920,
  sourceHeight: 1080,
  quality: 0.5,
  audioChannels: 2,
  ...o,
})

describe('export memory budget', () => {
  it('derives the budget from device memory, capped to what a tab can use', () => {
    expect(memoryBudgetBytes()).toBe(2 * GB)
    expect(memoryBudgetBytes(0.5)).toBe(1 * GB)
    expect(memoryBudgetBytes(4)).toBe(2 * GB)
    expect(memoryBudgetBytes(8)).toBe(4 * GB)
    expect(memoryBudgetBytes(32)).toBe(4 * GB)
    expect(memoryBudgetBytes(Number.NaN)).toBe(2 * GB)
  })

  it('estimates file size from the bitrate presets', () => {
    // 1080x1920 @30, quality 0.5: 0.12 bpp -> ~7.5 Mbit/s video + 128 kbit/s audio.
    const size = estimateFileSize(shape({ durationSec: 60 }))
    expect(size).toBeGreaterThan(50 * MB)
    expect(size).toBeLessThan(60 * MB)
  })

  it('keeps memory flat in duration when the output is streamed', () => {
    const short = estimateExportMemory(shape({ durationSec: 60, sourceDurationSec: 60, audioChannels: 0 }), { streamed: true })
    const long = estimateExportMemory(shape({ durationSec: 3600, sourceDurationSec: 3600, audioChannels: 0 }), { streamed: true })
    expect(long.total).toBe(short.total)
    const inMemory = estimateExportMemory(shape({ durationSec: 3600, sourceDurationSec: 3600, audioChannels: 0 }), { streamed: false })
    expect(inMemory.output).toBeGreaterThan(5 * GB)
  })

  it('a short clip needs no streaming and no warning', () => {
    const d = planExportMemory(shape(), 2 * GB, { canStream: true })
    expect(d).toMatchObject({ stream: false, monoAudio: false, warnings: [] })
  })

  it('an hour-long 1080p60 export streams to disk, goes mono and fits an 8 GB laptop', () => {
    const d = planExportMemory(shape({ fps: 60, durationSec: 3600, sourceDurationSec: 3600 }), memoryBudgetBytes(8), { canStream: true })
    expect(d.stream).toBe(true)
    expect(d.monoAudio).toBe(true)
    expect(d.warnings).toEqual([])
    expect(d.estimate.output).toBe(0)
    expect(d.estimate.total).toBeLessThan(4 * GB)
  })

  it('warns when it cannot stream and the file would not fit', () => {
    const d = planExportMemory(shape({ fps: 60, durationSec: 3600, sourceDurationSec: 3600 }), memoryBudgetBytes(8), { canStream: false })
    expect(d.stream).toBe(false)
    expect(d.warnings).toContain('memory')
  })

  it('warns before 60 fps from a 4K source, in either orientation', () => {
    expect(is4k(3840, 2160)).toBe(true)
    expect(is4k(2160, 3840)).toBe(true)
    expect(is4k(2560, 1440)).toBe(false)
    expect(planExportMemory(shape({ fps: 60, sourceWidth: 3840, sourceHeight: 2160 }), 4 * GB, { canStream: true }).warnings).toContain('4k60')
    expect(planExportMemory(shape({ fps: 30, sourceWidth: 3840, sourceHeight: 2160 }), 4 * GB, { canStream: true }).warnings).not.toContain('4k60')
  })

  it('formats sizes', () => {
    expect(formatBytesShort(300 * MB)).toBe('300 MB')
    expect(formatBytesShort(2.5 * GB)).toBe('2.5 GB')
  })
})

describe('streaming PCM accumulator', () => {
  it('mixes stereo packets to mono and places them by timestamp', () => {
    const acc = new PcmAccumulator(1000, 1, 1)
    acc.add([new Float32Array(500).fill(1), new Float32Array(500).fill(0)], 1000, 0)
    acc.add([new Float32Array(250).fill(0.2), new Float32Array(250).fill(0.2)], 1000, 0.75)
    const [mono] = acc.result()
    expect(mono.length).toBe(1000)
    expect(mono[10]).toBeCloseTo(0.5)
    expect(mono[600]).toBe(0) // a gap stays silent
    expect(mono[800]).toBeCloseTo(0.2)
  })

  it('resamples 48 kHz packets to 16 kHz', () => {
    const acc = new PcmAccumulator(16000, 1, 2)
    const ramp = new Float32Array(48000).map((_, i) => i / 48000)
    acc.add([ramp], 48000, 0)
    acc.add([ramp.map((v) => 1 + v)], 48000, 1)
    const [out] = acc.result()
    expect(out.length).toBe(32000)
    expect(out[8000]).toBeCloseTo(0.5, 3)
    expect(out[24000]).toBeCloseTo(1.5, 3)
  })

  it('duplicates mono sources to stereo and trims to what was decoded', () => {
    const acc = new PcmAccumulator(100, 2, 10)
    acc.add([new Float32Array(50).fill(0.3)], 100, 0)
    const [l, r] = acc.result()
    expect(l.length).toBe(50)
    expect(r[49]).toBeCloseTo(0.3)
  })
})

describe('formatClock', () => {
  it('formats time-left labels', () => {
    expect(formatClock(5)).toBe('0:05')
    expect(formatClock(75)).toBe('1:15')
    expect(formatClock(3725)).toBe('1:02:05')
    expect(formatClock(-3)).toBe('0:00')
  })
})

import { describe, expect, it, vi } from 'vitest'
import { LiveSession, type LiveEngine } from '../src/offscreen/session'
import type { CaptureStatus } from '../src/shared/messages'
import type { Word } from '../../../src/engine/types'

const RATE = 48000
const tone = (sec: number) => Float32Array.from({ length: Math.round(sec * RATE) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 200 * i) / RATE))
const silence = (sec: number) => new Float32Array(Math.round(sec * RATE))

function fakeEngine(over: Partial<LiveEngine> = {}): LiveEngine & { calls: { offset: number; sec: number; language: string }[] } {
  const calls: { offset: number; sec: number; language: string }[] = []
  return {
    calls,
    load: vi.fn(async (_m, onProgress) => {
      onProgress?.({ stage: 'download', progress: 0.5 })
      return { device: 'wasm' as const }
    }),
    detect: vi.fn(async () => 'bn'),
    transcribe: vi.fn(async (audio: Float32Array, language: string, offsetSec: number): Promise<Word[]> => {
      calls.push({ offset: offsetSec, sec: audio.length / 16000, language })
      return [
        { id: 'w0', text: 'আমি', start: offsetSec + 0.1, end: offsetSec + 0.4 },
        { id: 'w1', text: 'ভাত', start: offsetSec + 0.5, end: offsetSec + 0.9 },
      ]
    }),
    ...over,
  }
}

function sink() {
  const statuses: CaptureStatus[] = []
  const batches: { words: Word[]; now: number; language: string }[] = []
  return {
    statuses,
    batches,
    words: (words: Word[], now: number, language: string) => batches.push({ words, now, language }),
    status: (s: CaptureStatus) => statuses.push(s),
  }
}

describe('LiveSession', () => {
  it('reports loading progress, then listening with the device', async () => {
    const s = sink()
    const live = new LiveSession(fakeEngine(), s, RATE, { model: 'tiny', language: 'en' })
    await live.start()
    expect(s.statuses).toEqual([
      { state: 'loading', progress: 0 },
      { state: 'loading', progress: 0.5 },
      { state: 'listening', device: 'wasm', language: 'en' },
    ])
  })

  it('transcribes pause-aligned windows with capture-relative offsets and unique ids', async () => {
    const engine = fakeEngine()
    const s = sink()
    const live = new LiveSession(engine, s, RATE, { model: 'tiny', language: 'auto' })
    await live.start()
    // Audio arrives in 100 ms blocks like the worklet sends it.
    const audio = new Float32Array([...tone(3), ...silence(0.6), ...tone(3), ...silence(0.6)])
    for (let i = 0; i < audio.length; i += 4800) live.push(audio.subarray(i, i + 4800))
    await live.idle
    live.stop()
    await live.idle
    expect(engine.detect).toHaveBeenCalledTimes(1)
    expect(engine.calls.length).toBeGreaterThanOrEqual(2)
    expect(engine.calls[0].offset).toBe(0)
    expect(engine.calls[1].offset).toBeGreaterThan(3)
    expect(engine.calls.every((c) => c.language === 'bn')).toBe(true)
    const ids = s.batches.flatMap((b) => b.words.map((w) => w.id))
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids[0]).toBe('l0')
    expect(s.batches[0].language).toBe('bn')
    expect(s.batches[0].now).toBeGreaterThan(3)
    expect(s.statuses.some((x) => x.state === 'listening' && x.language === 'bn')).toBe(true)
  })

  it('skips silent windows without calling Whisper', async () => {
    const engine = fakeEngine()
    const live = new LiveSession(engine, sink(), RATE, { model: 'tiny', language: 'en' })
    await live.start()
    live.push(silence(8))
    await live.idle
    expect(engine.transcribe).not.toHaveBeenCalled()
  })

  it('queues audio while the model loads and catches up in one batch', async () => {
    let release!: () => void
    const engine = fakeEngine({ load: () => new Promise((r) => (release = () => r({ device: 'webgpu' }))) })
    const live = new LiveSession(engine, sink(), RATE, { model: 'base', language: 'hi' })
    const started = live.start()
    live.push(tone(20))
    release()
    await started
    await live.idle
    expect(engine.calls[0]).toMatchObject({ offset: 0, language: 'hi' })
    expect(engine.calls[0].sec).toBeGreaterThanOrEqual(14)
  })

  it('reports a model error', async () => {
    const s = sink()
    const live = new LiveSession(fakeEngine({ load: async () => Promise.reject(new Error('offline')) }), s, RATE, { model: 'tiny', language: 'en' })
    await live.start()
    expect(s.statuses.at(-1)).toEqual({ state: 'error', error: 'errModel' })
  })

  it('survives a failed window', async () => {
    const engine = fakeEngine({ transcribe: vi.fn(async () => Promise.reject(new Error('boom'))) })
    const s = sink()
    const live = new LiveSession(engine, s, RATE, { model: 'tiny', language: 'en' })
    await live.start()
    live.push(tone(8))
    await live.idle
    expect(s.batches).toEqual([])
    expect(s.statuses.at(-1)?.state).toBe('listening')
  })
})

import { describe, expect, it, vi } from 'vitest'
import type { Word } from '../../engine/types'
import { hasVoice, LIVE_RATE, meterLevel, rms, StreamResampler } from '../audio'
import { Broadcaster, type Transport } from '../broadcast'
import type { Capture, CaptureFactory } from '../capture'
import { DisplayScheduler, renderTime } from '../display'
import { DEMO_WORD_SEC, demoEngine, type LiveEngine } from '../engine'
import { LatencyMeter, latencyLevel } from '../latency'
import { isOverlayPath, overlayUrl, parseOverlayParams } from '../params'
import { fromWire, LIVE_APP, MAX_WORDS, parseLiveMessage, toWire } from '../protocol'
import { agreedPrefix, normWord, RollingTranscriber } from '../rolling'
import { LiveSession } from '../session'
import { cutSentences, LiveTranslator } from '../translate'

const w = (text: string, start: number, end: number, id = text): Word => ({ id, text, start, end })
const tone = (sec: number, amp = 0.2, rate = LIVE_RATE) => {
  const x = new Float32Array(Math.round(sec * rate))
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * 220 * i) / rate)
  return x
}

describe('StreamResampler', () => {
  it('turns 48 kHz into 16 kHz and keeps the level', () => {
    const r = new StreamResampler(48000)
    const out = r.push(tone(1, 0.5, 48000))
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(1)
    expect(rms(out)).toBeGreaterThan(0.3)
  })

  it('gives the same output however the stream is chunked', () => {
    const input = tone(0.5, 0.3, 44100)
    const whole = new StreamResampler(44100).push(input)
    const r = new StreamResampler(44100)
    const parts: Float32Array[] = []
    for (let i = 0; i < input.length; i += 997) parts.push(r.push(input.subarray(i, i + 997)))
    const joined = Float32Array.from(parts.flatMap((p) => [...p]))
    // At most the very last sample waits for the next chunk (floating-point position).
    expect(Math.abs(joined.length - whole.length)).toBeLessThanOrEqual(1)
    for (let i = 0; i < Math.min(whole.length, joined.length); i += 101) expect(joined[i]).toBeCloseTo(whole[i], 5)
  })

  it('rejects bad rates and passes 16 kHz through', () => {
    expect(() => new StreamResampler(0)).toThrow()
    const x = tone(0.1)
    expect(new StreamResampler(16000).push(x)).toEqual(x)
  })

  it('meters and gates speech', () => {
    expect(meterLevel(0)).toBe(0)
    expect(meterLevel(1)).toBe(1)
    expect(meterLevel(0.001)).toBeCloseTo(0, 1)
    expect(hasVoice(new Float32Array(16000))).toBe(false)
    expect(hasVoice(tone(0.3))).toBe(true)
  })
})

describe('RollingTranscriber (LocalAgreement)', () => {
  it('compares words without case or punctuation', () => {
    expect(normWord('Hello,')).toBe('hello')
    expect(agreedPrefix([w('Hi', 0, 1), w('there', 1, 2)], [w('hi.', 0, 1), w('their', 1, 2)])).toBe(1)
  })

  it('commits words once two hypotheses agree, keeps the rest tentative', () => {
    const r = new RollingTranscriber({ minStepSec: 0.5 })
    r.push(tone(1.5))
    expect(r.ready()).toBe(true)
    let win = r.window()
    let res = r.accept([w('hello', 0.1, 0.5), w('wor', 0.6, 1.4)], win)
    expect(res.committed).toEqual([])
    expect(res.tentative.map((x) => x.text)).toEqual(['hello', 'wor'])
    r.push(tone(0.6))
    win = r.window()
    res = r.accept([w('hello', 0.1, 0.5), w('world', 0.6, 1.2), w('again', 1.3, 2.0)], win)
    expect(res.committed.map((x) => x.text)).toEqual(['hello'])
    expect(res.tentative.map((x) => x.text)).toEqual(['world', 'again'])
    // The window now starts after the committed word.
    expect(r.window().offsetSec).toBeCloseTo(0.5, 2)
  })

  it('commits everything after a pause and never commits a word twice', () => {
    const r = new RollingTranscriber({ minStepSec: 0.2, pauseCommitSec: 1 })
    r.push(tone(1))
    r.push(new Float32Array(LIVE_RATE * 1.2))
    let win = r.window()
    const res = r.accept([w('ok', 0.2, 0.8), w('then', 0.8, 1.0)], win)
    expect(res.committed.map((x) => x.text)).toEqual(['ok', 'then'])
    // The next window repeats the last committed word at its start: dropped.
    r.push(tone(1))
    win = r.window()
    const again = r.accept([w('then', 0.95, 1.0), w('next', 2.3, 2.8)], win)
    expect(again.tentative.map((x) => x.text)).toEqual(['next'])
    expect(r.committed.map((x) => x.text)).toEqual(['ok', 'then'])
    expect(new Set(r.committed.map((x) => x.id)).size).toBe(2)
  })

  it('drops silent windows and force-commits a run-on sentence', () => {
    const r = new RollingTranscriber({ minStepSec: 0.5, maxWindowSec: 4, forceKeepSec: 1 })
    r.push(new Float32Array(LIVE_RATE * 3))
    const silent = r.window()
    expect(silent.voiced).toBe(false)
    r.accept([], silent)
    expect(r.windowSec).toBeLessThan(1)
    const long = new RollingTranscriber({ minStepSec: 0.5, maxWindowSec: 4, forceKeepSec: 1 })
    long.push(tone(5))
    const win = long.window()
    const res = long.accept([w('a', 0.5, 1), w('b', 1.5, 2), w('c', 3, 3.5), w('d', 4.3, 4.9)], win)
    expect(res.committed.map((x) => x.text)).toEqual(['a', 'b', 'c'])
    expect(res.tentative.map((x) => x.text)).toEqual(['d'])
    expect(long.flush().map((x) => x.text)).toEqual(['d'])
  })
})

describe('DisplayScheduler', () => {
  it('gives every new word its own slot from its arrival, word by word', () => {
    const d = new DisplayScheduler()
    const out = d.update([w('one', 0, 0.3), w('two', 0.3, 0.6)], [w('three', 0.6, 1)], 10)
    expect(out[0].start).toBe(10)
    expect(out[1].start).toBeCloseTo(out[0].end)
    expect(out[2].start).toBeCloseTo(out[1].end)
    expect(out.map((x) => x.final)).toEqual([true, true, false])
  })

  it('keeps a slot when a tentative word is committed unchanged, re-times a revised one', () => {
    const d = new DisplayScheduler()
    const a = d.update([], [w('hello', 0, 0.4), w('wor', 0.5, 0.9)], 5)
    const b = d.update([w('hello', 0, 0.4, 'l0')], [w('world', 0.5, 1)], 6)
    expect(b[0].start).toBe(a[0].start)
    expect(b[0].final).toBe(true)
    expect(b[1].start).toBe(6)
  })

  it('compresses a backlog and leaves a gap after a spoken pause', () => {
    const d = new DisplayScheduler({ catchUpSec: 0.5 })
    const many = Array.from({ length: 10 }, (_, i) => w(`w${i}`, i * 0.4, i * 0.4 + 0.4))
    const out = d.update(many, [], 0)
    expect(out.at(-1)!.end - out.at(-1)!.start).toBeCloseTo(0.1)
    const p = new DisplayScheduler()
    const gap = p.update([w('a', 0, 0.2), w('b', 3, 3.2)], [], 0)
    expect(gap[1].start - gap[0].end).toBeGreaterThan(0.6)
  })

  it('holds the last caption, then clears it', () => {
    const words = [{ end: 4 }]
    expect(renderTime(words, 5)).toBeCloseTo(3.999)
    expect(renderTime(words, 9)).toBe(9)
    expect(renderTime([], 2)).toBe(2)
  })
})

describe('latency', () => {
  it('smooths readings and grades them', () => {
    const m = new LatencyMeter(0.5)
    expect(m.value).toBeNull()
    m.add(1000)
    m.add(2000)
    expect(m.value).toBe(1500)
    expect(m.worst).toBe(2000)
    m.add(Number.NaN)
    expect(m.value).toBe(1500)
    expect(latencyLevel(500)).toBe('good')
    expect(latencyLevel(1800)).toBe('ok')
    expect(latencyLevel(4000)).toBe('slow')
  })
})

describe('protocol', () => {
  const good = {
    app: LIVE_APP,
    v: 1,
    type: 'captions',
    room: 'main',
    seq: 3,
    styleId: 'hormozi',
    language: 'bn',
    words: [{ text: 'হ্যালো', start: -0.5, end: -0.1, final: true }],
    translation: { text: 'Hello', language: 'en' },
    positionY: 0.7,
    scale: 1,
    latencyMs: 820,
  }

  it('accepts a well-formed message, as object or JSON', () => {
    expect(parseLiveMessage(good)).toEqual(good)
    expect(parseLiveMessage(JSON.stringify(good))).toEqual(good)
    expect(parseLiveMessage({ app: LIVE_APP, v: 1, type: 'clear', room: 'main', seq: 1 })?.type).toBe('clear')
  })

  it('rejects anything else', () => {
    const bad: unknown[] = [
      null,
      'not json',
      { ...good, app: 'other' },
      { ...good, v: 2 },
      { ...good, room: '../x' },
      { ...good, styleId: '<img>' },
      { ...good, words: [{ text: 'x', start: 1, end: 0, final: true }] },
      { ...good, words: [{ text: 'x'.repeat(65), start: 0, end: 1, final: true }] },
      { ...good, words: Array.from({ length: MAX_WORDS + 1 }, () => ({ text: 'a', start: 0, end: 1, final: true })) },
      { ...good, translation: { text: 1, language: 'en' } },
      { ...good, positionY: 2 },
      { ...good, latencyMs: -1 },
      { ...good, type: 'eval' },
      'x'.repeat(70 * 1024),
    ]
    for (const b of bad) expect(parseLiveMessage(b)).toBeNull()
  })

  it('times words relative to the send moment and back', () => {
    const wire = toWire([{ text: 'a', start: 9, end: 9.5, final: true }], 10)
    expect(wire).toEqual([{ text: 'a', start: -1, end: -0.5, final: true }])
    expect(fromWire(wire, 100)[0]).toMatchObject({ start: 99, end: 99.5 })
  })
})

describe('overlay params', () => {
  it('parses and validates every parameter', () => {
    const p = parseOverlayParams('?style=beast&lang=EN&room=studio-2&ws=7878&show=translation&bg=green&pos=0.4&scale=1.5')
    expect(p).toEqual({ style: 'beast', lang: 'en', room: 'studio-2', ws: 7878, show: 'translation', bg: 'green', pos: 0.4, scale: 1.5, token: null })
    const d = parseOverlayParams('?style=nope&lang=english&room=Bad Room&ws=80&show=x&bg=red&pos=7&scale=0')
    expect(d).toEqual({ style: null, lang: null, room: 'main', ws: null, show: 'both', bg: 'transparent', pos: null, scale: null, token: null })
  })

  it('builds overlay URLs and recognises the overlay path', () => {
    const u = overlayUrl('https://x.test/OpenCaptions/live/', { ws: 7878, bg: 'transparent', show: 'both', style: 'beast' })
    expect(u).toBe('https://x.test/OpenCaptions/live/overlay/?style=beast&ws=7878')
    expect(parseOverlayParams(new URL(u).search).ws).toBe(7878)
    expect(isOverlayPath('/OpenCaptions/live/overlay/', '/OpenCaptions/')).toBe(true)
    expect(isOverlayPath('/live/overlay/index.html', '/')).toBe(true)
    expect(isOverlayPath('/live/', '/')).toBe(false)
  })
})

describe('Broadcaster', () => {
  it('sends valid, throttled, de-duplicated messages to every transport', () => {
    vi.useFakeTimers()
    try {
      let now = 100
      const sent: string[][] = [[], []]
      const transports: Transport[] = sent.map((s) => ({ send: (j) => s.push(j), close: () => undefined }))
      const b = new Broadcaster('main', transports, () => now, 10)
      const state = { words: [{ id: 'a', text: 'hi', start: 99.5, end: 99.9, final: true }], language: 'en', translation: null, latencyMs: 700 }
      const settings = { styleId: 'hormozi', positionY: 0.7, scale: 1 }
      b.publish(state, settings)
      b.publish(state, settings) // same content, too soon: dropped
      expect(sent[0]).toHaveLength(1)
      expect(sent[1]).toHaveLength(1)
      const m = parseLiveMessage(sent[0][0])
      expect(m?.type === 'captions' && m.words[0]).toMatchObject({ text: 'hi', start: -0.5 })
      now += 0.05
      b.publish({ ...state, latencyMs: 800 }, settings) // throttled until 0.1 s have passed
      expect(sent[0]).toHaveLength(1)
      // The coalescing timer was set by the dropped duplicate: the newest state goes out once it fires.
      now += 0.06
      vi.advanceTimersByTime(110)
      expect(sent[0]).toHaveLength(2)
      expect(parseLiveMessage(sent[0][1])).toMatchObject({ latencyMs: 800 })
      b.clear()
      expect(parseLiveMessage(sent[0][2])?.type).toBe('clear')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('translation line', () => {
  it('cuts sentences at punctuation, pauses and a length cap', () => {
    const words = [w('Hi', 0, 0.3), w('there.', 0.3, 0.6), w('How', 0.7, 0.9), w('are', 0.9, 1.1), w('you', 2.5, 2.8)]
    const cut = cutSentences(words, 0, 3, 'en')
    expect(cut.sentences.map((s) => s.text)).toEqual(['Hi there.', 'How are'])
    expect(cut.next).toBe(4)
    const all = cutSentences(words, 0, 5, 'en')
    expect(all.sentences.map((s) => s.text)).toEqual(['Hi there.', 'How are', 'you'])
    const capped = cutSentences(Array.from({ length: 5 }, (_, i) => w(`w${i}`, i * 0.2, i * 0.2 + 0.2)), 0, 1, 'en', { maxWords: 2 })
    expect(capped.sentences).toHaveLength(2)
  })

  it('picks a model per pair and translates finished sentences in order', async () => {
    expect(LiveTranslator.modelFor('en', 'en')).toBeNull()
    expect(LiveTranslator.modelFor('en', 'hi')?.kind).toBe('opus')
    expect(LiveTranslator.modelFor('bn', 'en')?.kind).toBe('nllb')
    const seen: string[] = []
    const translate = vi.fn(async (_m: unknown, texts: string[]) => texts.map((t) => `[${t}]`))
    const tr = new LiveTranslator('hi', (t) => seen.push(t), (e) => { throw e }, undefined, translate)
    tr.feed([w('Hello', 0, 0.4), w('world.', 0.4, 0.8)], 1, 'en')
    await vi.waitFor(() => expect(seen).toEqual(['[Hello world.]']))
    tr.feed([w('Hello', 0, 0.4), w('world.', 0.4, 0.8), w('Bye.', 1, 1.3)], 2, 'en')
    await vi.waitFor(() => expect(seen).toEqual(['[Hello world.]', '[Bye.]']))
    expect(translate).toHaveBeenCalledTimes(2)
  })
})

describe('demo engine', () => {
  it('hears the script only where there is sound, deterministically', async () => {
    const e = demoEngine('one two three four five six', { delayMs: 0 })
    expect((await e.load()).device).toBe('none')
    const audio = new Float32Array(LIVE_RATE * 2)
    audio.set(tone(1), 0)
    const words = await e.transcribe(audio, { language: 'en', offsetSec: 0 })
    // Word slots overlapping the first second of sound (the third one starts at 0.84 s).
    expect(words.map((x) => x.text)).toEqual(['one', 'two', 'three'])
    expect(words[1].start).toBeCloseTo(DEMO_WORD_SEC)
    expect(await e.transcribe(audio, { language: 'en', offsetSec: 0 })).toEqual(words)
  })
})

describe('LiveSession with a fake stream', () => {
  function fakeCapture(): { factory: CaptureFactory; feed: (x: Float32Array) => void; ended: () => void; stopped: () => boolean } {
    let onChunk: ((x: Float32Array, rate: number) => void) | null = null
    let onEnded: (() => void) | null = null
    let stopped = false
    return {
      factory: async (_s, c, e) => {
        onChunk = c
        onEnded = e
        const cap: Capture = { sampleRate: 48000, label: 'fake mic', stop: () => void (stopped = true) }
        return cap
      },
      feed: (x) => onChunk?.(x, 48000),
      ended: () => onEnded?.(),
      stopped: () => stopped,
    }
  }

  it('captures, transcribes in rolling windows, commits words and measures latency', async () => {
    let now = 0
    const cap = fakeCapture()
    const engine = demoEngine('alpha beta gamma delta epsilon zeta eta theta', { delayMs: 0 })
    const s = new LiveSession({ engine, language: 'en', translateTo: '', capture: cap.factory, now: () => now, rolling: { minStepSec: 0.5 } })
    await s.start('mic')
    expect(s.snapshot.status).toBe('listening')
    for (let i = 0; i < 40; i++) {
      now += 0.1
      cap.feed(tone(0.1, 0.2, 48000))
      await new Promise((r) => setTimeout(r, 0))
    }
    await vi.waitFor(() => expect(s.snapshot.transcript.length).toBeGreaterThan(2))
    const st = s.snapshot
    expect(st.transcript.slice(0, 3).map((x) => x.text)).toEqual(['alpha', 'beta', 'gamma'])
    expect(st.words.length).toBeGreaterThan(0)
    expect(st.latencyMs).not.toBeNull()
    expect(st.level).toBeGreaterThan(0)
    await s.stop()
    expect(cap.stopped()).toBe(true)
    expect(s.snapshot.status).toBe('idle')
    expect(s.snapshot.words.every((x) => x.final)).toBe(true)
  })

  it('detects the language once enough speech arrived, and reports errors', async () => {
    let now = 0
    const cap = fakeCapture()
    const base = demoEngine('uno dos tres cuatro', { delayMs: 0, language: 'es' })
    const detect = vi.fn(base.detect)
    const s = new LiveSession({ engine: { ...base, detect }, language: '', translateTo: '', capture: cap.factory, now: () => now, rolling: { minStepSec: 0.5 } })
    await s.start('mic')
    for (let i = 0; i < 35; i++) {
      now += 0.1
      cap.feed(tone(0.1, 0.2, 48000))
      await new Promise((r) => setTimeout(r, 0))
    }
    await vi.waitFor(() => expect(s.snapshot.language).toBe('es'))
    expect(detect).toHaveBeenCalledTimes(1)
    await s.stop()

    const broken: LiveEngine = { ...base, transcribe: async () => Promise.reject(new Error('GPU lost')) }
    const cap2 = fakeCapture()
    const s2 = new LiveSession({ engine: broken, language: 'en', translateTo: '', capture: cap2.factory, rolling: { minStepSec: 0.2 } })
    await s2.start('mic')
    cap2.feed(tone(0.5, 0.2, 48000))
    await vi.waitFor(() => expect(s2.snapshot.status).toBe('error'))
    expect(s2.snapshot.error?.message).toBe('GPU lost')
    expect(cap2.stopped()).toBe(true)

    const denied = new LiveSession({
      engine: base,
      language: 'en',
      translateTo: '',
      capture: async () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })),
    })
    await denied.start('mic')
    expect(denied.snapshot.error?.name).toBe('NotAllowedError')
  })

  it('stops when the shared tab ends', async () => {
    const cap = fakeCapture()
    const s = new LiveSession({ engine: demoEngine('a b', { delayMs: 0 }), language: 'en', translateTo: '', capture: cap.factory })
    await s.start('tab')
    cap.ended()
    await vi.waitFor(() => expect(s.snapshot.status).toBe('idle'))
  })
})

describe('translation drawing', () => {
  it('wraps to at most two lines, keeping the newest words', async () => {
    const { wrapText } = await import('../draw')
    const ctx = { measureText: (s: string) => ({ width: s.length * 10 }) as TextMetrics }
    expect(wrapText(ctx, 'one two three four five six seven', 100)).toEqual(['five six', 'seven'])
    expect(wrapText(ctx, 'short', 100)).toEqual(['short'])
  })
})

import { describe, expect, it } from 'vitest'
import { fitClip, fitRate, resampleLinear, timeStretch, trimSilence } from '../stretch'
import { buildDubTrack, mixDub, softClip, toEdited } from '../track'
import { hindiToIpa, hindiWordToIpa } from '../g2p-hi'
import { englishToKokoro, toKokoroIpa } from '../g2p-en'
import { dubActive, dubExportable, dubOf, DEFAULT_DUB, type DubSegment } from '../settings'
import { defaultVoice, enginesFor, KOKORO_VOICES, MMS_MODELS, validVoice } from '../voices'
import { isTtsRequest, isTtsResponse } from '../protocol'
import { lineStartingAt } from '../system-voice'
import { syntheticSpeech } from '../client'
import { aiLabelBox } from '../label'

const SR = 16000
const sine = (f: number, sec: number, sr = SR) => Float32Array.from({ length: Math.round(sec * sr) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / sr))
const zeroCrossings = (x: Float32Array) => {
  let n = 0
  for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 !== x[i] < 0) n++
  return n
}
const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, b - a))
}

describe('WSOLA time-stretch', () => {
  it.each([0.8, 1.25, 1.6])('rate %s changes duration but keeps pitch', (rate) => {
    const x = sine(220, 1)
    const y = timeStretch(x, SR, rate)
    expect(y.length).toBe(Math.round(x.length / rate))
    // Same frequency: zero crossings per second stay ~440.
    const perSec = zeroCrossings(y) / (y.length / SR)
    expect(perSec).toBeGreaterThan(420)
    expect(perSec).toBeLessThan(460)
    // No dropouts in the middle.
    expect(rms(y, SR * 0.1, y.length - SR * 0.1)).toBeGreaterThan(0.3)
  })

  it('rate 1 is a copy and bad rates throw', () => {
    const x = sine(300, 0.2)
    expect(Array.from(timeStretch(x, SR, 1))).toEqual(Array.from(x))
    expect(() => timeStretch(x, SR, 0)).toThrow()
    expect(() => timeStretch(x, SR, Number.NaN)).toThrow()
  })

  it('fitRate clamps to 0.8×–1.6×', () => {
    expect(fitRate(2, 1)).toBeCloseTo(1.6)
    expect(fitRate(1.2, 1)).toBeCloseTo(1.2)
    expect(fitRate(0.5, 1)).toBeCloseTo(0.8)
    expect(fitRate(0, 1)).toBe(1)
  })

  it('fitClip pads short lines and trims overlong ones with a fade', () => {
    const short = fitClip(sine(200, 0.5), SR, SR)
    expect(short.data.length).toBe(SR)
    expect(short.rate).toBeCloseTo(0.8)
    expect(rms(short.data, Math.round(SR * 0.7), SR)).toBeLessThan(0.01)
    const long = fitClip(sine(200, 3), SR, SR)
    expect(long.trimmed).toBe(true)
    expect(long.rate).toBeCloseTo(1.6)
    expect(Math.abs(long.data[SR - 1])).toBeLessThan(0.01)
  })

  it('resamples and trims silence', () => {
    expect(resampleLinear(sine(100, 1, 24000), 24000, 48000).length).toBe(48000)
    const padded = new Float32Array(SR)
    padded.set(sine(200, 0.25), SR / 2)
    const t = trimSilence(padded, SR)
    expect(t.length).toBeLessThan(SR * 0.35)
    expect(t.length).toBeGreaterThan(SR * 0.25)
  })
})

const seg = (id: string, start: number, end: number, text = 'x'): DubSegment => ({ id, start, end, src: text, text })

describe('dub track', () => {
  it('lays each line at its original edited time and fits it to the span', () => {
    const kept = [{ start: 0, end: 10 }]
    const segments = [seg('a', 1, 3), seg('b', 5, 6)]
    const clips = { a: { data: sine(200, 2.4, 24000), sampleRate: 24000 }, b: { data: sine(200, 0.5, 24000), sampleRate: 24000 } }
    const t = buildDubTrack(segments, clips, kept, SR)
    expect(t.data.length).toBe(10 * SR)
    expect(t.lines).toHaveLength(2)
    expect(t.lines[0].start).toBeCloseTo(1)
    expect(t.lines[0].rate).toBeCloseTo(1.2, 1)
    expect(t.lines[0].end).toBeCloseTo(3, 1)
    expect(rms(t.data, 0, SR * 0.9)).toBe(0)
    expect(rms(t.data, SR * 1.2, SR * 2.8)).toBeGreaterThan(0.2)
    expect(rms(t.data, SR * 3.1, SR * 4.9)).toBe(0)
    expect(t.regions[0].start).toBeCloseTo(1)
  })

  it('maps through cuts and borrows the pause before the next line for long lines', () => {
    // 2..4 is cut: a line at 5..6 moves to 3..4 on the edited timeline.
    const kept = [{ start: 0, end: 2 }, { start: 4, end: 10 }]
    expect(toEdited(5, kept)).toBeCloseTo(3)
    expect(toEdited(3, kept)).toBeCloseTo(2)
    const segments = [seg('a', 5, 6), seg('b', 8, 9)]
    const clips = { a: { data: sine(200, 3.2, SR), sampleRate: SR } }
    const t = buildDubTrack(segments, clips, kept, SR)
    const a = t.lines.find((l) => l.id === 'a')!
    expect(a.start).toBeCloseTo(3)
    // 3.2 s at 1.6× needs 2 s: borrowed from the pause up to the next line (edited 6).
    expect(a.end).toBeCloseTo(5, 1)
    expect(a.trimmed).toBe(false)
  })

  it('missing clips are skipped', () => {
    const t = buildDubTrack([seg('a', 0, 1)], {}, [{ start: 0, end: 2 }], SR)
    expect(t.lines).toHaveLength(0)
    expect(t.regions).toHaveLength(0)
  })

  it('ducks the original under the dub and adds the dub', () => {
    const kept = [{ start: 0, end: 4 }]
    const t = buildDubTrack([seg('a', 1.5, 2.5)], { a: { data: sine(300, 1, SR), sampleRate: SR } }, kept, SR)
    const voice = sine(150, 4)
    const [out] = mixDub([voice], t, { originalDb: -20, dubDb: 0 })
    // Before the dub: original untouched.
    expect(rms(out, 0, SR)).toBeCloseTo(rms(voice, 0, SR), 2)
    // Under the dub, original at -20 dB (0.1): check by removing the dub.
    const under = out.subarray(Math.round(1.7 * SR), Math.round(2.3 * SR)).map((v, i) => v - t.data[Math.round(1.7 * SR) + i])
    expect(rms(under)).toBeLessThan(rms(voice) * 0.15)
    // Muted original at -60.
    const [muted] = mixDub([voice], t, { originalDb: -60, dubDb: 0 })
    const m = muted.subarray(Math.round(1.7 * SR), Math.round(2.3 * SR)).map((v, i) => v - t.data[Math.round(1.7 * SR) + i])
    expect(rms(m)).toBeLessThan(0.01)
  })

  it('softClip is transparent below 0.9 and never exceeds 1', () => {
    expect(softClip(0.5)).toBe(0.5)
    expect(softClip(-0.89)).toBe(-0.89)
    expect(softClip(3)).toBeLessThanOrEqual(1)
    expect(softClip(-3)).toBeGreaterThanOrEqual(-1)
  })
})

describe('Hindi G2P', () => {
  it.each([
    ['कमल', 'kəməl'],
    ['लड़का', 'ləɽkaː'],
    ['समझना', 'səmədʒʰnaː'],
    ['नमस्ते', 'nəməsteː'],
    ['हिंदी', 'hɪndiː'],
    ['दोस्तों', 'doːstoː\u0303'],
    ['मुफ़्त', 'mʊft'],
    ['क्या', 'kjaː'],
    ['आपका', 'aːpkaː'],
  ])('%s → %s', (w, ipa) => {
    expect(hindiWordToIpa(w)).toBe(ipa)
  })

  it('handles sentences, punctuation, digits and Latin words', () => {
    expect(hindiToIpa('नमस्ते दोस्तों।')).toBe('nəməsteː doːstoː\u0303.')
    expect(hindiToIpa('2 लोग')).toBe('doː loːɡ')
    expect(hindiToIpa('मेरा phone', (w) => `<${w}>`)).toBe('meːɾaː <phone>')
    expect(hindiToIpa('मेरा phone')).toBe('meːɾaː')
  })
})

describe('English G2P for Kokoro', () => {
  it('maps IPA onto the Kokoro vocabulary', () => {
    expect(toKokoroIpa('həˈɫoʊ wɝɫd!')).toBe('həˈloʊ wɜɹld!')
    expect(toKokoroIpa('ɡʊd ⊕ ☃ day')).toBe('ɡʊd day')
  })
  it('normalises the text before G2P', () => {
    let seen = ''
    englishToKokoro('Mr. Smith & me', (t) => ((seen = t), 'x'))
    expect(seen).toBe('Mister Smith and me')
  })
})

describe('settings, voices and protocol', () => {
  it('defaults and activity', () => {
    expect(dubOf({})).toBe(DEFAULT_DUB)
    const d = dubOf({ dub: { ...DEFAULT_DUB, enabled: true, segments: [seg('a', 0, 1)], audioKey: 'k' } })
    expect(dubActive(d)).toBe(true)
    expect(dubExportable(d)).toBe(true)
    expect(dubExportable({ ...d, engine: 'system' })).toBe(false)
    expect(dubExportable({ ...d, enabled: false })).toBe(false)
  })

  it('offers permissive voices first and system voices always', () => {
    expect(enginesFor('hi')).toEqual(['kokoro', 'mms', 'system'])
    expect(enginesFor('bn')).toEqual(['mms', 'system'])
    expect(enginesFor('en')[0]).toBe('kokoro')
    expect(enginesFor('xx')).toEqual(['system'])
    expect(defaultVoice('kokoro', 'hi')).toBe('hf_alpha')
    expect(KOKORO_VOICES.every((v) => v.lang === 'en' || v.lang === 'hi')).toBe(true)
    expect(MMS_MODELS.find((m) => m.lang === 'bn')?.rootOnnx).toBe(true)
    expect(validVoice('kokoro', 'af_heart', 'hi')).toBe(false)
    expect(validVoice('kokoro', 'hf_beta', 'hi')).toBe(true)
  })

  it('validates worker requests and replies', () => {
    expect(isTtsRequest({ id: 1, type: 'speak', engine: 'kokoro', lang: 'hi', voice: 'hf_alpha', texts: ['नमस्ते'] })).toBe(true)
    expect(isTtsRequest({ id: 1, type: 'unload' })).toBe(true)
    expect(isTtsRequest({ id: 1, type: 'speak', engine: 'kokoro', lang: 'hi', voice: '../../etc', texts: ['x'] })).toBe(false)
    expect(isTtsRequest({ id: 1, type: 'speak', engine: 'espeak', lang: 'hi', voice: 'hf_alpha', texts: ['x'] })).toBe(false)
    expect(isTtsRequest({ id: 1, type: 'speak', engine: 'mms', lang: 'zz', voice: 'zz', texts: ['x'] })).toBe(false)
    expect(isTtsRequest({ id: 1, type: 'speak', engine: 'mms', lang: 'bn', voice: 'bn', texts: ['x'.repeat(5000)] })).toBe(false)
    expect(isTtsRequest({ id: 'x', type: 'unload' })).toBe(false)
    expect(isTtsResponse({ id: 1, type: 'ok', result: { sampleRate: 24000, clips: [new Float32Array(2)] } })).toBe(true)
    expect(isTtsResponse({ id: 1, type: 'ok', result: { sampleRate: 24000, clips: [[1, 2]] } })).toBe(false)
    expect(isTtsResponse({ id: 1, type: 'error', message: 'x' })).toBe(true)
    expect(isTtsResponse(null)).toBe(false)
  })

  it('system voice picks the line starting now', () => {
    const s = [seg('a', 1, 2), seg('b', 3, 4)]
    expect(lineStartingAt(s, 1.1)?.id).toBe('a')
    expect(lineStartingAt(s, 1.5)).toBeNull()
    expect(lineStartingAt(s, 3)?.id).toBe('b')
  })

  it('synthetic test voice scales with the text and the label box fits the frame', () => {
    expect(syntheticSpeech('abcdefghij', 24000).length).toBe(Math.round(0.65 * 24000))
    expect(syntheticSpeech('', 24000).length).toBe(Math.round(0.3 * 24000))
    const b = aiLabelBox(1080, 1920, 120)
    expect(b.x).toBeGreaterThan(0)
    expect(b.x + b.w).toBeLessThan(1080)
    expect(b.font).toBeGreaterThanOrEqual(10)
  })
})

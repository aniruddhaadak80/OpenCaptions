import { describe, expect, it } from 'vitest'
import { validateProject } from '../projectfile/schema'
import { createProject } from '../state/project'
import { sanitizeStoredProject } from '../state/restore'
import type { EditorWord } from '../timeline/edit'
import { referenceSpans } from './actions'
import { isAllowedModelUrl, voiceLanguageSupported, WORDFIX_MODEL } from './model'
import { isFixRequest, isFixResponse } from './protocol'
import {
  applyWordFixes,
  beepPatch,
  buildPatch,
  equalPower,
  estimatePitch,
  fillRoomTone,
  fixSlot,
  joinCrossfade,
  matchGain,
  patchWeight,
  pitchShift,
  quietSpans,
  rms,
  sampleRoomTone,
  speechRms,
} from './splice'
import { fixable, retimeFix, wordsInFix } from './timing'
import { crossfadeSec, decodePcm16, encodePcm16, hasAiVoiceFix, MAX_FIX_SEC, sanitizeWordFix, sanitizeWordFixes, type WordFix } from './types'

const SR = 24000

function sine(hz: number, sec: number, amp = 0.5, sr = SR): Float32Array {
  const out = new Float32Array(Math.round(sec * sr))
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr)
  return out
}

/** Deterministic low-level noise. */
function noise(sec: number, amp: number, seed = 1, sr = SR): Float32Array {
  const out = new Float32Array(Math.round(sec * sr))
  let s = seed
  for (let i = 0; i < out.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    out[i] = amp * ((s / 0x7fffffff) * 2 - 1)
  }
  return out
}

function fix(over: Partial<WordFix> = {}, data?: Float32Array): WordFix {
  const start = over.start ?? 1
  const end = over.end ?? 1.5
  const sampleRate = over.sampleRate ?? SR
  const pcm = data ?? new Float32Array(Math.round((end - start) * sampleRate))
  return {
    id: 'fix1',
    start,
    end,
    voiceStart: start,
    voiceEnd: end,
    text: 'hello',
    original: 'hallo',
    kind: 'voice',
    engine: 'test',
    sampleRate,
    createdAt: 1,
    ...over,
    pcm: over.pcm ?? encodePcm16(pcm),
  }
}

const words = (spec: [string, number, number, string?][]): EditorWord[] =>
  spec.map(([text, start, end, speaker], i) => ({ id: `w${i}`, text, start, end, ...(speaker ? { speaker } : {}) }))

describe('PCM16 base64', () => {
  it('round-trips within one quantisation step and clips', () => {
    const x = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2, 0.123])
    const y = decodePcm16(encodePcm16(x))!
    expect(y).toHaveLength(x.length)
    for (let i = 0; i < x.length; i++) expect(Math.abs(y[i] - Math.max(-1, Math.min(1, x[i])))).toBeLessThan(1 / 16000)
  })
  it('handles every padding length', () => {
    for (const n of [0, 1, 2, 3, 4, 5]) expect(decodePcm16(encodePcm16(new Float32Array(n).fill(0.25)))).toHaveLength(n)
  })
  it('refuses strings that are not base64 of whole samples', () => {
    expect(decodePcm16('abc')).toBeNull()
    expect(decodePcm16('####')).toBeNull()
    expect(decodePcm16('AA==')).toBeNull() // one byte is half a sample
    expect(decodePcm16('AAA=')).toHaveLength(1)
  })
})

describe('crossfade maths', () => {
  it('crossfade length is clamped to 20–40 ms', () => {
    expect(crossfadeSec()).toBe(0.03)
    expect(crossfadeSec(5)).toBe(0.02)
    expect(crossfadeSec(100)).toBe(0.04)
    expect(crossfadeSec(Number.NaN)).toBe(0.03)
  })
  it('equal-power gains keep constant power', () => {
    for (const t of [0, 0.1, 0.25, 0.5, 0.9, 1]) {
      const [a, b] = equalPower(t)
      expect(a * a + b * b).toBeCloseTo(1, 6)
    }
    expect(equalPower(0)).toEqual([1, 0])
    expect(equalPower(1)[0]).toBeCloseTo(0, 6)
  })
  it('patch weight ramps up, holds and ramps down', () => {
    expect(patchWeight(0, 100, 10)).toBeCloseTo(0.05)
    expect(patchWeight(50, 100, 10)).toBe(1)
    expect(patchWeight(99, 100, 10)).toBeCloseTo(0.05)
    expect(patchWeight(5, 100, 0)).toBe(1)
  })
  it('joinCrossfade overlaps exactly xf samples', () => {
    const j = joinCrossfade(new Float32Array(100).fill(1), new Float32Array(50).fill(1), 10)
    expect(j).toHaveLength(140)
    expect(j[0]).toBe(1)
    expect(j[139]).toBe(1)
  })
})

describe('applyWordFixes (export splice)', () => {
  it('replaces the span, crossfades the edges and leaves the rest untouched', () => {
    const orig = new Float32Array(2 * SR).fill(0.5)
    const patch = new Float32Array(Math.round(0.5 * SR)).fill(-0.25)
    const [out] = applyWordFixes([orig], SR, [fix({ start: 1, end: 1.5 }, patch)])
    expect(orig[SR + 100]).toBe(0.5) // input not mutated
    expect(out[SR - 1]).toBe(0.5)
    expect(out[Math.round(1.6 * SR)]).toBe(0.5)
    // Middle of the span: only the patch (PCM16-quantised).
    expect(out[Math.round(1.25 * SR)]).toBeCloseTo(-0.25, 3)
    // The edges move smoothly from one to the other within 30 ms.
    const xf = Math.round(0.03 * SR)
    for (let i = SR; i < SR + xf; i++) expect(Math.abs(out[i + 1] - out[i])).toBeLessThan(0.02)
    expect(out[SR + xf + 5]).toBeCloseTo(-0.25, 3)
    const end = Math.round(1.5 * SR)
    for (let i = end - xf; i < end; i++) expect(Math.abs(out[i + 1] - out[i])).toBeLessThan(0.02)
  })
  it('applies to every channel, resamples the patch and skips undecodable fixes', () => {
    const l = new Float32Array(48000).fill(0.1)
    const r = new Float32Array(48000).fill(0.1)
    const f = fix({ start: 0.25, end: 0.5, sampleRate: 24000 }, new Float32Array(6000).fill(0.4))
    const [a, b] = applyWordFixes([l, r], 48000, [f, { ...f, id: 'bad', start: 0.7, end: 0.8, pcm: '!!' }])
    expect(a[Math.round(0.375 * 48000)]).toBeCloseTo(0.4, 2)
    expect(b[Math.round(0.375 * 48000)]).toBeCloseTo(0.4, 2)
    expect(a[Math.round(0.75 * 48000)]).toBeCloseTo(0.1, 6)
  })
  it('ignores fixes beyond the audio', () => {
    const [out] = applyWordFixes([new Float32Array(100).fill(0.3)], SR, [fix({ start: 5, end: 5.5 })])
    expect(Array.from(out).every((v) => Math.abs(v - 0.3) < 1e-6)).toBe(true)
  })
})

describe('room tone', () => {
  const ws = words([
    ['one', 0.5, 1.0],
    ['two', 1.6, 2.0],
    ['three', 2.1, 2.5],
    ['four', 3.5, 4.0],
  ])
  it('finds pauses between words, shrunk by a margin, nearest first', () => {
    const spans = quietSpans(ws, 3.6, { duration: 5 })
    expect(spans.map((s) => [+s.start.toFixed(2), +s.end.toFixed(2)])).toEqual([
      [2.54, 3.46],
      [4.04, 4.96],
      [1.04, 1.56],
      [0.04, 0.46],
    ])
    // The 0.1 s gap between "two" and "three" is too short.
    expect(spans.some((s) => s.start > 2 && s.end < 2.1)).toBe(false)
  })
  it('samples only the quietest pauses (skipping breaths and bumps)', () => {
    const pcm = noise(5, 0.01)
    // A loud "breath" in one pause.
    pcm.set(noise(0.4, 0.3, 7), Math.round(1.1 * SR))
    const tone = sampleRoomTone(pcm, SR, quietSpans(ws, 3.6, { duration: 5 }), 2)
    expect(tone.length).toBeGreaterThan(0.5 * SR)
    expect(tone.length).toBeLessThanOrEqual(2 * SR)
    expect(rms(tone)).toBeLessThan(0.012)
  })
  it('loops the tone to any length, silence when there is none', () => {
    const bed = fillRoomTone(noise(0.2, 0.02), SR, SR)
    expect(bed).toHaveLength(SR)
    expect(rms(bed, SR - 2400, SR)).toBeGreaterThan(0.005)
    expect(fillRoomTone(new Float32Array(0), 100, SR).every((v) => v === 0)).toBe(true)
  })
})

describe('loudness and pitch matching', () => {
  it('matchGain reaches the target within ±12 dB', () => {
    expect(matchGain(0.1, 0.2)).toBeCloseTo(2)
    expect(matchGain(0.01, 1)).toBeCloseTo(10 ** (12 / 20))
    expect(matchGain(0, 0.5)).toBe(1)
  })
  it('speechRms ignores silence around the speech', () => {
    const x = new Float32Array(SR)
    x.set(sine(200, 0.25, 0.4), Math.round(0.5 * SR))
    expect(speechRms(x, SR)).toBeCloseTo(0.4 / Math.SQRT2, 1)
  })
  it('estimates the pitch of a voiced tone', () => {
    expect(estimatePitch(sine(150, 0.5), SR)).toBeGreaterThan(140)
    expect(estimatePitch(sine(150, 0.5), SR)).toBeLessThan(160)
    expect(estimatePitch(new Float32Array(SR), SR)).toBeNull()
  })
  it('pitchShift moves the pitch and keeps the length', () => {
    const x = sine(150, 0.5)
    const y = pitchShift(x, SR, 1.2)
    expect(y).toHaveLength(x.length)
    const f = estimatePitch(y, SR)!
    expect(f).toBeGreaterThan(165)
    expect(f).toBeLessThan(195)
    expect(pitchShift(x, SR, 1.01)).toBe(x)
  })
})

describe('buildPatch', () => {
  it('fits the new speech into the slot over room tone, level-matched', () => {
    const voice = sine(220, 0.4, 0.1)
    const tone = noise(0.5, 0.005)
    const len = Math.round(0.6 * SR)
    const p = buildPatch({ voice, voiceRate: SR, sampleRate: SR, length: len, tone, targetRms: 0.2, targetPitch: null })
    expect(p.data).toHaveLength(len)
    expect(p.voiceStart).toBeGreaterThan(0)
    expect(p.voiceEnd).toBeLessThanOrEqual(0.6)
    expect(p.voiceEnd - p.voiceStart).toBeGreaterThan(0.3)
    expect(p.gain).toBeCloseTo(0.2 / (0.1 / Math.SQRT2), 0)
    expect(speechRms(p.data.subarray(Math.round(p.voiceStart * SR), Math.round(p.voiceEnd * SR)), SR)).toBeGreaterThan(0.15)
    // Room tone fills the tail after the speech.
    expect(rms(p.data, len - 200, len)).toBeGreaterThan(0)
    expect(Array.from(p.data).every((v) => v >= -1 && v <= 1)).toBe(true)
  })
  it('speeds up speech that is too long for the slot (and never overruns it)', () => {
    const p = buildPatch({ voice: sine(200, 1, 0.3), voiceRate: SR, sampleRate: SR, length: Math.round(0.7 * SR), tone: new Float32Array(0), targetRms: null, targetPitch: null })
    expect(p.rate).toBeGreaterThan(1)
    expect(p.voiceEnd).toBeLessThanOrEqual(0.7)
  })
  it('moves the pitch towards the original speaker', () => {
    const p = buildPatch({ voice: sine(200, 0.5, 0.3), voiceRate: SR, sampleRate: SR, length: Math.round(0.6 * SR), tone: new Float32Array(0), targetRms: null, targetPitch: 160 })
    expect(p.pitch).toBeCloseTo(0.8, 1)
  })
  it('beep patch is the censor tone, ramped', () => {
    const b = beepPatch(2400, SR)
    expect(b[0]).toBe(0)
    expect(Math.max(...Array.from(b))).toBeGreaterThan(0.3)
    expect(Math.max(...Array.from(b))).toBeLessThanOrEqual(0.35)
  })
})

describe('slot and timing update', () => {
  const ws = words([
    ['I', 0, 0.2],
    ['sad', 0.3, 0.6],
    ['hello', 1.2, 1.6],
  ])
  it('borrows the following pause when the new words need it, never the next word', () => {
    expect(fixSlot(ws, 1, 1, 0.2)).toEqual({ start: 0.3, end: 0.6 })
    const s = fixSlot(ws, 1, 1, 0.6)
    expect(s.start).toBe(0.3)
    expect(s.end).toBeCloseTo(0.96)
    expect(fixSlot(ws, 1, 1, 5).end).toBeCloseTo(1.17)
    expect(fixSlot(ws, 2, 2, 30, 100).end - 1.2).toBeLessThanOrEqual(MAX_FIX_SEC)
  })
  it('retimes the retyped words across the new speech, keeping neighbours', () => {
    const out = retimeFix(ws, 1, 1, 'said that', 0.32, 0.9)
    expect(out.map((w) => w.text)).toEqual(['I', 'said', 'that', 'hello'])
    expect(out[1].id).toBe('w1')
    expect(out[2].id).not.toBe('w1')
    expect(out[1].start).toBeCloseTo(0.32)
    expect(out[2].end).toBeCloseTo(0.9)
    expect(out[1].end).toBeCloseTo(out[2].start)
    expect(out[0]).toEqual(ws[0])
    expect(out[3]).toEqual(ws[2])
    // Never overlaps the next word, even if asked to.
    expect(retimeFix(ws, 1, 1, 'x', 0.3, 5)[1].end).toBeLessThanOrEqual(1.2)
    expect(retimeFix(ws, 1, 1, '   ', 0.3, 0.5)).toEqual(ws)
  })
  it('only short, kept selections can be fixed', () => {
    expect(fixable(ws, 1, 1, () => false)).toBe('ok')
    expect(fixable(ws, 1, 1, () => true)).toBe('cut')
    const many = words(Array.from({ length: 12 }, (_, i) => [`w${i}`, i * 0.3, i * 0.3 + 0.2] as [string, number, number]))
    expect(fixable(many, 0, 10, () => false)).toBe('too-many')
    expect(fixable(words([['a', 0, 1], ['b', 9, 10]]), 0, 1, () => false)).toBe('too-long')
  })
  it('finds the words a fix covers', () => {
    expect(wordsInFix(ws, { start: 0.3, end: 0.9 })).toEqual([1])
  })
})

describe('voice reference (own speaker only)', () => {
  it('uses the same speaker around the edit, never the replaced or removed words', () => {
    const ws: EditorWord[] = [
      ...words([
        ['a', 0, 1, 'A'],
        ['b', 1, 2, 'B'],
        ['c', 2, 3, 'A'],
        ['fix', 3, 4, 'A'],
        ['d', 4, 5, 'A'],
      ]),
    ]
    ws[2] = { ...ws[2], cut: true }
    const spans = referenceSpans(ws, { from: 3, to: 3 })
    expect(spans).toEqual([
      { start: 0, end: 1 },
      { start: 4, end: 5 },
    ])
    expect(referenceSpans(ws, { from: 3, to: 3 }, 1.5).reduce((n, s) => n + s.end - s.start, 0)).toBeCloseTo(1.5)
  })
})

describe('validation (.ocproj + storage)', () => {
  it('accepts a well-formed fix', () => {
    const f = fix()
    expect(sanitizeWordFix(f)).toEqual(f)
  })
  it('rejects malformed fixes', () => {
    const bad: unknown[] = [
      null,
      [],
      { ...fix(), id: '../x' },
      { ...fix(), start: -1 },
      { ...fix(), end: 0.5 },
      { ...fix(), end: 20 },
      { ...fix(), kind: 'clone' },
      { ...fix(), engine: 'other' },
      { ...fix(), sampleRate: 100 },
      { ...fix(), pcm: 'not base64!' },
      { ...fix(), pcm: encodePcm16(new Float32Array(10)) }, // shorter than the span
      { ...fix(), voiceStart: 0 },
      { ...fix(), text: '   ' },
      { ...fix(), text: 42 },
    ]
    for (const b of bad) expect(sanitizeWordFix(b)).toBeNull()
  })
  it('strips control characters from text', () => {
    expect(sanitizeWordFix({ ...fix(), text: 'he\u0000llo\u202e' })?.text).toBe('he llo\u202e')
  })
  it('drops duplicates and overlaps (newest wins), sorts by time', () => {
    const a = fix({ id: 'a', start: 1, end: 1.5, createdAt: 1 })
    const b = fix({ id: 'b', start: 1.2, end: 1.7, createdAt: 2 })
    const c = fix({ id: 'c', start: 0, end: 0.5, createdAt: 3 })
    expect(sanitizeWordFixes([a, b, c, c]).map((f) => f.id)).toEqual(['c', 'b'])
    expect(sanitizeWordFixes('nope')).toEqual([])
  })
  it('the .ocproj schema keeps fixes (with audio larger than the generic string cap)', () => {
    const p = { ...createProject({ name: 'v.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 10 }), words: words([['hello', 1, 1.5]]) }
    const big = fix({ start: 1, end: 3 }, sine(200, 2))
    expect(big.pcm.length).toBeGreaterThan(10_000)
    const out = validateProject(JSON.parse(JSON.stringify({ ...p, wordFixes: [big, { evil: true }] })))
    expect(out.wordFixes).toEqual([big])
    expect(hasAiVoiceFix(out)).toBe(true)
    // A fix past the end of the video is dropped.
    expect(validateProject(JSON.parse(JSON.stringify({ ...p, wordFixes: [fix({ start: 11, end: 11.5 })] }))).wordFixes).toBeUndefined()
  })
  it('restored projects keep only valid fixes', () => {
    const p = { ...createProject(null), words: [] }
    const out = sanitizeStoredProject({ ...p, wordFixes: [fix(), { ...fix(), id: 'x', pcm: 5 }] })
    expect(out?.wordFixes).toHaveLength(1)
    expect(sanitizeStoredProject({ ...p, wordFixes: { length: 1e9 } })?.wordFixes).toBeUndefined()
  })
})

describe('model, worker protocol and host allow-list', () => {
  it('only Hugging Face hosts over https are allowed', () => {
    expect(isAllowedModelUrl('https://huggingface.co/onnx-community/chatterbox-ONNX')).toBe(true)
    expect(isAllowedModelUrl('https://cdn-lfs.huggingface.co/x')).toBe(true)
    expect(isAllowedModelUrl('https://cas-bridge.xethub.hf.co/x')).toBe(true)
    expect(isAllowedModelUrl('http://huggingface.co/x')).toBe(false)
    expect(isAllowedModelUrl('https://huggingface.co.evil.com/x')).toBe(false)
    expect(isAllowedModelUrl('https://evilhuggingface.co/x')).toBe(false)
    expect(isAllowedModelUrl('https://user:pw@huggingface.co/x')).toBe(false)
    expect(isAllowedModelUrl('https://huggingface.co:8443/x')).toBe(false)
    expect(isAllowedModelUrl('not a url')).toBe(false)
  })
  it('the model is MIT-licensed and English only', () => {
    expect(WORDFIX_MODEL.license).toBe('MIT')
    expect(voiceLanguageSupported('en')).toBe(true)
    expect(voiceLanguageSupported('en-US')).toBe(true)
    expect(voiceLanguageSupported(null)).toBe(true)
    expect(voiceLanguageSupported('bn')).toBe(false)
  })
  it('worker requests are validated', () => {
    const reference = new Float32Array(SR * 3)
    expect(isFixRequest({ id: 1, type: 'load' })).toBe(true)
    expect(isFixRequest({ id: 1, type: 'speak', text: 'hello', reference, exaggeration: 0.5 })).toBe(true)
    expect(isFixRequest({ id: 1, type: 'speak', text: 'hello', reference, exaggeration: 0.5, model: 'evil/model' })).toBe(true) // extra keys are ignored by the worker
    expect(isFixRequest({ id: 1, type: 'speak', text: '', reference, exaggeration: 0.5 })).toBe(false)
    expect(isFixRequest({ id: 1, type: 'speak', text: 'x'.repeat(500), reference, exaggeration: 0.5 })).toBe(false)
    expect(isFixRequest({ id: 1, type: 'speak', text: 'hi', reference: new Float32Array(SR * 60), exaggeration: 0.5 })).toBe(false)
    expect(isFixRequest({ id: 1, type: 'speak', text: 'hi', reference: [1, 2], exaggeration: 0.5 })).toBe(false)
    expect(isFixRequest({ id: 1, type: 'speak', text: 'hi', reference, exaggeration: 9 })).toBe(false)
    expect(isFixRequest({ id: 1, type: 'eval' })).toBe(false)
  })
  it('worker replies are validated', () => {
    expect(isFixResponse({ id: 1, type: 'ok', result: { sampleRate: SR, audio: new Float32Array(10) } })).toBe(true)
    expect(isFixResponse({ id: 1, type: 'ok', result: null })).toBe(true)
    expect(isFixResponse({ id: 1, type: 'ok', result: { sampleRate: SR, audio: [1] } })).toBe(false)
    expect(isFixResponse({ id: 1, type: 'ok', result: { sampleRate: 1e9, audio: new Float32Array(1) } })).toBe(false)
    expect(isFixResponse({ id: 1, type: 'progress', progress: null })).toBe(false)
  })
})

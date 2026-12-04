import { describe, expect, it } from 'vitest'
import { detectBeats, fft } from '../detect'
import { getBed } from '../../audio/beds'
import { beatOf, bedGrid, DEFAULT_BEAT, gridFor, musicKeyOf } from '../settings'
import { beatPulse, beatPunches, buildBeatPlan, divideBeats, editedBeats, nearestIndex, snapTime, syncBroll, syncZooms } from '../sync'
import { beatPlanFor, withBeatBroll, withBeatFx } from '../apply'
import { isBeatRequest } from '../protocol'
import { DEFAULT_AUDIO } from '../../audio/settings'
import type { ZoomEvent } from '../../ai/fx'
import { sfxEvents } from '../../sfx/events'
import { newClip } from '../../broll/types'

/** Synthetic click track: a decaying tone burst on every beat, accented low kick on each bar. */
function clicks(bpm: number, sec: number, sr: number, offset = 0.137): Float32Array {
  const x = new Float32Array(Math.round(sec * sr))
  const p = 60 / bpm
  for (let k = 0; offset + k * p < sec; k++) {
    const s = Math.round((offset + k * p) * sr)
    const down = k % 4 === 0
    const f = down ? 80 : 1500
    for (let i = 0; i < sr * 0.03 && s + i < x.length; i++) x[s + i] += (down ? 0.9 : 0.5) * Math.exp(-i / (sr * 0.006)) * Math.sin((2 * Math.PI * f * i) / sr)
  }
  return x
}

const kept = (...r: [number, number][]) => r.map(([start, end]) => ({ start, end }))

describe('fft', () => {
  it('finds a pure tone in the right bin', () => {
    const n = 256
    const re = new Float32Array(n)
    const im = new Float32Array(n)
    for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * 16 * i) / n)
    fft(re, im)
    const mag = Array.from({ length: n / 2 }, (_, k) => Math.hypot(re[k], im[k]))
    expect(mag.indexOf(Math.max(...mag))).toBe(16)
    expect(mag[16]).toBeCloseTo(n / 2, 0)
  })
})

describe('detectBeats on synthetic click tracks', () => {
  for (const bpm of [60, 72, 90, 100, 120, 128, 140, 174, 200]) {
    it(`detects ${bpm} BPM within 0.5 BPM and every beat within 15 ms`, () => {
      const offset = 0.137
      const g = detectBeats(clicks(bpm, 20, 44100, offset), 44100)
      expect(g).not.toBeNull()
      expect(Math.abs(g!.bpm - bpm)).toBeLessThan(0.5)
      const p = 60 / bpm
      expect(Math.abs(g!.phase - (offset % p))).toBeLessThan(0.015)
      // The accented (low) click is the downbeat.
      expect(g!.downbeat).toBe(0)
      expect(g!.confidence).toBeGreaterThan(0.6)
      // Onsets line up with the clicks.
      expect(g!.onsets.length).toBeGreaterThan(10)
      for (const o of g!.onsets.slice(0, 8)) {
        const k = Math.round((o - offset) / p)
        expect(Math.abs(o - (offset + k * p))).toBeLessThan(0.02)
      }
    })
  }

  it('works at 48 kHz and 22.05 kHz', () => {
    for (const sr of [48000, 22050]) {
      const g = detectBeats(clicks(110, 15, sr), sr)
      expect(Math.abs(g!.bpm - 110)).toBeLessThan(0.5)
    }
  })

  it('finds the tempo of the built-in four-on-the-floor bed and puts beats on the kick', () => {
    const b = getBed('upbeat', 22050)
    const g = detectBeats(b, 22050)!
    expect(Math.abs(g.bpm - 120)).toBeLessThan(0.5)
    const p = 0.5
    const off = Math.min(g.phase % p, p - (g.phase % p))
    expect(off).toBeLessThan(0.02)
  })

  it('finds the lo-fi bed tempo', () => {
    const g = detectBeats(getBed('lofi', 22050), 22050)!
    expect(Math.abs(g.bpm - 80)).toBeLessThan(0.5)
  })

  it('returns null for silence and for too-short audio', () => {
    expect(detectBeats(new Float32Array(44100 * 5), 44100)).toBeNull()
    expect(detectBeats(clicks(120, 1, 44100), 44100)).toBeNull()
    expect(detectBeats(new Float32Array(0), 44100)).toBeNull()
  })

  it('reports low confidence for noise', () => {
    let s = 1
    const x = new Float32Array(44100 * 10).map(() => {
      s = (s * 1664525 + 1013904223) >>> 0
      return (s / 4294967296 - 0.5) * 0.3
    })
    const g = detectBeats(x, 44100)
    expect(g === null || g.confidence < 0.6).toBe(true)
  })

  it('analyses a 3-minute track quickly', () => {
    const x = clicks(124, 180, 22050)
    const t0 = performance.now()
    const g = detectBeats(x, 22050)
    expect(Math.abs(g!.bpm - 124)).toBeLessThan(0.5)
    expect(performance.now() - t0).toBeLessThan(3000)
  })
})

describe('settings', () => {
  it('clamps and defaults', () => {
    expect(beatOf({})).toEqual(DEFAULT_BEAT)
    const b = beatOf({ beat: { strength: 4, offsetMs: -999, division: 3 as never, tempo: 5 as never } })
    expect(b.strength).toBe(1)
    expect(b.offsetMs).toBe(-250)
    expect(b.division).toBe(2)
    expect(b.tempo).toBe(1)
  })

  it('keys the grid to the music source', () => {
    const a = { ...DEFAULT_AUDIO, music: { ...DEFAULT_AUDIO.music, enabled: true } }
    expect(musicKeyOf('p1', DEFAULT_AUDIO)).toBeNull()
    expect(musicKeyOf('p1', a)).toBe('bed:lofi')
    expect(musicKeyOf('p1', { ...a, music: { ...a.music, source: { kind: 'file', name: 'x.mp3', at: 5 } } })).toBe('file:p1:5')
    const g = bedGrid('upbeat', 'bed:upbeat')!
    expect(g.bpm).toBe(120)
    expect(g.duration).toBeCloseTo(8)
    expect(gridFor({ ...DEFAULT_BEAT, grid: g }, 'bed:upbeat')).toBe(g)
    expect(gridFor({ ...DEFAULT_BEAT, grid: g }, 'bed:lofi')).toBeNull()
    expect(gridFor({ ...DEFAULT_BEAT, grid: { ...g, period: 0 } }, 'bed:upbeat')).toBeNull()
  })
})

describe('beat grid on the edited timeline', () => {
  const grid = bedGrid('upbeat', 'k')! // 120 BPM, 8 s loop

  it('loops the grid and marks bars', () => {
    const b = editedBeats(grid, { offsetMs: 0, tempo: 1 }, 20)
    expect(b.length).toBe(41)
    expect(b[0]).toEqual({ t: 0, down: true })
    expect(b[1].down).toBe(false)
    expect(b[4]).toEqual({ t: 2, down: true })
    expect(b[16].t).toBeCloseTo(8)
    expect(b[16].down).toBe(true)
  })

  it('applies the nudge and tempo overrides', () => {
    const n = editedBeats(grid, { offsetMs: 100, tempo: 1 }, 4)
    expect(n[0].t).toBeCloseTo(0.1)
    const dbl = editedBeats(grid, { offsetMs: 0, tempo: 2 }, 4)
    expect(dbl[1].t).toBeCloseTo(0.25)
    expect(dbl.filter((x) => x.down).map((x) => x.t)).toEqual([0, 2, 4])
    const half = editedBeats(grid, { offsetMs: 0, tempo: 0.5 }, 4)
    expect(half.map((x) => x.t)).toEqual([0, 1, 2, 3, 4])
    expect(half.filter((x) => x.down).map((x) => x.t)).toEqual([0, 2, 4])
  })

  it('divides beats', () => {
    const b = editedBeats(grid, { offsetMs: 0, tempo: 1 }, 4)
    expect(divideBeats(b, 2).map((x) => x.t)).toEqual([0, 1, 2, 3, 4])
    expect(divideBeats(b, 4).map((x) => x.t)).toEqual([0, 2, 4])
    expect(divideBeats(b, 1)).toHaveLength(b.length)
  })

  it('snaps, finds and pulses', () => {
    const times = [0, 0.5, 1, 1.5]
    expect(nearestIndex(times, 0.74)).toBe(1)
    expect(nearestIndex([], 1)).toBe(-1)
    expect(snapTime(0.6, times, 0.2, 1)).toBeCloseTo(0.5)
    expect(snapTime(0.6, times, 0.2, 0.5)).toBeCloseTo(0.55)
    expect(snapTime(0.75, times, 0.1, 1)).toBe(0.75)
    expect(beatPulse(times, 0.5)).toBeCloseTo(1)
    expect(beatPulse(times, 0.6)).toBeLessThan(0.4)
    expect(beatPulse(times, -1)).toBe(0)
  })

  it('maps beats across cuts into source time', () => {
    // Source 0-2 and 5-10 kept: edited 2.5 s is source 5.5.
    const plan = buildBeatPlan(grid, { ...DEFAULT_BEAT, enabled: true, division: 1 }, kept([0, 2], [5, 10]), 7)
    expect(plan.markers[5]).toBeCloseTo(5.5)
    expect(plan.captions?.times[5]).toBeCloseTo(5.5)
    expect(plan.window).toBeCloseTo(0.25)
  })
})

const zoom = (start: number, over: Partial<ZoomEvent> = {}): ZoomEvent => ({
  start,
  end: start + 0.5,
  attack: 0.14,
  release: 0.3,
  scale: 1.1,
  panX: 0,
  panY: 0,
  kind: 'emphasis',
  wordId: 'w',
  ...over,
})

describe('snapping edits to beats', () => {
  const k = kept([0, 30])
  const times = [0, 0.5, 1, 1.5, 2, 2.5, 3]

  it('moves a punch-in so its peak hits the beat', () => {
    const [z] = syncZooms([zoom(0.8)], times, k, 0.25, 1)
    expect(z.start + z.attack).toBeCloseTo(1)
    expect(z.end - z.start).toBeCloseTo(0.5)
    const [half] = syncZooms([zoom(0.8)], times, k, 0.25, 0.5)
    expect(half.start + half.attack).toBeCloseTo(0.97)
  })

  it('adds beat punches only where speech zooms are idle, and never an SFX pop for them', () => {
    const beats = times.map((t, i) => ({ t, down: i % 4 === 0 }))
    const p = beatPunches(beats, k, 1, [zoom(0.9)])
    expect(p.every((z) => z.kind === 'beat')).toBe(true)
    expect(p.some((z) => z.start < 1.7 && z.start > 0.6)).toBe(false)
    expect(p.find((z) => Math.abs(z.start - 1.96) < 0.01)?.scale).toBeGreaterThan(p.find((z) => Math.abs(z.start - 2.46) < 0.01)!.scale)
    expect(beatPunches(beats, k, 0, [])).toEqual([])
    expect(sfxEvents(k, p)).toEqual([])
  })

  it('snaps B-roll in and out points and keeps clips long enough', () => {
    const b = { assets: [], clips: [newClip({ id: 'c', start: 0.62, end: 2.1 }), newClip({ id: 'd', start: 2.9, end: 3.05 })] }
    const s = syncBroll(b, times, k, 0.25, 1)
    expect(s.clips[0].start).toBeCloseTo(0.5)
    expect(s.clips[0].end).toBeCloseTo(2)
    // Snapping both ends to 3 would collapse it: left as is.
    expect(s.clips[1]).toBe(b.clips[1])
  })

  it('snaps B-roll across a cut in edited time', () => {
    // Source 4..6 is removed; source 6.62 = edited 4.62 -> beat 4.5 -> source 6.5; 8.1 = edited 6.1 -> 6 -> 8.
    const kk = kept([0, 4], [6, 20])
    const s = syncBroll({ assets: [], clips: [newClip({ id: 'c', start: 6.62, end: 8.1 })] }, [4, 4.5, 5, 5.5, 6, 6.5], kk, 0.25, 1)
    expect(s.clips[0].start).toBeCloseTo(6.5)
    expect(s.clips[0].end).toBeCloseTo(8)
  })
})

describe('applying beat sync to a project', () => {
  const audio = { ...DEFAULT_AUDIO, music: { ...DEFAULT_AUDIO.music, enabled: true, source: { kind: 'bed' as const, id: 'upbeat' as const } } }
  const on = { ...DEFAULT_BEAT, enabled: true, grid: bedGrid('upbeat', 'bed:upbeat') }
  const k = kept([0, 10])

  it('is off until enabled with a matching grid', () => {
    expect(beatPlanFor({ id: 'p', audio, beat: { ...on, enabled: false } }, k, 10)).toBeUndefined()
    expect(beatPlanFor({ id: 'p', audio: DEFAULT_AUDIO, beat: on }, k, 10)).toBeUndefined()
    expect(beatPlanFor({ id: 'p', audio, beat: { ...on, grid: bedGrid('lofi', 'bed:lofi') } }, k, 10)).toBeUndefined()
    expect(beatPlanFor({ id: 'p', audio, beat: on }, k, 10)?.beats.length).toBe(21)
  })

  it('adds beat punches with no speech zooms, and respects the toggles', () => {
    const plan = beatPlanFor({ id: 'p', audio, beat: on }, k, 10)
    const fx = withBeatFx(undefined, plan, on, k)
    expect(fx?.zooms.length).toBeGreaterThan(5)
    expect(withBeatFx(undefined, plan, { ...on, zooms: false }, k)).toBeUndefined()
    expect(withBeatFx(undefined, undefined, on, k)).toBeUndefined()
    const b = { assets: [], clips: [newClip({ id: 'c', start: 1.1, end: 3.2 })] }
    // Default strength 0.7 pulls 1.1 s 70 % of the way to the beat at 1 s.
    expect(withBeatBroll(b, plan, on, k).clips[0].start).toBeCloseTo(1.03)
    expect(withBeatBroll(b, plan, { ...on, broll: false }, k)).toBe(b)
    expect(withBeatBroll(undefined, plan, on, k)).toBeUndefined()
    expect(plan?.captions?.strength).toBe(on.strength)
    expect(beatPlanFor({ id: 'p', audio, beat: { ...on, captions: false } }, k, 10)?.captions).toBeUndefined()
  })
})

describe('worker protocol', () => {
  it('accepts only well-formed requests', () => {
    expect(isBeatRequest({ id: 1, data: new Float32Array(4), sampleRate: 22050 })).toBe(true)
    expect(isBeatRequest({ id: 1, data: [1, 2], sampleRate: 22050 })).toBe(false)
    expect(isBeatRequest({ id: 'x', data: new Float32Array(4), sampleRate: 22050 })).toBe(false)
    expect(isBeatRequest({ id: 1, data: new Float32Array(4), sampleRate: 1e9 })).toBe(false)
    expect(isBeatRequest(null)).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { autoCluster, clusterEmbeddings, l2normalize } from './cluster'
import { quickDiarize } from './quick'
import { assignWords, cleanIslands, labelsToSegments, relabelSegments, smoothLabels } from './segments'
import { findOffset } from './sync'
import { buildShots, multicamAt, speakerTurns, SMOOTH_SEC, type MulticamPlan } from './shots'
import { decodePowerset, stitchWindows, windowStarts } from './stitch'
import { assignSeats, clusterSeats } from './seats'
import { buildMulticamPlan, buildSpeakerCaptionPlan, captionLook } from './plan'
import { renameSpeakerEverywhere } from './rename'
import { speakerColor, speakersOf, SPEAKER_COLORS } from './types'
import { toASS, toJSON, toSRT, toVTT, fromJSON } from '../engine/exporters'
import { importTranscript } from '../captions/parse'
import { buildEditedPages, markSpeakerBreaks } from '../textedit/pages'
import { getPreset } from '../captions/presets'
import { DEFAULT_BRAND } from '../captions/types'
import { DEFAULT_REFRAME } from '../render/frame'
import { createProject } from '../state/project'
import type { Word } from '../engine/types'

/** Deterministic PRNG (mulberry32) + Gaussian. */
function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const gauss = () => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next())
  return { next, gauss }
}

/** `per` noisy samples around each of `k` random directions in `dim` dimensions. */
function blobs(k: number, per: number, dim: number, noise: number, seed = 1) {
  const r = rng(seed)
  const centers = Array.from({ length: k }, () => l2normalize(Array.from({ length: dim }, r.gauss)))
  const embs: Float32Array[] = []
  const truth: number[] = []
  // Interleave speakers like a conversation.
  for (let i = 0; i < per; i++)
    for (let c = 0; c < k; c++) {
      embs.push(Float32Array.from(centers[c], (x) => x + (noise / Math.sqrt(dim)) * r.gauss()))
      truth.push(c)
    }
  return { embs, truth }
}

/** Share of items whose label agrees with the truth under the best label mapping (purity). */
function purity(labels: number[], truth: number[]): number {
  let ok = 0
  for (const l of new Set(labels)) {
    const counts = new Map<number, number>()
    labels.forEach((x, i) => x === l && counts.set(truth[i], (counts.get(truth[i]) ?? 0) + 1))
    ok += Math.max(...counts.values())
  }
  return ok / labels.length
}

describe('speaker clustering (synthetic embeddings)', () => {
  it('recovers three speakers at a cosine threshold, numbered by first appearance', () => {
    const { embs, truth } = blobs(3, 30, 64, 0.5)
    const labels = clusterEmbeddings(embs, { threshold: 0.5 })
    expect(new Set(labels).size).toBe(3)
    expect(purity(labels, truth)).toBe(1)
    expect(labels.slice(0, 3)).toEqual([0, 1, 2])
  })

  it('honours a fixed speaker count', () => {
    const { embs } = blobs(3, 20, 32, 0.4, 7)
    expect(new Set(clusterEmbeddings(embs, { numSpeakers: 2 })).size).toBe(2)
    expect(new Set(clusterEmbeddings(embs, { numSpeakers: 3 })).size).toBe(3)
  })

  it('keeps one noisy speaker as one cluster and folds tiny outlier clusters', () => {
    const { embs } = blobs(1, 60, 64, 0.5, 3)
    expect(new Set(clusterEmbeddings(embs, { threshold: 0.5 }))).toEqual(new Set([0]))
    const r = rng(9)
    // Two strays far from everything: under 4 % of the weight, folded into the real speaker.
    const strays = [0, 1].map(() => l2normalize(Array.from({ length: 64 }, r.gauss)))
    const labels = clusterEmbeddings([...embs, ...strays], { threshold: 0.5, minShare: 0.04 })
    expect(new Set(labels).size).toBe(1)
  })

  it('picks the speaker count automatically with the silhouette rule', () => {
    expect(new Set(autoCluster(blobs(2, 40, 24, 0.6, 11).embs).labels).size).toBe(2)
    expect(new Set(autoCluster(blobs(4, 20, 24, 0.5, 12).embs).labels).size).toBe(4)
    expect(new Set(autoCluster(blobs(1, 60, 24, 0.6, 13).embs).labels).size).toBe(1)
  })

  it('handles empty and single inputs', () => {
    expect(clusterEmbeddings([])).toEqual([])
    expect(clusterEmbeddings([new Float32Array([1, 0])])).toEqual([0])
  })
})

describe('speaker timelines', () => {
  it('smooths one-slot flips and turns slots into bridged segments', () => {
    const slots = [0, 0, 1, 0, 0, null, 0, 1, 1, 1, 1]
    const sm = smoothLabels(slots, 1)
    expect(sm[2]).toBe(0)
    const segs = labelsToSegments(sm, 0.5, { bridge: 0.5 })
    expect(segs).toEqual([
      { start: 0, end: 3.5, speaker: 0 },
      { start: 3.5, end: 5.5, speaker: 1 },
    ])
    expect(relabelSegments([{ start: 2, end: 3, speaker: 5 }, { start: 0, end: 1, speaker: 2 }]).map((s) => s.speaker)).toEqual([0, 1])
  })

  it('assigns words by overlap, then nearest segment, and cleans islands', () => {
    const words = [
      { start: 0.1, end: 0.4 },
      { start: 0.5, end: 0.9 },
      { start: 1.0, end: 1.2 },
      { start: 1.3, end: 1.7 },
      { start: 3.0, end: 3.4 },
    ]
    const segs = [
      { start: 0, end: 0.95, speaker: 0 },
      { start: 1.05, end: 1.15, speaker: 1 },
      { start: 1.2, end: 1.8, speaker: 0 },
      { start: 2.0, end: 2.8, speaker: 1 },
    ]
    const raw = assignWords(words, segs)
    expect(raw).toEqual([0, 0, 1, 0, 1])
    expect(cleanIslands(raw, words)).toEqual([0, 0, 0, 0, 1])
  })
})

/** Two synthetic "voices": harmonic stacks with different pitch and timbre, alternating turns. */
function twoVoices(turns: number[], sr = 16000, seed = 5) {
  const r = rng(seed)
  const total = turns.reduce((a, b) => a + b, 0)
  const out = new Float32Array(Math.round(total * sr))
  const voices = [
    { f0: 115, tilt: 0.55, formant: 700 },
    { f0: 230, tilt: 0.85, formant: 1900 },
  ]
  let t0 = 0
  turns.forEach((dur, k) => {
    const v = voices[k % 2]
    const a = Math.round(t0 * sr)
    const n = Math.round(dur * sr)
    for (let i = 0; i < n; i++) {
      const t = i / sr
      // Syllable-like amplitude modulation with a short pause at the end of each turn.
      const env = t > dur - 0.25 ? 0 : 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t) ** 2
      let s = 0
      for (let h = 1; h * v.f0 < 4000; h++) {
        const f = h * v.f0
        const formant = Math.exp(-(((f - v.formant) / 500) ** 2))
        s += (v.tilt ** h + formant) * Math.sin(2 * Math.PI * f * t + h)
      }
      out[a + i] = 0.08 * env * s + 0.002 * r.gauss()
    }
    t0 += dur
  })
  return { samples: out, sr }
}

describe('quick (no-download) diarization', () => {
  it('separates two synthetic voices and finds the turn changes', () => {
    const turns = [3, 2.5, 3, 2, 3.5, 2.5]
    const { samples, sr } = twoVoices(turns)
    const res = quickDiarize(samples, sr)
    expect(res.speakers).toBe(2)
    const segs = relabelSegments(res.segments)
    // Frame accuracy against the truth (ignoring the silent tail of each turn).
    let ok = 0
    let n = 0
    let t0 = 0
    turns.forEach((dur, k) => {
      for (let t = t0 + 0.4; t < t0 + dur - 0.6; t += 0.1) {
        const s = segs.find((x) => t >= x.start && t < x.end)
        n++
        if (s && s.speaker === k % 2) ok++
      }
      t0 += dur
    })
    expect(ok / n).toBeGreaterThan(0.9)
  })

  it('returns one speaker for one voice and nothing for silence', () => {
    const { samples, sr } = twoVoices([3, 0], 16000)
    expect(quickDiarize(samples.subarray(0, sr * 3), sr).speakers).toBe(1)
    expect(quickDiarize(new Float32Array(sr * 2), sr).speakers).toBe(0)
  })

  it('accepts a known speaker count', () => {
    const { samples, sr } = twoVoices([2.5, 2.5, 2.5, 2.5])
    expect(quickDiarize(samples, sr, { numSpeakers: 2 }).speakers).toBe(2)
  })
})

/** Speech-like noise bursts (random lengths and gaps) at `sr`. */
function bursts(seconds: number, sr: number, seed: number) {
  const r = rng(seed)
  const out = new Float32Array(Math.round(seconds * sr))
  let i = 0
  while (i < out.length) {
    const on = Math.round((0.15 + r.next() * 0.5) * sr)
    const off = Math.round((0.05 + r.next() * 0.4) * sr)
    const amp = 0.1 + r.next() * 0.5
    for (let k = 0; k < on && i < out.length; k++, i++) out[i] = amp * r.gauss() * 0.3
    i += off
  }
  return out
}

describe('second-camera sync (audio cross-correlation)', () => {
  const sr = 16000
  const main = bursts(40, sr, 21)

  it('finds a camera that started late (negative offset)', () => {
    // Camera B started recording 1.234 s after the main camera, quieter and noisier.
    const late = Math.round(1.234 * sr)
    const r = rng(4)
    const camB = Float32Array.from(main.subarray(late), (x) => 0.4 * x + 0.003 * r.gauss())
    const res = findOffset(main, camB, sr, 10)
    expect(res.offset).toBeCloseTo(-1.234, 2)
    expect(res.confidence).toBeGreaterThan(0.2)
  })

  it('finds a camera that started early (positive offset)', () => {
    const early = Math.round(2.5 * sr)
    const camB = new Float32Array(early + main.length - sr * 5)
    camB.set(bursts(2.5, sr, 99).subarray(0, early))
    camB.set(main.subarray(0, main.length - sr * 5), early)
    const res = findOffset(main, camB, sr, 10)
    expect(res.offset).toBeCloseTo(2.5, 2)
  })

  it('picks the long true alignment over a short overlap on rhythmic audio with a silent lead-in', () => {
    // Regular 3 s turns (like the e2e podcast clip): the energy envelope repeats, and camera B
    // starts with 0.8 s of silence. Raw sums over a few seconds of overlap used to win (-8.2 s).
    const n = 12 * sr
    const clip = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const t = i / sr
      const m = t % 3
      clip[i] = m > 0.1 && m < 2.8 ? 0.2 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t) ** 2) * Math.sin(2 * Math.PI * (t % 6 < 3 ? 115 : 230) * t) : 0
    }
    const lead = Math.round(0.8 * sr)
    const camB = new Float32Array(n)
    camB.set(clip.subarray(0, n - lead), lead)
    const res = findOffset(clip, camB, sr, 120)
    expect(Math.abs(res.offset - 0.8)).toBeLessThan(0.01)
  })

  it('reports low confidence for unrelated audio', () => {
    const res = findOffset(main, bursts(30, sr, 77), sr, 10)
    expect(res.confidence).toBeLessThan(0.2)
  })
})

describe('neural pipeline helpers (pyannote powerset + stitching)', () => {
  it('decodes powerset logits into local speaker masks', () => {
    const logits = new Float32Array(4 * 7)
    ;[0, 1, 4, 6].forEach((cls, f) => (logits[f * 7 + cls] = 5))
    expect(Array.from(decodePowerset(logits, 4))).toEqual([0, 0b001, 0b011, 0b110])
  })

  it('stitches overlapping windows with local-to-global speaker maps', () => {
    const frame = 0.5
    // Window 0 (0-5 s): local 0 talks 0-2.5 s, local 1 talks 2.5-5 s. Window 1 (2.5-7.5 s): local 0 = global 1.
    const w0 = Uint8Array.from({ length: 10 }, (_, f) => (f < 5 ? 1 : 2))
    const w1 = Uint8Array.from({ length: 10 }, (_, f) => (f < 5 ? 1 : 0))
    const labels = stitchWindows([{ start: 0, mask: w0 }, { start: 2.5, mask: w1 }], frame, 7.5, (w, k) => (w === 0 ? k : k === 0 ? 1 : -1))
    expect(labels.slice(0, 5)).toEqual([0, 0, 0, 0, 0])
    expect(labels.slice(5, 10)).toEqual([1, 1, 1, 1, 1])
    expect(labels.slice(10)).toEqual([null, null, null, null, null])
    expect(windowStarts(22, 10, 5)).toEqual([0, 5, 10, 12])
    expect(windowStarts(4, 10, 5)).toEqual([0])
  })
})

const W = (spec: [string, number, number, string?][]) => spec.map(([text, start, end, speaker], i) => ({ id: `w${i}`, text, start, end, ...(speaker ? { speaker } : {}) })) as Word[]

describe('multicam shots', () => {
  const words = W([
    ['hi', 0.2, 0.5, 'A'],
    ['there', 0.5, 1.0, 'A'],
    ['yes', 1.2, 1.5, 'B'],
    ['so', 3.0, 3.3, 'A'],
    ['today', 3.3, 4.5, 'A'],
    ['we', 4.6, 5.0, 'A'],
    ['agreed', 6.0, 9.0, 'B'],
  ])

  it('builds turns and shots with a minimum shot length', () => {
    expect(speakerTurns(words).map((t) => t.speaker)).toEqual(['A', 'B', 'A', 'B'])
    const shots = buildShots(speakerTurns(words), { minShot: 2, duration: 10 })
    // B's 0.3 s "yes" is too short to cut to; the camera cuts to B for the long answer.
    expect(shots.map((s) => s.speaker)).toEqual(['A', 'B'])
    expect(shots[0].start).toBe(0)
    expect(shots[1].start).toBeCloseTo(5.85, 5)
    expect(shots[shots.length - 1].end).toBe(10)
    for (const s of shots.slice(0, -1)) expect(s.end - s.start).toBeGreaterThanOrEqual(2)
    const tight = buildShots(speakerTurns(words), { minShot: 0.2, duration: 10 })
    expect(tight.map((s) => s.speaker)).toEqual(['A', 'B', 'A', 'B'])
  })

  it('frames the active speaker in a wide shot, with smooth glides', () => {
    const plan: MulticamPlan = {
      shots: [
        { start: 0, end: 5, cam: 0, focus: { x: 0.25, y: 0.4 }, speaker: 'A' },
        { start: 5, end: 10, cam: 0, focus: { x: 0.75, y: 0.4 }, speaker: 'B' },
      ],
      transition: 'cut',
      zoom: 1.2,
    }
    const base = { ...DEFAULT_REFRAME, aspect: '9:16' as const }
    const a = multicamAt(plan, base, 2, 1920, 1080, 1080, 1920)
    const b = multicamAt(plan, base, 6, 1920, 1080, 1080, 1920)
    expect(a.cam).toBe(0)
    expect(a.reframe.x).toBeLessThan(0.3)
    expect(b.reframe.x).toBeGreaterThan(0.7)
    expect(a.reframe.zoom).toBeCloseTo(1.2)
    const smooth = { ...plan, transition: 'smooth' as const }
    const mid = multicamAt(smooth, base, 5 + SMOOTH_SEC / 2, 1920, 1080, 1080, 1920).reframe.x
    expect(mid).toBeGreaterThan(a.reframe.x)
    expect(mid).toBeLessThan(b.reframe.x)
    expect(multicamAt(smooth, base, 5 + SMOOTH_SEC + 0.01, 1920, 1080, 1080, 1920).reframe.x).toBeCloseTo(b.reframe.x)
  })

  it('switches to camera B only when its frame is available', () => {
    const plan: MulticamPlan = {
      shots: [
        { start: 0, end: 5, cam: 0, focus: null, speaker: 'A' },
        { start: 5, end: 10, cam: 1, focus: null, speaker: 'B' },
      ],
      transition: 'cut',
      zoom: 1,
      camB: { assetId: 'camb-1', offset: 0.5, width: 1280, height: 720, duration: 10 },
    }
    expect(multicamAt(plan, DEFAULT_REFRAME, 6, 1920, 1080, 1080, 1920, { width: 1280, height: 720 }).cam).toBe(1)
    expect(multicamAt(plan, DEFAULT_REFRAME, 6, 1920, 1080, 1080, 1920).cam).toBe(0)
  })

  it('builds the plan from project settings (seats left to right, speaker 2 on camera B)', () => {
    const p = { speakers: { ...speakersOf({}), multicam: { ...speakersOf({}).multicam, enabled: true, seats: [{ x: 0.3, y: 0.4, size: 0.2, presence: 1 }, { x: 0.7, y: 0.4, size: 0.2, presence: 1 }] } } }
    const plan = buildMulticamPlan(p, words, 10)!
    expect(plan.shots.map((s) => s.focus?.x)).toEqual([0.3, 0.7])
    expect(buildMulticamPlan({ speakers: { ...p.speakers, multicam: { ...p.speakers.multicam, enabled: false } } }, words, 10)).toBeUndefined()
    const withCam = { speakers: { ...p.speakers, multicam: { ...p.speakers.multicam, seats: [], camB: { assetId: 'c', name: 'b.mp4', width: 640, height: 360, duration: 10, offset: 0, confidence: 1 } } } }
    expect(buildMulticamPlan(withCam, words, 10)!.shots.map((s) => s.cam)).toEqual([0, 1])
  })
})

describe('speaker captions', () => {
  const words = W([
    ['hello', 0, 0.4, 'Ana'],
    ['world', 0.4, 0.8, 'Ana'],
    ['hi', 0.9, 1.2, 'Ben'],
    ['back', 1.2, 1.6, 'Ben'],
  ])

  it('starts a new caption at every speaker change', () => {
    expect(markSpeakerBreaks(words).map((w) => (w as { brk?: string }).brk)).toEqual([undefined, undefined, 'split', undefined])
    const pages = buildEditedPages(words, { ...getPreset('hormozi'), layout: { ...getPreset('hormozi').layout, maxWordsPerLine: 6, maxCharsPerLine: 40 } }, 'en')
    expect(pages.map((p) => p.words.map((w) => w.speaker))).toEqual([
      ['Ana', 'Ana'],
      ['Ben', 'Ben'],
    ])
  })

  it('colours each speaker in every style (text or highlight) and applies style overrides', () => {
    const style = getPreset('hormozi')
    const pages = buildEditedPages(words, { ...style, layout: { ...style.layout, maxWordsPerLine: 6, maxCharsPerLine: 40 } }, 'en')
    const settings = { ...speakersOf({}), profiles: { Ben: { styleId: 'neon' } } }
    const plan = buildSpeakerCaptionPlan({ speakers: settings }, words)!
    const ana = captionLook(pages, 0.2, style, DEFAULT_BRAND, plan)
    const ben = captionLook(pages, 1.0, style, DEFAULT_BRAND, plan)
    expect(ana.brand.textColor).toBe(SPEAKER_COLORS[0])
    expect(ben.brand.textColor).toBe(SPEAKER_COLORS[1])
    expect(ben.style.id).toBe(getPreset('neon').id)
    const active = buildSpeakerCaptionPlan({ speakers: { ...settings, colorTarget: 'active' } }, words)!
    expect(captionLook(pages, 1.0, style, DEFAULT_BRAND, active).brand.activeColor).toBe(SPEAKER_COLORS[1])
    // One speaker: nothing to colour.
    expect(buildSpeakerCaptionPlan({}, words.slice(0, 2))).toBeUndefined()
    expect(speakerColor({ ...speakersOf({}), profiles: { Ana: { color: '#123456' } } }, ['Ana'], 'Ana')).toBe('#123456')
  })

  it('renames a speaker everywhere, keeping their look', () => {
    const p = { ...createProject(null), words, speakers: { ...speakersOf({}), profiles: { Ana: { color: '#ff0000' } } } }
    const next = renameSpeakerEverywhere(p, 'Ana', 'Host')
    expect(next.words.filter((w) => w.speaker === 'Host')).toHaveLength(2)
    expect(next.speakers?.profiles.Host?.color).toBe('#ff0000')
    expect(next.speakers?.profiles.Ana).toBeUndefined()
  })
})

describe('speaker names in subtitle files', () => {
  const words = W([
    ['hello', 0, 0.4, 'Ana'],
    ['world.', 0.4, 0.8, 'Ana'],
    ['hi', 0.9, 1.2, 'Ben, PhD'],
    ['<back>', 1.2, 1.6, 'Ben, PhD'],
  ])
  const style = getPreset('hormozi')
  const pages = buildEditedPages(words, { ...style, layout: { ...style.layout, maxWordsPerLine: 6, maxCharsPerLine: 40 } }, 'en')

  it('SRT labels each new speaker turn', () => {
    const srt = toSRT(pages, undefined, { speakers: true })
    expect(srt).toContain('Ana: hello world.')
    expect(srt).toContain('Ben, PhD: hi <back>')
    expect(toSRT(pages)).not.toContain('Ana:')
  })

  it('VTT uses escaped voice spans and imports them back', () => {
    const vtt = toVTT(pages, { speakers: true })
    expect(vtt).toContain('<v Ana>hello world.</v>')
    expect(vtt).toContain('<v Ben, PhD>hi &lt;back&gt;</v>')
    const back = importTranscript('x.vtt', vtt, 2)
    expect(back.words.map((w) => w.speaker)).toEqual(['Ana', 'Ana', 'Ben, PhD', 'Ben, PhD'])
    expect(back.words.map((w) => w.text)).toEqual(['hello', 'world.', 'hi', '<back>'])
  })

  it('ASS puts names in the Name field with a style per coloured speaker', () => {
    const ass = toASS(pages, { speakers: [{ name: 'Ana', baseColor: '#38BDF8' }, { name: 'Ben, PhD' }] })
    expect(ass).toMatch(/^Style: S1,.*&H00F8BD38/m)
    expect(ass).toMatch(/^Dialogue: 0,[^,]+,[^,]+,S1,Ana,/m)
    expect(ass).toMatch(/^Dialogue: 0,[^,]+,[^,]+,Default,Ben PhD,/m)
  })

  it('JSON keeps word speakers and the speaker list', () => {
    const json = toJSON({ language: 'en', words, durationSec: 2 }, pages, 2, [{ name: 'Ana', color: '#FACC15' }, { name: 'Ben, PhD' }])
    const doc = fromJSON(json)
    expect(doc.speakers).toEqual([{ name: 'Ana', color: '#FACC15' }, { name: 'Ben, PhD' }])
    expect(doc.transcript.words[2].speaker).toBe('Ben, PhD')
  })
})

describe('face seats', () => {
  it('clusters faces into seats left to right and drops rare ones', () => {
    const samples = Array.from({ length: 10 }, (_, i) => ({
      t: i,
      faces: [
        { x: 0.7 + (i % 2) * 0.01, y: 0.4, size: 0.2, score: 0.9 },
        { x: 0.3 - (i % 3) * 0.01, y: 0.45, size: 0.22, score: 0.9 },
        ...(i === 4 ? [{ x: 0.95, y: 0.1, size: 0.05, score: 0.8 }] : []),
      ],
    }))
    const seats = clusterSeats(samples)
    expect(seats).toHaveLength(2)
    expect(seats[0].x).toBeLessThan(0.35)
    expect(seats[1].x).toBeGreaterThan(0.65)
    expect(seats[0].presence).toBe(1)
  })

  it('matches speakers to seats by mouth motion, else left to right', () => {
    const talkA = [1, 1, 0, 0, 1, 0, 0, 1, 1, 0]
    const talkB = talkA.map((x) => 1 - x)
    // Seat 0 moves when B talks, seat 1 when A talks.
    const motion = [talkB.map((x) => x * 5 + 1), talkA.map((x) => x * 4 + 1)]
    expect(assignSeats([talkA, talkB], motion)).toEqual([1, 0])
    expect(assignSeats([talkA, talkB], [new Array(10).fill(1), new Array(10).fill(1)])).toEqual([0, 1])
    expect(assignSeats([talkA, talkB, talkA], motion)).toEqual([1, 0, null])
  })
})

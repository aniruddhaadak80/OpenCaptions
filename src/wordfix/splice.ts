/**
 * Splice maths for the AI word fix: loudness and pitch matching, room tone, equal-power
 * crossfades and the patch that replaces a word. Shared by the preview and the export, so both
 * play the same thing. Pure and worker-safe.
 */
import type { TimeRange } from '../engine/types'
import { BLEEP_GAIN, BLEEP_HZ } from '../censor'
import { fitClip, resampleLinear, timeStretch, trimSilence } from '../dub/stretch'
import { crossfadeSec, decodePcm16, MAX_FIX_SEC, type WordFix } from './types'

// ── measurements ───────────────────────────────────────────────────────

/** Root-mean-square level of x[a, b). */
export function rms(x: Float32Array, a = 0, b = x.length): number {
  const lo = Math.max(0, Math.floor(a))
  const hi = Math.min(x.length, Math.floor(b))
  if (hi <= lo) return 0
  let s = 0
  for (let i = lo; i < hi; i++) s += x[i] * x[i]
  return Math.sqrt(s / (hi - lo))
}

/** Level of the voiced part only (frames above -40 dB of the loudest), so pauses don't drag it down. */
export function speechRms(x: Float32Array, sampleRate: number): number {
  const frame = Math.max(1, Math.round(0.02 * sampleRate))
  const levels: number[] = []
  for (let i = 0; i + frame <= x.length; i += frame) levels.push(rms(x, i, i + frame))
  if (!levels.length) return rms(x)
  const peak = Math.max(...levels)
  if (peak <= 0) return 0
  const voiced = levels.filter((l) => l >= peak * 0.01)
  return Math.sqrt(voiced.reduce((s, l) => s + l * l, 0) / voiced.length)
}

/** Gain that brings `level` to `target`, limited to ±12 dB (1 when either is silent). */
export function matchGain(level: number, target: number, maxDb = 12): number {
  if (!(level > 1e-5) || !(target > 1e-5)) return 1
  const lim = 10 ** (maxDb / 20)
  return Math.min(lim, Math.max(1 / lim, target / level))
}

/**
 * Median fundamental frequency (Hz) of the voiced frames, by normalised autocorrelation;
 * null when nothing is clearly voiced. Good enough to match a voice "roughly", not a tracker.
 */
export function estimatePitch(input: Float32Array, rate: number, o: { min?: number; max?: number } = {}): number | null {
  // Speech pitch lives well below 4 kHz: analyse at ~8 kHz (box-filter decimation) to keep it cheap.
  const step = Math.max(1, Math.floor(rate / 8000))
  const sampleRate = rate / step
  let x = input
  if (step > 1) {
    x = new Float32Array(Math.floor(input.length / step))
    for (let i = 0; i < x.length; i++) {
      let s = 0
      for (let k = 0; k < step; k++) s += input[i * step + k]
      x[i] = s / step
    }
  }
  const fMin = o.min ?? 70
  const fMax = o.max ?? 400
  const n = Math.round(0.04 * sampleRate)
  const hop = Math.round(0.02 * sampleRate)
  const lagMin = Math.max(2, Math.floor(sampleRate / fMax))
  const lagMax = Math.min(n - 1, Math.ceil(sampleRate / fMin))
  if (x.length < n || lagMax <= lagMin) return null
  const loud = rms(x) * 0.5
  const found: number[] = []
  for (let s = 0; s + n <= x.length; s += hop) {
    if (rms(x, s, s + n) < Math.max(loud, 1e-3)) continue
    let e0 = 0
    for (let i = 0; i < n; i++) e0 += x[s + i] * x[s + i]
    let best = 0
    let bestLag = 0
    for (let lag = lagMin; lag <= lagMax; lag++) {
      let c = 0
      let e1 = 0
      for (let i = 0; i + lag < n; i++) {
        c += x[s + i] * x[s + i + lag]
        e1 += x[s + i + lag] * x[s + i + lag]
      }
      const r = c / Math.sqrt(e0 * e1 + 1e-12)
      if (r > best) {
        best = r
        bestLag = lag
      }
    }
    if (best > 0.6 && bestLag) found.push(sampleRate / bestLag)
  }
  if (found.length < 2) return null
  found.sort((a, b) => a - b)
  return found[Math.floor(found.length / 2)]
}

/** Pitch ratio that moves `voiceHz` towards `targetHz`, limited to ±4 semitones; 1 when unknown. */
export function pitchRatio(targetHz: number | null, voiceHz: number | null, maxSemitones = 4): number {
  if (!targetHz || !voiceHz || !(targetHz > 0) || !(voiceHz > 0)) return 1
  const lim = 2 ** (maxSemitones / 12)
  return Math.min(lim, Math.max(1 / lim, targetHz / voiceHz))
}

/** Shift pitch by `ratio` keeping the duration: resample (pitch + length change), then WSOLA back. */
export function pitchShift(x: Float32Array, sampleRate: number, ratio: number): Float32Array {
  if (!(ratio > 0) || Math.abs(ratio - 1) < 0.02 || x.length < 64) return x
  const shifted = resampleLinear(x, sampleRate, sampleRate / ratio)
  const out = timeStretch(shifted, sampleRate, shifted.length / x.length)
  if (out.length === x.length) return out
  const fixed = new Float32Array(x.length)
  fixed.set(out.subarray(0, x.length))
  return fixed
}

// ── room tone ──────────────────────────────────────────────────────────

/**
 * Pauses between words (source seconds), each shrunk by `margin` on both sides so no breath or
 * word tail leaks in, nearest to `near` first.
 */
export function quietSpans(
  words: readonly { start: number; end: number; cut?: boolean }[],
  near: number,
  o: { minGap?: number; margin?: number; duration?: number } = {},
): TimeRange[] {
  const minGap = o.minGap ?? 0.15
  const margin = o.margin ?? 0.04
  const out: TimeRange[] = []
  let prevEnd = 0
  for (const w of words) {
    if (w.start - prevEnd >= minGap + 2 * margin) out.push({ start: prevEnd + margin, end: w.start - margin })
    prevEnd = Math.max(prevEnd, w.end)
  }
  if (o.duration != null && o.duration - prevEnd >= minGap + 2 * margin) out.push({ start: prevEnd + margin, end: o.duration - margin })
  const dist = (r: TimeRange) => (near < r.start ? r.start - near : near > r.end ? near - r.end : 0)
  return out.sort((a, b) => dist(a) - dist(b))
}

/**
 * Room tone: the quietest of the given pauses (within 2× of the quietest one, so breaths and
 * noise bursts are skipped), joined with short crossfades, up to `maxSec`.
 */
export function sampleRoomTone(pcm: Float32Array, sampleRate: number, spans: readonly TimeRange[], maxSec = 2): Float32Array {
  const pieces = spans
    .slice(0, 40)
    .map((r) => {
      const a = Math.max(0, Math.round(r.start * sampleRate))
      const b = Math.min(pcm.length, Math.round(r.end * sampleRate))
      return { a, b, level: b > a ? rms(pcm, a, b) : Infinity }
    })
    .filter((p) => p.b - p.a >= Math.round(0.05 * sampleRate))
  if (!pieces.length) return new Float32Array(0)
  const floor = Math.min(...pieces.map((p) => p.level))
  const quiet = pieces.filter((p) => p.level <= Math.max(floor * 2, 1e-4))
  const max = Math.round(maxSec * sampleRate)
  const xf = Math.round(0.01 * sampleRate)
  let out: Float32Array = new Float32Array(0)
  for (const p of quiet) {
    if (out.length >= max) break
    out = joinCrossfade(out, pcm.subarray(p.a, p.b), xf)
  }
  return out.length > max ? out.slice(0, max) : out
}

/** a + b, overlapping the last/first `xf` samples with an equal-power crossfade. */
export function joinCrossfade(a: Float32Array, b: Float32Array, xf: number): Float32Array {
  const n = Math.min(xf, a.length, b.length)
  const out = new Float32Array(a.length + b.length - n)
  out.set(a.subarray(0, a.length - n))
  for (let i = 0; i < n; i++) {
    const [gOut, gIn] = equalPower((i + 0.5) / n)
    out[a.length - n + i] = a[a.length - n + i] * gOut + b[i] * gIn
  }
  out.set(b.subarray(n), a.length)
  return out
}

/** `len` samples of room tone, looping `tone` with crossfaded seams (silence when there is none). */
export function fillRoomTone(tone: Float32Array, len: number, sampleRate: number): Float32Array {
  const out = new Float32Array(Math.max(0, len))
  if (!tone.length || len <= 0) return out
  const xf = Math.min(Math.round(0.02 * sampleRate), Math.floor(tone.length / 4))
  let bed = tone
  while (bed.length < len) bed = joinCrossfade(bed, tone, xf)
  out.set(bed.subarray(0, len))
  return out
}

// ── crossfades ─────────────────────────────────────────────────────────

/** Equal-power gains [outgoing, incoming] at position t ∈ [0, 1] of a crossfade. */
export function equalPower(t: number): [number, number] {
  const x = Math.min(1, Math.max(0, t)) * (Math.PI / 2)
  return [Math.cos(x), Math.sin(x)]
}

/** Patch weight at sample i of an n-sample patch with `xf`-sample fades in and out (0..1). */
export function patchWeight(i: number, n: number, xf: number): number {
  if (xf <= 0) return 1
  if (i < xf) return (i + 0.5) / xf
  if (i >= n - xf) return (n - i - 0.5) / xf
  return 1
}

// ── the patch ──────────────────────────────────────────────────────────

/**
 * The span a fix replaces: the selected words, extended into the following pause when the new
 * speech needs more room (never into the next word), capped at MAX_FIX_SEC.
 */
export function fixSlot(
  words: readonly { start: number; end: number }[],
  from: number,
  to: number,
  needSec: number,
  duration = Infinity,
): TimeRange {
  const a = words[from]
  const b = words[to]
  if (!a || !b) return { start: 0, end: 0 }
  const start = a.start
  const base = Math.max(b.end, start + 0.05)
  const next = words[to + 1]?.start ?? duration
  const limit = Math.min(duration, start + MAX_FIX_SEC, Math.max(base, next - 0.03))
  const want = start + Math.max(0, needSec) + 0.06
  return { start, end: Math.min(limit, Math.max(base, want)) }
}

export interface PatchInput {
  /** The generated speech and its rate. */
  voice: Float32Array
  voiceRate: number
  /** Rate of the patch (and of `tone`). */
  sampleRate: number
  /** Patch length in samples (the slot). */
  length: number
  /** Room tone to lay under the new speech (may be empty). */
  tone: Float32Array
  /** Loudness / pitch targets measured on the original words (null = leave as generated). */
  targetRms: number | null
  targetPitch: number | null
  /** Seconds of room tone before the speech starts. */
  lead?: number
}

export interface Patch {
  data: Float32Array
  /** Where the speech sits in the patch (seconds from its start). */
  voiceStart: number
  voiceEnd: number
  gain: number
  pitch: number
  rate: number
}

/** Room tone bed + the new speech, level- and pitch-matched and fitted into the slot. */
export function buildPatch(o: PatchInput): Patch {
  const sr = o.sampleRate
  const len = Math.max(0, Math.round(o.length))
  let v = trimSilence(resampleLinear(o.voice, o.voiceRate, sr), sr)
  const pitch = pitchRatio(o.targetPitch, estimatePitch(v, sr))
  v = pitchShift(new Float32Array(v), sr, pitch)
  const gain = o.targetRms ? matchGain(speechRms(v, sr), o.targetRms) : 1
  const lead = Math.min(Math.round((o.lead ?? 0.02) * sr), Math.floor(len / 4))
  const tail = Math.round(crossfadeSec() * sr)
  const room = Math.max(0, len - lead - tail)
  const fit = fitClip(v, sr, room)
  const used = Math.min(room, Math.round(v.length / fit.rate))
  const data = fillRoomTone(o.tone, len, sr)
  for (let i = 0; i < fit.data.length && lead + i < len; i++) data[lead + i] += fit.data[i] * gain
  for (let i = 0; i < len; i++) data[i] = Math.max(-1, Math.min(1, data[i]))
  return { data, voiceStart: lead / sr, voiceEnd: (lead + used) / sr, gain, pitch, rate: fit.rate }
}

/** A bleep covering the whole slot (the censor's tone and level), with 5 ms ramps. */
export function beepPatch(length: number, sampleRate: number): Float32Array {
  const out = new Float32Array(Math.max(0, Math.round(length)))
  const ramp = Math.max(1, Math.round(0.005 * sampleRate))
  for (let i = 0; i < out.length; i++) {
    const env = Math.min(1, i / ramp, (out.length - 1 - i) / ramp)
    out[i] = BLEEP_GAIN * Math.max(0, env) * Math.sin((2 * Math.PI * BLEEP_HZ * i) / sampleRate)
  }
  return out
}

// ── applying fixes to the source audio ─────────────────────────────────

/** A fix's patch decoded and resampled to `sampleRate` (null when it can't be decoded). */
export function patchAudio(fix: Pick<WordFix, 'pcm' | 'sampleRate'>, sampleRate: number): Float32Array | null {
  const raw = decodePcm16(fix.pcm)
  if (!raw) return null
  return resampleLinear(raw, fix.sampleRate, sampleRate)
}

/**
 * Source-timeline voice chain: every fix's span is crossfaded (equal power, 20–40 ms at each
 * edge) from the original into its patch and back. Returns new channel arrays.
 */
export function applyWordFixes(channels: readonly Float32Array[], sampleRate: number, fixes: readonly WordFix[], xfMs?: number): Float32Array[] {
  const out = channels.map((c) => new Float32Array(c))
  if (!fixes.length || !out.length) return out
  const len = out[0].length
  for (const f of fixes) {
    const patch = patchAudio(f, sampleRate)
    if (!patch) continue
    const a = Math.round(f.start * sampleRate)
    const n = Math.min(patch.length, len - a)
    if (a < 0 || n <= 0) continue
    const xf = Math.min(Math.round(crossfadeSec(xfMs) * sampleRate), Math.floor(n / 4))
    for (const c of out) {
      for (let i = 0; i < n; i++) {
        const [gOrig, gPatch] = equalPower(patchWeight(i, n, xf))
        c[a + i] = c[a + i] * gOrig + patch[i] * gPatch
      }
    }
  }
  return out
}

/** Source spans the fixes cover (the preview mutes the original here and plays the patch). */
export function fixRanges(fixes: readonly WordFix[]): TimeRange[] {
  return fixes.map((f) => ({ start: f.start, end: f.end }))
}

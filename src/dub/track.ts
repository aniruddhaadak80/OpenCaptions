/**
 * Builds the dub track on the edited timeline and mixes it over the (ducked) original audio.
 * Shared by the preview and the export, so both play the same thing. Pure and worker-safe.
 */
import type { TimeRange } from '../engine/types'
import { keptDuration, sourceToEditedTime } from '../engine/cutlist'
import { duckEnvelope, mergeSpeech } from '../audio/duck'
import { dbToGain } from '../audio/settings'
import { fitClip, MAX_RATE, resampleLinear } from './stretch'
import type { DubSegment } from './settings'

export interface DubClip {
  data: Float32Array
  sampleRate: number
}

export interface PlacedLine {
  id: string
  /** Edited-timeline span the line occupies after fitting. */
  start: number
  end: number
  rate: number
  trimmed: boolean
}

export interface DubTrack {
  /** Mono dub on the edited timeline at `sampleRate`. */
  data: Float32Array
  sampleRate: number
  lines: PlacedLine[]
  /** Where the dub speaks (edited seconds), merged: the original is ducked here. */
  regions: TimeRange[]
}

/** Edited time of source time `t`, snapping into the next kept range when `t` is inside a cut. */
export function toEdited(t: number, kept: readonly TimeRange[]): number {
  const e = sourceToEditedTime(t, kept)
  if (e != null) return e
  let off = 0
  for (const r of kept) {
    if (t < r.start) return off
    off += r.end - r.start
  }
  return off
}

/**
 * Lay every segment's clip where its original line was spoken (edited timeline). A line keeps
 * its original span when it fits within 0.8×–1.6× speed; longer lines may borrow the pause
 * before the next line, and are trimmed with a fade only if that is not enough.
 */
export function buildDubTrack(
  segments: readonly DubSegment[],
  clips: Readonly<Record<string, DubClip>>,
  kept: readonly TimeRange[],
  sampleRate: number,
  total = keptDuration(kept),
): DubTrack {
  const len = Math.max(0, Math.round(total * sampleRate))
  const data = new Float32Array(len)
  const lines: PlacedLine[] = []
  const spans = segments
    .map((s) => ({ s, a: toEdited(s.start, kept), b: toEdited(s.end, kept) }))
    .filter((x) => x.b > x.a)
    .sort((x, y) => x.a - y.a)
  spans.forEach(({ s, a, b }, i) => {
    const clip = clips[s.id]
    if (!clip?.data.length) return
    const src = resampleLinear(clip.data, clip.sampleRate, sampleRate)
    const next = spans[i + 1]?.a ?? total
    const room = Math.max(b - a, next - a - 0.05)
    let slot = b - a
    const natural = src.length / sampleRate
    if (natural / slot > MAX_RATE) slot = Math.min(room, natural / MAX_RATE)
    const at = Math.round(a * sampleRate)
    const slotLen = Math.max(0, Math.min(len - at, Math.round(slot * sampleRate)))
    if (slotLen <= 0) return
    const fit = fitClip(src, sampleRate, slotLen)
    // Mix (not copy) so overlapping fades never cut each other.
    for (let k = 0; k < fit.data.length; k++) data[at + k] += fit.data[k]
    const used = Math.min(slotLen, Math.round(src.length / fit.rate))
    lines.push({ id: s.id, start: a, end: a + used / sampleRate, rate: fit.rate, trimmed: fit.trimmed })
  })
  return { data, sampleRate, lines, regions: mergeSpeech(lines.map((l) => ({ start: l.start, end: l.end })), 0.6) }
}

export interface DubMixOptions {
  /** Original audio level under the dub, dB (≤ -60 mutes it). */
  originalDb: number
  dubDb: number
}

/** Gentle safety limiter: transparent below 0.9, soft-knee up to ±1. */
export function softClip(v: number): number {
  const a = Math.abs(v)
  if (a <= 0.9) return v
  return Math.sign(v) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1))
}

/** Duck the original under the dub and add the dub to every channel (returns new arrays). */
export function mixDub(channels: readonly Float32Array[], track: DubTrack, o: DubMixOptions): Float32Array[] {
  const len = channels[0]?.length ?? track.data.length
  const depth = o.originalDb <= -60 ? 0 : dbToGain(o.originalDb)
  const env = duckEnvelope(track.regions, len, track.sampleRate, { depth, attack: 0.12, release: 0.3 })
  const g = dbToGain(o.dubDb)
  const n = Math.min(len, track.data.length)
  return channels.map((c) => {
    const out = new Float32Array(len)
    for (let i = 0; i < len; i++) out[i] = softClip((c[i] ?? 0) * env[i] + (i < n ? track.data[i] * g : 0))
    return out
  })
}

/**
 * Beat-sync maths shared by the preview and the exporter (pure, worker-safe).
 *
 * The music bed starts at edited time 0 and loops, so beats live on the edited timeline:
 * `loop * duration + phase + k * period (+ nudge)`. Captions, zooms and B-roll are stored in
 * source time, so every snap goes source -> edited -> nearest beat -> source.
 */
import type { TimeRange } from '../engine/types'
import { editedToSourceTime, sourceToEditedTime } from '../engine/cutlist'
import type { ZoomEvent } from '../ai/fx'
import type { Broll } from '../broll/types'
import { editedAt } from '../broll/timing'
import type { BeatGrid } from './detect'
import type { BeatSync } from './settings'

export interface Beat {
  /** Edited-timeline seconds. */
  t: number
  /** First beat of a bar. */
  down: boolean
}

/** Every beat of the (looped) music over an edit of `editedDuration` seconds. */
export function editedBeats(grid: BeatGrid, b: Pick<BeatSync, 'offsetMs' | 'tempo'>, editedDuration: number, limit = 20000): Beat[] {
  const out: Beat[] = []
  const period = grid.period / (b.tempo || 1)
  if (!(period > 0.05) || !(editedDuration > 0)) return out
  const off = (b.offsetMs || 0) / 1000
  // A bar is 4 detected beats, whatever the tempo override.
  const perBar = Math.max(1, Math.round(4 * (b.tempo || 1)))
  const down0 = grid.phase + grid.downbeat * grid.period
  const first = ((down0 % period) + period) % period
  const loops = Math.ceil(editedDuration / grid.duration) + 1
  for (let l = 0; l < loops && out.length < limit; l++) {
    const base = l * grid.duration
    for (let k = 0; ; k++) {
      const local = first + k * period
      if (local >= grid.duration - 1e-6) break
      const t = base + local + off
      if (t < -1e-6) continue
      if (t > editedDuration + 1e-6) break
      const beatsFromDown = Math.round((local - down0) / period)
      const down = (((beatsFromDown % perBar) + perBar) % perBar) === 0
      out.push({ t: Math.max(0, t), down })
      if (out.length >= limit) break
    }
  }
  return out
}

/** Keep every beat (1), every other beat (2) or one per bar (4, the downbeats). */
export function divideBeats(beats: readonly Beat[], division: number): Beat[] {
  if (division <= 1) return beats.slice()
  if (division >= 4) return beats.filter((b) => b.down)
  // Every other beat, counted from each downbeat.
  const out: Beat[] = []
  let i = 0
  for (const b of beats) {
    if (b.down) i = 0
    if (i % 2 === 0) out.push(b)
    i++
  }
  return out
}

/** Index of the beat nearest to `t` in a sorted list (-1 when empty). */
export function nearestIndex(times: readonly number[], t: number): number {
  if (!times.length) return -1
  let lo = 0
  let hi = times.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] < t) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && Math.abs(times[lo - 1] - t) <= Math.abs(times[lo] - t)) return lo - 1
  return lo
}

/** Pull `t` toward the nearest beat within `window` seconds; strength 1 lands exactly on it. */
export function snapTime(t: number, times: readonly number[], window: number, strength: number): number {
  const i = nearestIndex(times, t)
  if (i < 0) return t
  const d = times[i] - t
  if (Math.abs(d) > window) return t
  return t + d * Math.max(0, Math.min(1, strength))
}

/** Last beat at or before `t` (binary search), or -Infinity. */
export function lastBeat(times: readonly number[], t: number): number {
  let lo = 0
  let hi = times.length - 1
  let best = -Infinity
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) {
      best = times[mid]
      lo = mid + 1
    } else hi = mid - 1
  }
  return best
}

/** 0..1 accent that fires on each beat and decays over ~0.2 s. */
export function beatPulse(times: readonly number[], t: number, decay = 0.09): number {
  const b = lastBeat(times, t)
  const dt = t - b
  if (!Number.isFinite(dt) || dt < 0 || dt > decay * 4) return 0
  return Math.exp(-dt / decay)
}

/** Beats in source time (beats inside removed ranges never exist: the edit skips them). */
export function sourceBeats(beats: readonly Beat[], kept: readonly TimeRange[]): number[] {
  return beats.map((b) => editedToSourceTime(b.t, kept))
}

/** Half the beat spacing, capped: the furthest any edit point is moved. */
export function snapWindow(grid: BeatGrid, b: Pick<BeatSync, 'tempo' | 'division'>): number {
  return Math.min(0.35, ((grid.period / (b.tempo || 1)) * b.division) / 2)
}

/** Shift each punch-in so its peak lands on the nearest beat. */
export function syncZooms(zooms: readonly ZoomEvent[], beatsEdited: readonly number[], kept: readonly TimeRange[], window: number, strength: number): ZoomEvent[] {
  return zooms.map((z) => {
    const peakSrc = z.start + z.attack
    const peak = sourceToEditedTime(peakSrc, kept)
    if (peak == null) return z
    const snapped = snapTime(peak, beatsEdited, window, strength)
    if (snapped === peak) return z
    const shift = editedToSourceTime(snapped, kept) - peakSrc
    return { ...z, start: Math.max(0, z.start + shift), end: z.end + shift }
  })
}

/**
 * Light punch-ins on the beat grid (kind `beat`), skipped wherever a speech-driven zoom is already
 * moving so they never fight it. Scale grows with strength; downbeats hit a little harder.
 */
export function beatPunches(beats: readonly Beat[], kept: readonly TimeRange[], strength: number, existing: readonly ZoomEvent[]): ZoomEvent[] {
  const k = Math.max(0, Math.min(1, strength))
  if (k <= 0) return []
  const out: ZoomEvent[] = []
  let last = -Infinity
  for (const b of beats) {
    if (b.t - last < 0.4) continue
    const src = editedToSourceTime(b.t, kept)
    const start = Math.max(0, src - 0.04)
    const busy = existing.some((z) => src > z.start - 0.25 && src < z.end + z.release)
    if (busy) continue
    out.push({
      start,
      end: start + 0.08,
      attack: 0.04,
      release: 0.22,
      scale: 1 + (b.down ? 0.035 : 0.02) + (b.down ? 0.05 : 0.03) * k,
      panX: 0,
      panY: 0,
      kind: 'beat',
      wordId: '',
    })
    last = b.t
  }
  return out
}

/** Merge two start-sorted zoom lists. */
export function mergeZooms(a: readonly ZoomEvent[], b: readonly ZoomEvent[]): ZoomEvent[] {
  return [...a, ...b].sort((x, y) => x.start - y.start)
}

/** Snap B-roll in/out points to beats (edited time), keeping every clip at least 0.3 s long. */
export function syncBroll(broll: Broll, beatsEdited: readonly number[], kept: readonly TimeRange[], window: number, strength: number): Broll {
  if (!broll.clips.length || !beatsEdited.length) return broll
  const clips = broll.clips.map((c) => {
    const a = editedAt(c.start, kept)
    const e = editedAt(c.end, kept)
    let na = snapTime(a, beatsEdited, window, strength)
    let ne = snapTime(e, beatsEdited, window, strength)
    if (ne - na < 0.3) {
      na = a
      ne = e
    }
    if (na === a && ne === e) return c
    return { ...c, start: editedToSourceTime(na, kept), end: na === ne ? c.end : editedToSourceTime(ne, kept) }
  })
  return { ...broll, clips }
}

/** What the caption renderer needs to pulse words on the beat. */
export interface CaptionBeats {
  /** Source-time beats, sorted. */
  times: number[]
  /** 0..1 */
  strength: number
}

/** Everything beat sync changes for one edit, computed once for the preview and the export. */
export interface BeatPlan {
  /** Every beat (edited time) for timeline markers. */
  beats: Beat[]
  /** Source-time positions of `beats` (timeline is drawn in source time). */
  markers: number[]
  /** Beats after the division filter, edited time. */
  grid: number[]
  captions: CaptionBeats | undefined
  window: number
}

export function buildBeatPlan(grid: BeatGrid, b: BeatSync, kept: readonly TimeRange[], editedDuration: number): BeatPlan {
  const beats = editedBeats(grid, b, editedDuration)
  const sel = divideBeats(beats, b.division)
  const markers = sourceBeats(beats, kept)
  const gridT = sel.map((x) => x.t)
  return {
    beats,
    markers,
    grid: gridT,
    captions: b.captions && b.strength > 0 ? { times: sourceBeats(sel, kept), strength: b.strength } : undefined,
    window: snapWindow(grid, b),
  }
}

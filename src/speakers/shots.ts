/**
 * Podcast auto-multicam (pure, worker-safe): speaker turns -> a shot list with a minimum shot
 * length -> the framing for any source time. Shared by the preview and the exporter.
 */
import { focusForCenter } from '../reframe/track'
import type { Reframe } from '../render/frame'

export interface Turn {
  start: number
  end: number
  speaker: string
}

/** Consecutive words by the same speaker, joined across pauses shorter than `bridge` seconds. */
export function speakerTurns(words: readonly { start: number; end: number; speaker?: string }[], bridge = 1.5): Turn[] {
  const out: Turn[] = []
  for (const w of words) {
    if (!w.speaker) continue
    const prev = out[out.length - 1]
    if (prev && prev.speaker === w.speaker && w.start - prev.end <= bridge) prev.end = Math.max(prev.end, w.end)
    else out.push({ start: w.start, end: w.end, speaker: w.speaker })
  }
  return out
}

export interface Shot {
  start: number
  end: number
  /** Who the shot is on (null = wide / nobody yet). */
  speaker: string | null
}

export interface ShotOptions {
  /** Minimum seconds per shot. */
  minShot: number
  /** Cut this many seconds before the new speaker starts talking. */
  lead?: number
  /** Media duration (the last shot runs to here). */
  duration: number
}

/**
 * Shot list covering [0, duration]. A cut to a new speaker happens `lead` s before they start,
 * but never sooner than `minShot` after the previous cut; a turn that ends before it could get
 * its own shot is skipped (the camera stays put through short interjections).
 */
export function buildShots(turns: readonly Turn[], opts: ShotOptions): Shot[] {
  const minShot = Math.max(0.2, opts.minShot)
  const lead = opts.lead ?? 0.15
  const end = Math.max(opts.duration, turns.length ? turns[turns.length - 1].end : 0)
  if (!turns.length || end <= 0) return end > 0 ? [{ start: 0, end, speaker: null }] : []
  const shots: Shot[] = [{ start: 0, end, speaker: turns[0].speaker }]
  for (const turn of turns.slice(1)) {
    const cur = shots[shots.length - 1]
    if (turn.speaker === cur.speaker) continue
    const cut = Math.max(turn.start - lead, cur.start + minShot)
    // Not enough of this turn left to be worth a shot of its own.
    if (cut >= turn.end - Math.min(minShot, 0.6) || cut >= end) continue
    cur.end = cut
    shots.push({ start: cut, end, speaker: turn.speaker })
  }
  // A final shot shorter than minShot folds into the one before it.
  const last = shots[shots.length - 1]
  if (shots.length > 1 && last.end - last.start < minShot) {
    shots.pop()
    shots[shots.length - 1].end = last.end
  }
  return shots.map((s) => ({ ...s, start: round3(s.start), end: round3(s.end) }))
}

const round3 = (x: number) => Math.round(x * 1000) / 1000

/** A resolved shot: which camera and where to look (normalised source coords, null = base framing). */
export interface CamShot {
  start: number
  end: number
  cam: 0 | 1
  focus: { x: number; y: number } | null
  speaker: string | null
}

/** Everything the renderer needs for multicam; structured-clonable (goes into the RenderPlan). */
export interface MulticamPlan {
  shots: CamShot[]
  transition: 'cut' | 'smooth'
  /** Extra zoom on a focused shot. */
  zoom: number
  /** Second camera, when one is used by any shot. */
  camB?: { assetId: string; offset: number; width: number; height: number; duration: number }
}

/** Index of the shot at `t` (binary search; clamps to the first / last shot). */
export function shotIndexAt(shots: readonly CamShot[], t: number): number {
  let lo = 0
  let hi = shots.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (shots[mid].start <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Seconds a smooth transition takes to glide between two framings on the same camera. */
export const SMOOTH_SEC = 0.45

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

export interface MulticamFrame {
  cam: 0 | 1
  reframe: Reframe
}

/**
 * Camera and reframe for source time `t`. In a wide shot the crop centres on the active
 * speaker's face (with a little extra zoom); a smooth transition glides there over SMOOTH_SEC
 * when the previous shot was on the same camera, otherwise it is a hard cut.
 */
export function multicamAt(plan: MulticamPlan, base: Reframe, t: number, srcW: number, srcH: number, outW: number, outH: number, camB?: { width: number; height: number }): MulticamFrame {
  if (!plan.shots.length) return { cam: 0, reframe: base }
  const i = shotIndexAt(plan.shots, t)
  const shot = plan.shots[i]
  const cam: 0 | 1 = shot.cam === 1 && plan.camB && camB ? 1 : 0
  const w = cam === 1 ? camB!.width : srcW
  const h = cam === 1 ? camB!.height : srcH
  const frameFor = (s: CamShot): Reframe => {
    if (!s.focus || base.fit !== 'fill') return base
    const zoom = base.zoom * Math.max(1, plan.zoom)
    const f = focusForCenter(s.focus.x, s.focus.y, w, h, outW, outH, zoom)
    return { ...base, zoom, x: f.x, y: f.y }
  }
  const target = frameFor(shot)
  const prev = i > 0 ? plan.shots[i - 1] : null
  if (plan.transition === 'smooth' && prev && prev.cam === shot.cam && t < shot.start + SMOOTH_SEC) {
    const from = frameFor(prev)
    const k = ease(Math.max(0, Math.min(1, (t - shot.start) / SMOOTH_SEC)))
    return { cam, reframe: { ...target, x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k, zoom: from.zoom + (target.zoom - from.zoom) * k } }
  }
  return { cam, reframe: target }
}

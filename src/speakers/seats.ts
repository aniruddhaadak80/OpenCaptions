/**
 * Face "seats" for wide-shot multicam (pure): where the people sit in the frame, and which
 * speaker is in which seat (matched by correlating each seat's mouth-area motion with when each
 * speaker talks).
 */
import type { FaceSeat } from './types'

export interface SeatSample {
  t: number
  faces: { x: number; y: number; size: number; score: number }[]
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}

/**
 * Cluster face detections by horizontal position into seats (people sit still in a podcast).
 * Seats seen in fewer than `minPresence` of the samples are dropped; at most `maxSeats`, sorted
 * left to right.
 */
export function clusterSeats(samples: readonly SeatSample[], opts: { gap?: number; minPresence?: number; maxSeats?: number; minScore?: number } = {}): FaceSeat[] {
  const gap = opts.gap ?? 0.08
  const minScore = opts.minScore ?? 0.5
  const all = samples.flatMap((s, si) => s.faces.filter((f) => f.score >= minScore).map((f) => ({ ...f, si })))
  if (!all.length || !samples.length) return []
  all.sort((a, b) => a.x - b.x)
  const groups: (typeof all)[] = [[all[0]]]
  for (const f of all.slice(1)) {
    const g = groups[groups.length - 1]
    if (f.x - g[g.length - 1].x <= gap) g.push(f)
    else groups.push([f])
  }
  const seats = groups
    .map((g) => ({ x: median(g.map((f) => f.x)), y: median(g.map((f) => f.y)), size: median(g.map((f) => f.size)), presence: new Set(g.map((f) => f.si)).size / samples.length }))
    .filter((s) => s.presence >= (opts.minPresence ?? 0.2))
    .sort((a, b) => b.presence - a.presence)
    .slice(0, opts.maxSeats ?? 4)
    .sort((a, b) => a.x - b.x)
  return seats.map((s) => ({ x: r4(s.x), y: r4(s.y), size: r4(s.size), presence: r4(s.presence) }))
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4

/** Index of the seat a face belongs to (nearest centre within `reach`), or -1. */
export function seatOf(seats: readonly FaceSeat[], f: { x: number; y: number }, reach = 0.12): number {
  let best = -1
  let bd = reach
  seats.forEach((s, i) => {
    const d = Math.hypot(s.x - f.x, (s.y - f.y) * 0.5)
    if (d < bd) [best, bd] = [i, d]
  })
  return best
}

function pearson(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length)
  if (n < 3) return 0
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i++) {
    ma += a[i] / n
    mb += b[i] / n
  }
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb)
    da += (a[i] - ma) ** 2
    db += (b[i] - mb) ** 2
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0
}

function permutations(n: number, k: number): number[][] {
  const out: number[][] = []
  const rec = (cur: number[]) => {
    if (cur.length === k) return void out.push([...cur])
    for (let i = 0; i < n; i++) if (!cur.includes(i)) rec([...cur, i])
  }
  rec([])
  return out
}

/**
 * Seat for each speaker. `activity[s][i]` is 1 when speaker s talks at sample i; `motion[k][i]` is
 * the mouth-area motion of seat k at sample i. Picks the one-to-one assignment with the highest
 * total correlation; with no usable signal, speakers take seats left to right in order of
 * appearance. Speakers beyond the number of seats get null.
 */
export function assignSeats(activity: readonly (readonly number[])[], motion: readonly (readonly number[])[]): (number | null)[] {
  const S = activity.length
  const K = motion.length
  if (!S) return []
  if (!K) return new Array<number | null>(S).fill(null)
  const fallback = Array.from({ length: S }, (_, s) => (s < K ? s : null))
  const C = activity.map((a) => motion.map((m) => pearson(a, m)))
  const k = Math.min(S, K)
  // Brute force is fine for podcasts (<= 4 seats); larger cases fall back to greedy.
  let best: number[] | null = null
  let bestScore = -Infinity
  if (K <= 6) {
    const speakers = Array.from({ length: k }, (_, s) => s)
    for (const perm of permutations(K, k)) {
      const score = speakers.reduce((sum, s) => sum + C[s][perm[s]], 0)
      if (score > bestScore) [bestScore, best] = [score, perm]
    }
  }
  if (!best || bestScore < 0.05 * k) return fallback
  return Array.from({ length: S }, (_, s) => (s < k ? best![s] : null))
}

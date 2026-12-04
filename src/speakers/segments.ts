/** Speaker timelines: frame labels -> segments -> word labels (pure). */

/** One stretch of speech by one speaker (seconds, source time). `speaker` is a 0-based index. */
export interface SpeakerSegment {
  start: number
  end: number
  speaker: number
}

/** Mode filter over `radius` slots each side; null (silence) slots stay null. */
export function smoothLabels(labels: readonly (number | null)[], radius = 1): (number | null)[] {
  if (radius <= 0) return [...labels]
  return labels.map((l, i) => {
    if (l == null) return null
    const votes = new Map<number, number>()
    for (let k = Math.max(0, i - radius); k <= Math.min(labels.length - 1, i + radius); k++) {
      const v = labels[k]
      if (v != null) votes.set(v, (votes.get(v) ?? 0) + (k === i ? 1.5 : 1))
    }
    let best = l
    let bv = -1
    for (const [k, v] of votes) if (v > bv) [best, bv] = [k, v]
    return best
  })
}

/**
 * Turn per-slot labels into segments. Slot i covers [offset + i*hop, offset + (i+1)*hop).
 * Gaps of silence shorter than `bridge` seconds between two slots of the same speaker are filled,
 * and segments shorter than `minDur` are dropped.
 */
export function labelsToSegments(labels: readonly (number | null)[], hop: number, opts: { offset?: number; bridge?: number; minDur?: number } = {}): SpeakerSegment[] {
  const offset = opts.offset ?? 0
  const bridge = opts.bridge ?? 0.3
  const minDur = opts.minDur ?? 0
  const out: SpeakerSegment[] = []
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]
    if (l == null) continue
    const start = offset + i * hop
    const end = start + hop
    const prev = out[out.length - 1]
    if (prev && prev.speaker === l && start - prev.end <= bridge + 1e-9) prev.end = end
    else out.push({ start, end, speaker: l })
  }
  return out.filter((s) => s.end - s.start >= minDur).map((s) => ({ start: round3(s.start), end: round3(s.end), speaker: s.speaker }))
}

const round3 = (x: number) => Math.round(x * 1000) / 1000

/**
 * Speaker index for each word: the speaker overlapping most of it, else the nearest segment
 * within `reach` seconds, else the previous word's speaker (null when nothing is known).
 */
export function assignWords(words: readonly { start: number; end: number }[], segments: readonly SpeakerSegment[], reach = 1.5): (number | null)[] {
  const segs = [...segments].sort((a, b) => a.start - b.start)
  const out: (number | null)[] = []
  let lo = 0
  for (const w of words) {
    while (lo < segs.length && segs[lo].end < w.start - reach) lo++
    const overlap = new Map<number, number>()
    let nearest: number | null = null
    let nd = Infinity
    for (let i = lo; i < segs.length && segs[i].start <= w.end + reach; i++) {
      const s = segs[i]
      const o = Math.min(w.end, s.end) - Math.max(w.start, s.start)
      if (o > 0) overlap.set(s.speaker, (overlap.get(s.speaker) ?? 0) + o)
      const d = o > 0 ? 0 : Math.min(Math.abs(s.start - w.end), Math.abs(w.start - s.end))
      if (d < nd) [nearest, nd] = [s.speaker, d]
    }
    let best: number | null = null
    let bo = 0
    for (const [k, v] of overlap) if (v > bo) [best, bo] = [k, v]
    if (best == null && nd <= reach) best = nearest
    if (best == null) best = out.length ? out[out.length - 1] : null
    out.push(best)
  }
  // Leading words with no speaker take the first known one.
  const first = out.find((x) => x != null) ?? null
  for (let i = 0; i < out.length && out[i] == null; i++) out[i] = first
  return out
}

/**
 * One-word "islands" between two words of the same other speaker are almost always boundary
 * jitter; give them to their neighbours.
 */
export function cleanIslands(labels: (number | null)[], words: readonly { start: number; end: number }[], maxDur = 0.6): (number | null)[] {
  const out = [...labels]
  for (let i = 1; i < out.length - 1; i++) {
    if (out[i - 1] != null && out[i - 1] === out[i + 1] && out[i] !== out[i - 1] && words[i].end - words[i].start <= maxDur) out[i] = out[i - 1]
  }
  return out
}

/** Seconds of speech per speaker index. */
export function talkTime(segments: readonly SpeakerSegment[]): Map<number, number> {
  const m = new Map<number, number>()
  for (const s of segments) m.set(s.speaker, (m.get(s.speaker) ?? 0) + (s.end - s.start))
  return m
}

/** Renumber segment speakers 0..k-1 in order of first appearance. */
export function relabelSegments(segments: readonly SpeakerSegment[]): SpeakerSegment[] {
  const map = new Map<number, number>()
  return [...segments]
    .sort((a, b) => a.start - b.start)
    .map((s) => {
      let v = map.get(s.speaker)
      if (v === undefined) map.set(s.speaker, (v = map.size))
      return { ...s, speaker: v }
    })
}

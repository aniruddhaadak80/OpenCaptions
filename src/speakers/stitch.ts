/**
 * Pure parts of the neural diarization pipeline (no onnxruntime here, so they are unit-tested):
 * powerset decoding of pyannote segmentation-3.0 logits, and stitching overlapping local windows
 * into one global speaker timeline once local speakers have been clustered.
 */

/**
 * pyannote segmentation-3.0 "powerset" classes: which of the 3 local speakers each class means.
 * 0 = nobody, 1..3 = one speaker, 4..6 = two at once.
 */
export const POWERSET: readonly (readonly number[])[] = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]]

/** Per-frame active local speakers (bit mask, bit k = local speaker k) from [frames x 7] logits. */
export function decodePowerset(logits: ArrayLike<number>, frames: number, classes = 7): Uint8Array {
  const out = new Uint8Array(frames)
  for (let f = 0; f < frames; f++) {
    let best = 0
    let bv = -Infinity
    for (let c = 0; c < classes; c++) {
      const v = logits[f * classes + c]
      if (v > bv) [bv, best] = [v, c]
    }
    let mask = 0
    for (const k of POWERSET[best] ?? []) mask |= 1 << k
    out[f] = mask
  }
  return out
}

/** Frames where local speaker `k` speaks alone. */
export function soloFrames(mask: Uint8Array, k: number): number[] {
  const bit = 1 << k
  const out: number[] = []
  for (let f = 0; f < mask.length; f++) if (mask[f] === bit) out.push(f)
  return out
}

/** One analysed window: where it starts (seconds) and its per-frame local activity. */
export interface LocalWindow {
  start: number
  mask: Uint8Array
}

/**
 * Global frame labels from local windows. `globalOf(w, k)` maps local speaker k of window w to a
 * global speaker (or -1 when unknown). Overlapping windows vote; each frame takes the speaker with
 * the most votes (null when nobody speaks). Returns labels on a `frameSec` grid from 0.
 */
export function stitchWindows(windows: readonly LocalWindow[], frameSec: number, duration: number, globalOf: (w: number, k: number) => number): (number | null)[] {
  const n = Math.max(0, Math.ceil(duration / frameSec))
  const votes: Map<number, number>[] = Array.from({ length: n }, () => new Map())
  const coverage = new Uint16Array(n)
  const silent = new Uint16Array(n)
  windows.forEach((w, wi) => {
    const off = Math.round(w.start / frameSec)
    for (let f = 0; f < w.mask.length; f++) {
      const g = off + f
      if (g < 0 || g >= n) continue
      coverage[g]++
      const m = w.mask[f]
      if (!m) {
        silent[g]++
        continue
      }
      for (let k = 0; k < 3; k++) {
        if (!(m & (1 << k))) continue
        const s = globalOf(wi, k)
        if (s < 0) continue
        votes[g].set(s, (votes[g].get(s) ?? 0) + 1)
      }
    }
  })
  return votes.map((v, g) => {
    if (!v.size) return null
    let best = -1
    let bv = 0
    let total = 0
    for (const [k, c] of v) {
      total += c
      if (c > bv) [best, bv] = [k, c]
    }
    // Mostly silent across the windows that saw this frame: treat as silence.
    if (silent[g] > total) return null
    return coverage[g] ? best : null
  })
}

/** Window start times covering [0, duration] with `win`-second windows every `step` seconds. */
export function windowStarts(duration: number, win: number, step: number): number[] {
  if (duration <= win) return [0]
  const out: number[] = []
  for (let s = 0; s + win < duration; s += step) out.push(Math.round(s * 1000) / 1000)
  out.push(Math.round((duration - win) * 1000) / 1000)
  return out
}

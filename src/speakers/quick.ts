/**
 * "Quick" diarization: no model download. MFCC statistics over short sliding windows, energy
 * voice-activity detection and agglomerative clustering with an automatic speaker count
 * (silhouette). Good for two or three clearly different voices on clean audio; the neural engine
 * (pyannote segmentation + WeSpeaker embeddings) handles harder cases.
 */
import { autoCluster, clusterEmbeddings, cosineDistance, l2normalize, relabel } from './cluster'
import { mfccFrames, quantile } from './dsp'
import { labelsToSegments, smoothLabels, type SpeakerSegment } from './segments'

export interface DiarizeOptions {
  /** Known number of speakers (0 / undefined = automatic). */
  numSpeakers?: number
  /** Upper bound for the automatic count (default 6). */
  maxSpeakers?: number
  onProgress?: (stage: string, progress: number) => void
}

export interface DiarizeResult {
  segments: SpeakerSegment[]
  /** Number of distinct speakers found. */
  speakers: number
}

/** Frame-level voice activity from log energy (adaptive to the recording level). */
export function energyVad(energy: Float32Array): Uint8Array {
  const floor = quantile(energy, 0.1)
  const peak = quantile(energy, 0.98)
  // 10 dB over the noise floor, but never above 10 dB under the loud parts (speech with few pauses).
  const thr = Math.max(Math.min(floor + 10, peak - 10), peak - 32, -65)
  const out = new Uint8Array(energy.length)
  for (let i = 0; i < energy.length; i++) out[i] = energy[i] > thr ? 1 : 0
  return out
}

/** Standardise each dimension across all windows (z-score); also returns the transform. */
export function standardizeWith(vecs: Float32Array[]): { z: Float32Array[]; norm: (v: Float32Array) => Float32Array } {
  if (!vecs.length) return { z: vecs, norm: (v) => v }
  const d = vecs[0].length
  const mean = new Float64Array(d)
  const sd = new Float64Array(d)
  for (const v of vecs) for (let k = 0; k < d; k++) mean[k] += v[k] / vecs.length
  for (const v of vecs) for (let k = 0; k < d; k++) sd[k] += (v[k] - mean[k]) ** 2 / vecs.length
  for (let k = 0; k < d; k++) sd[k] = Math.sqrt(sd[k]) || 1
  const norm = (v: Float32Array) => Float32Array.from(v, (x, k) => (x - mean[k]) / sd[k])
  return { z: vecs.map(norm), norm }
}

export function quickDiarize(samples: Float32Array, sampleRate: number, opts: DiarizeOptions = {}): DiarizeResult {
  const progress = opts.onProgress ?? (() => undefined)
  const feats = mfccFrames(samples, sampleRate, { onProgress: (p) => progress('features', p * 0.8) })
  const frames = feats.mfcc.length
  if (!frames) return { segments: [], speakers: 0 }
  const vad = energyVad(feats.energy)
  const dur = frames * feats.hop
  // Window 1.2 s, hop 0.3 s (coarser on long files to bound the clustering cost).
  const hopSec = Math.max(0.3, dur / 3000)
  const hop = Math.max(1, Math.round(hopSec / feats.hop))
  const win = Math.max(hop, Math.round(1.2 / feats.hop))
  const dim = feats.mfcc[0].length
  /** Mean MFCC over the voiced frames of [s, e), or null when under 40 % is voiced. */
  const meanOf = (s: number, e: number): { v: Float32Array; n: number } | null => {
    const a = Math.max(0, s)
    const b = Math.min(frames, e)
    let n = 0
    const sum = new Float64Array(dim)
    for (let f = a; f < b; f++) {
      if (!vad[f]) continue
      n++
      const v = feats.mfcc[f]
      for (let k = 0; k < dim; k++) sum[k] += v[k]
    }
    if (b <= a || n < (b - a) * 0.4) return null
    return { v: Float32Array.from(sum, (x) => x / n), n }
  }
  const embs: Float32Array[] = []
  const weights: number[] = []
  for (let s = 0; s + Math.min(win, frames) <= frames; s += hop) {
    const m = meanOf(s, s + win)
    if (!m) continue
    embs.push(m.v)
    weights.push(m.n)
  }
  progress('cluster', 0.85)
  if (!embs.length) return { segments: [], speakers: 0 }
  const { z, norm } = standardizeWith(embs)
  const rawLabels = opts.numSpeakers && opts.numSpeakers > 0
    ? clusterEmbeddings(z, { numSpeakers: opts.numSpeakers, weights })
    : autoCluster(z, { maxSpeakers: opts.maxSpeakers ?? 6, weights }).labels

  const labels = mergeClose(rawLabels, embs, weights, feats.mfcc, vad, opts.numSpeakers)

  // Re-segment: each hop-sized slot goes to the nearest speaker centroid, judged on a short
  // (0.6 s) window around it, so turn changes land within a slot or two instead of a window.
  const k = Math.max(...labels) + 1
  const cents = Array.from({ length: k }, () => new Float64Array(dim))
  const cw = new Float64Array(k)
  z.forEach((v, i) => {
    for (let d = 0; d < dim; d++) cents[labels[i]][d] += v[d] * weights[i]
    cw[labels[i]] += weights[i]
  })
  const centroids = cents.map((c, i) => l2normalize(c.map((x) => x / Math.max(1e-9, cw[i]))))
  const slots = Math.ceil(frames / hop)
  const half = Math.round(0.3 / feats.hop)
  const slotLabels: (number | null)[] = Array.from({ length: slots }, (_, j) => {
    const c = j * hop + hop / 2
    const m = meanOf(Math.round(c - half), Math.round(c + half))
    if (!m) return null
    const v = l2normalize(norm(m.v))
    let best = 0
    let bd = Infinity
    centroids.forEach((ct, i) => {
      const d = cosineDistance(v, ct)
      if (d < bd) [best, bd] = [i, d]
    })
    return best
  })
  const segments = labelsToSegments(smoothLabels(slotLabels, 2), hop * feats.hop, { bridge: 0.6, minDur: 0.3 })
  progress('cluster', 1)
  return { segments, speakers: new Set(segments.map((s) => s.speaker)).size }
}

/** Minimum separation (centroid distance in units of frame-level spread) between two voices. */
export const MIN_SEPARATION = 0.4

/**
 * Standardising the window means makes any recording look spread out, so one voice can split in
 * two. Measure each pair of clusters against the natural frame-to-frame spread of the MFCCs and
 * merge pairs that are closer than MIN_SEPARATION (skipped when the speaker count is fixed).
 */
export function mergeClose(labels: number[], embs: readonly Float32Array[], weights: readonly number[], frames: readonly Float32Array[], vad: Uint8Array, fixed?: number): number[] {
  if (fixed && fixed > 0) return labels
  const dim = embs[0]?.length ?? 0
  const mean = new Float64Array(dim)
  const sq = new Float64Array(dim)
  let n = 0
  frames.forEach((v, f) => {
    if (!vad[f]) return
    n++
    for (let k = 0; k < dim; k++) {
      mean[k] += v[k]
      sq[k] += v[k] * v[k]
    }
  })
  if (!n) return labels
  const sd = Array.from(mean, (m, k) => Math.sqrt(Math.max(1e-9, sq[k] / n - (m / n) ** 2)))
  let cur = [...labels]
  for (;;) {
    const ids = [...new Set(cur)]
    if (ids.length < 2) break
    const cents = new Map<number, Float64Array>()
    const ws = new Map<number, number>()
    cur.forEach((l, i) => {
      const c = cents.get(l) ?? new Float64Array(dim)
      for (let k = 0; k < dim; k++) c[k] += embs[i][k] * weights[i]
      cents.set(l, c)
      ws.set(l, (ws.get(l) ?? 0) + weights[i])
    })
    for (const [l, c] of cents) for (let k = 0; k < dim; k++) c[k] /= ws.get(l)!
    let best: [number, number] | null = null
    let bd = Infinity
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const a = cents.get(ids[i])!
        const b = cents.get(ids[j])!
        let d = 0
        for (let k = 0; k < dim; k++) d += ((a[k] - b[k]) / sd[k]) ** 2
        d = Math.sqrt(d / dim)
        if (d < bd) [bd, best] = [d, [ids[i], ids[j]]]
      }
    if (!best || bd >= MIN_SEPARATION) break
    const [keep, drop] = best
    cur = cur.map((l) => (l === drop ? keep : l))
  }
  return relabel(cur)
}

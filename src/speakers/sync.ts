/**
 * Sync a second camera to the main video by audio cross-correlation (pure, worker-safe).
 *
 * Both tracks are reduced to a speech-energy envelope (log RMS, mean removed) at 100 Hz, the
 * best lag is found with an FFT cross-correlation, then refined to 1 ms on a short excerpt.
 * Convention: camera-B time = main time + offset.
 */
import { fft, nextPow2 } from './dsp'

/** Zero-mean, unit-variance log-RMS envelope with `rate` values per second. */
export function energyEnvelope(samples: Float32Array, sampleRate: number, rate = 100): Float32Array {
  const hop = Math.max(1, Math.round(sampleRate / rate))
  const n = Math.floor(samples.length / hop)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let e = 0
    const o = i * hop
    for (let k = 0; k < hop; k++) e += samples[o + k] * samples[o + k]
    out[i] = Math.log(e / hop + 1e-8)
  }
  return normalize(out)
}

function normalize(x: Float32Array): Float32Array {
  if (!x.length) return x
  let m = 0
  for (const v of x) m += v
  m /= x.length
  let s = 0
  for (const v of x) s += (v - m) ** 2
  const sd = Math.sqrt(s / x.length) || 1
  return x.map((v) => (v - m) / sd)
}

/**
 * Lag L (in samples) maximising the normalised cross-correlation of a[t] and b[t + L] within
 * ±maxLag: the Pearson correlation over just the overlapping part, so neither short overlaps
 * nor a leading silence on one track can win by accident (raw sums divided by the overlap
 * length favour a few seconds of matching rhythm over the true, long alignment). Sums of
 * products come from one FFT; per-lag means and variances from prefix sums, so it stays
 * O(n log n). Returns the lag, its correlation and the best correlation at least 0.5 s away.
 */
export function crossCorrelate(a: Float32Array, b: Float32Array, maxLag: number): { lag: number; peak: number; second: number } {
  const n = nextPow2(a.length + b.length)
  const ar = new Float64Array(n)
  const ai = new Float64Array(n)
  const br = new Float64Array(n)
  const bi = new Float64Array(n)
  ar.set(a)
  br.set(b)
  fft(ar, ai)
  fft(br, bi)
  // conj(A) * B -> correlation r[L] = sum a[t] b[t+L].
  for (let k = 0; k < n; k++) {
    const re = ar[k] * br[k] + ai[k] * bi[k]
    const im = ar[k] * bi[k] - ai[k] * br[k]
    ar[k] = re
    ai[k] = im
  }
  fft(ar, ai, true)
  const prefix = (x: Float32Array) => {
    const s = new Float64Array(x.length + 1)
    const q = new Float64Array(x.length + 1)
    for (let i = 0; i < x.length; i++) {
      s[i + 1] = s[i] + x[i]
      q[i + 1] = q[i] + x[i] * x[i]
    }
    return { s, q }
  }
  const pa = prefix(a)
  const pb = prefix(b)
  const lim = Math.min(maxLag, n / 2 - 1)
  const minOverlap = Math.max(10, Math.min(a.length, b.length) * 0.2)
  let lag = 0
  let peak = -Infinity
  const scores: { lag: number; v: number }[] = []
  for (let L = -lim; L <= lim; L++) {
    // Overlap: t in [t0, t1) of a, matched with b[t + L].
    const t0 = Math.max(0, -L)
    const t1 = Math.min(a.length, b.length - L)
    const m = t1 - t0
    if (m < minOverlap) continue
    const sa = pa.s[t1] - pa.s[t0]
    const sb = pb.s[t1 + L] - pb.s[t0 + L]
    const va = pa.q[t1] - pa.q[t0] - (sa * sa) / m
    const vb = pb.q[t1 + L] - pb.q[t0 + L] - (sb * sb) / m
    if (va <= 1e-9 || vb <= 1e-9) continue
    const r = (ar[(L + n) % n] - (sa * sb) / m) / Math.sqrt(va * vb)
    scores.push({ lag: L, v: r })
    if (r > peak) [peak, lag] = [r, L]
  }
  if (!Number.isFinite(peak)) return { lag: 0, peak: 0, second: 0 }
  // Second-best peak at least 0.5 s (50 samples at 100 Hz) away, for the confidence estimate.
  let second = -Infinity
  for (const s of scores) if (Math.abs(s.lag - lag) > 50 && s.v > second) second = s.v
  return { lag, peak, second: Number.isFinite(second) ? second : 0 }
}

/** Direct correlation of a[t] with b[t + L] over a window, for sub-frame refinement. */
function directScore(a: Float32Array, b: Float32Array, lag: number, from: number, len: number): number {
  let s = 0
  let n = 0
  for (let t = from; t < from + len; t++) {
    const j = t + lag
    if (t < 0 || t >= a.length || j < 0 || j >= b.length) continue
    s += a[t] * b[j]
    n++
  }
  return n ? s / n : -Infinity
}

export interface SyncResult {
  /** Camera-B time = main time + offset (seconds). */
  offset: number
  /** 0..1: how clearly the best alignment beats the next best. */
  confidence: number
}

/**
 * Find the offset between two recordings of the same audio. Both inputs are mono at
 * `sampleRate`. `maxOffset` bounds the search (seconds).
 */
export function findOffset(main: Float32Array, camB: Float32Array, sampleRate: number, maxOffset = 120): SyncResult {
  const coarseRate = 100
  const ea = energyEnvelope(main, sampleRate, coarseRate)
  const eb = energyEnvelope(camB, sampleRate, coarseRate)
  if (ea.length < 20 || eb.length < 20) return { offset: 0, confidence: 0 }
  const { lag, peak, second } = crossCorrelate(ea, eb, Math.round(maxOffset * coarseRate))
  // Refine at 1 kHz around the coarse lag (±15 ms), on up to 30 s of the overlap.
  const fineRate = 1000
  const fa = energyEnvelope(main, sampleRate, fineRate)
  const fb = energyEnvelope(camB, sampleRate, fineRate)
  const k = fineRate / coarseRate
  const center = lag * k
  const from = Math.max(0, -center)
  const len = Math.min(30 * fineRate, Math.max(0, Math.min(fa.length, fb.length - center) - from))
  let bestLag = center
  let best = -Infinity
  if (len > fineRate) {
    for (let L = center - 15; L <= center + 15; L++) {
      const s = directScore(fa, fb, L, from, len)
      if (s > best) [best, bestLag] = [s, L]
    }
  }
  // Share of the remaining headroom (1 - second best) the best alignment wins: close to 1 when
  // one lag clearly fits, close to 0 when another lag fits about as well (unrelated audio).
  const rest = 1 - Math.max(0, second)
  const sharp = peak > 0 && rest > 1e-6 ? Math.max(0, Math.min(1, (peak - Math.max(0, second)) / rest)) : peak > 0 ? 1 : 0
  return { offset: Math.round((bestLag / fineRate) * 1000) / 1000, confidence: Math.round(sharp * Math.min(1, peak) * 100) / 100 }
}

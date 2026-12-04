/**
 * WSOLA time-stretch (waveform-similarity overlap-add): changes duration without changing
 * pitch, so a dubbed line can be sped up or slowed down to fit where the original was spoken.
 * Pure and worker-safe.
 */

export interface StretchOptions {
  /** Analysis window, seconds (≈ 2–3 pitch periods of speech). */
  frame?: number
  /** Search range for the best-matching segment, seconds. */
  tolerance?: number
}

/** Hann window of length n. */
function hann(n: number): Float32Array {
  const w = new Float32Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1 || 1))
  return w
}

/**
 * Stretch `x` by `rate` (>1 = faster/shorter, <1 = slower/longer). Output length is
 * round(x.length / rate). Rates within 1 ± 0.005 return a copy.
 */
export function timeStretch(x: Float32Array, sampleRate: number, rate: number, o: StretchOptions = {}): Float32Array {
  if (!(rate > 0) || !Number.isFinite(rate)) throw new RangeError('rate must be a positive number')
  const outLen = Math.max(0, Math.round(x.length / rate))
  if (Math.abs(rate - 1) < 0.005 || x.length < 64) {
    const out = new Float32Array(outLen)
    out.set(x.subarray(0, Math.min(outLen, x.length)))
    return out
  }
  const N = Math.max(32, Math.round((o.frame ?? 0.03) * sampleRate) & ~1)
  const H = N >> 1
  const tol = Math.max(1, Math.round((o.tolerance ?? 0.01) * sampleRate))
  const win = hann(N)
  const out = new Float32Array(outLen + N)
  const norm = new Float32Array(outLen + N)
  // `prev` = where the natural continuation of the last copied frame starts in the input.
  let prev = 0
  for (let k = 0; k * H < outLen; k++) {
    const outPos = k * H
    const nominal = Math.round(outPos * rate)
    let best = Math.min(Math.max(0, nominal), Math.max(0, x.length - N))
    if (k > 0) {
      // Pick the offset near `nominal` whose start best matches the continuation of the previous frame.
      let bestScore = -Infinity
      const lo = Math.max(0, nominal - tol)
      const hi = Math.min(x.length - N, nominal + tol)
      for (let c = lo; c <= hi; c++) {
        let s = 0
        for (let i = 0; i < H; i += 2) {
          const a = prev + i < x.length ? x[prev + i] : 0
          s += a * x[c + i]
        }
        if (s > bestScore) {
          bestScore = s
          best = c
        }
      }
    }
    for (let i = 0; i < N; i++) {
      const v = best + i < x.length ? x[best + i] : 0
      out[outPos + i] += v * win[i]
      norm[outPos + i] += win[i]
    }
    prev = best + H
  }
  const res = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) res[i] = norm[i] > 1e-3 ? out[i] / norm[i] : out[i]
  return res
}

export interface FitOptions {
  /** Fastest allowed speed-up (beyond it the line is cut with a fade). */
  maxRate?: number
  /** Slowest allowed slow-down (shorter lines are padded with silence instead). */
  minRate?: number
}

export const MAX_RATE = 1.6
export const MIN_RATE = 0.8

/** The speed factor used to fit a clip of `clipSec` into `slotSec`. */
export function fitRate(clipSec: number, slotSec: number, o: FitOptions = {}): number {
  if (!(clipSec > 0) || !(slotSec > 0)) return 1
  const r = clipSec / slotSec
  return Math.min(o.maxRate ?? MAX_RATE, Math.max(o.minRate ?? MIN_RATE, r))
}

/**
 * Fit a clip into exactly `slotLen` samples: time-stretch within the allowed range, then pad
 * with silence or trim with a 20 ms fade-out.
 */
export function fitClip(clip: Float32Array, sampleRate: number, slotLen: number, o: FitOptions = {}): { data: Float32Array; rate: number; trimmed: boolean } {
  const out = new Float32Array(Math.max(0, slotLen))
  if (!clip.length || slotLen <= 0) return { data: out, rate: 1, trimmed: false }
  const rate = fitRate(clip.length, slotLen, o)
  const st = timeStretch(clip, sampleRate, rate)
  const n = Math.min(st.length, out.length)
  out.set(st.subarray(0, n))
  const trimmed = st.length > out.length
  if (trimmed) {
    const f = Math.min(n, Math.round(0.02 * sampleRate))
    for (let i = 0; i < f; i++) out[n - 1 - i] *= i / f
  }
  return { data: out, rate, trimmed }
}

/** Linear-interpolation resampler (speech clips only; the export mixes at the source rate). */
export function resampleLinear(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to || !x.length) return x
  const n = Math.max(1, Math.round((x.length * to) / from))
  const out = new Float32Array(n)
  const step = from / to
  for (let i = 0; i < n; i++) {
    const p = i * step
    const a = Math.floor(p)
    const f = p - a
    const s0 = x[Math.min(a, x.length - 1)]
    const s1 = x[Math.min(a + 1, x.length - 1)]
    out[i] = s0 + (s1 - s0) * f
  }
  return out
}

/** Trim leading/trailing near-silence (TTS models pad their output). */
export function trimSilence(x: Float32Array, sampleRate: number, threshold = 0.01): Float32Array {
  let a = 0
  let b = x.length
  while (a < b && Math.abs(x[a]) < threshold) a++
  while (b > a && Math.abs(x[b - 1]) < threshold) b--
  const pad = Math.round(0.02 * sampleRate)
  return x.subarray(Math.max(0, a - pad), Math.min(x.length, b + pad))
}

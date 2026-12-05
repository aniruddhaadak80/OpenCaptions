/**
 * On-device beat detection (pure, worker-safe, no dependencies, MIT like the rest of the app).
 *
 * 1. Spectral-flux onset envelope: log-magnitude STFT, half-wave rectified frame-to-frame rise,
 *    with a separate low band (kick drum) envelope for downbeats.
 * 2. Tempo: autocorrelation of the envelope over 60..200 BPM with a broad log-tempo prior, then a
 *    fine period search that folds the envelope at each candidate period (phase histogram).
 * 3. Phase: the peak of the folded profile at the winning period; downbeat = the strongest of the
 *    four beat positions in the low band.
 *
 * Music made for short-form video is almost always on a fixed grid, so the result is a constant
 * tempo grid (`phase + k * period`) plus the raw onset list for display.
 */

export interface BeatGrid {
  /** Tempo in beats per minute. */
  bpm: number
  /** Seconds per beat (60 / bpm). */
  period: number
  /** Time of the first beat at or after 0, seconds. */
  phase: number
  /** Index (0..3) of the first bar's downbeat among the grid beats. */
  downbeat: number
  /** Length of the analysed audio in seconds (one loop of the music). */
  duration: number
  /** 0..1, how clearly the audio follows the grid. */
  confidence: number
  /** Detected onsets (seconds), strongest musical events, capped. */
  onsets: number[]
  /** Which music source this grid belongs to (set by the caller). */
  key: string
}

export interface DetectOptions {
  minBpm?: number
  maxBpm?: number
  /** Only analyse this many seconds (tempo is stable; keeps long tracks fast). */
  maxSeconds?: number
}

const TARGET_SR = 11025
const FRAME = 512
const HOP = 128

/** In-place iterative radix-2 FFT (re, im of length n = power of two). */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < half; k++) {
        const a = i + k
        const b = a + half
        const xr = re[b] * cr - im[b] * ci
        const xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
}

/** Box-filter decimation by an integer factor to roughly 11 kHz. */
function decimate(x: Float32Array, sampleRate: number, maxSeconds: number): { data: Float32Array; sr: number } {
  const factor = Math.max(1, Math.floor(sampleRate / TARGET_SR))
  const sr = sampleRate / factor
  const n = Math.min(Math.floor(x.length / factor), Math.floor(maxSeconds * sr))
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    const o = i * factor
    for (let k = 0; k < factor; k++) s += x[o + k]
    out[i] = s / factor
  }
  return { data: out, sr }
}

export interface OnsetEnvelope {
  /** Full-band spectral flux per frame (detrended, >= 0, max 1). */
  env: Float32Array
  /** Low band (< 180 Hz) flux per frame (>= 0). */
  low: Float32Array
  /** Frames per second. */
  fps: number
  /** Time of frame 0's onset, seconds. */
  t0: number
}

/** Spectral-flux onset envelope of a mono signal. */
export function onsetEnvelope(samples: Float32Array, sampleRate: number, maxSeconds = 90): OnsetEnvelope {
  const { data, sr } = decimate(samples, sampleRate, maxSeconds)
  const frames = Math.max(0, Math.floor((data.length - FRAME) / HOP) + 1)
  const bins = FRAME / 2
  const lowBins = Math.max(2, Math.round((180 / sr) * FRAME))
  const win = new Float32Array(FRAME)
  for (let i = 0; i < FRAME; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1))
  const re = new Float32Array(FRAME)
  const im = new Float32Array(FRAME)
  let prev = new Float32Array(bins)
  let cur = new Float32Array(bins)
  const raw = new Float32Array(frames)
  const low = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    const o = f * HOP
    for (let i = 0; i < FRAME; i++) {
      re[i] = data[o + i] * win[i]
      im[i] = 0
    }
    fft(re, im)
    let flux = 0
    let lf = 0
    for (let k = 1; k < bins; k++) {
      const m = Math.log1p(100 * Math.hypot(re[k], im[k]))
      cur[k] = m
      const d = m - prev[k]
      if (d > 0) {
        flux += d
        if (k < lowBins) lf += d
      }
    }
    raw[f] = f === 0 ? 0 : flux
    low[f] = f === 0 ? 0 : lf
    const t = prev
    prev = cur
    cur = t
  }
  const fps = sr / HOP
  // Detrend with a ~0.3 s moving average so sustained loudness changes don't read as onsets.
  const env = new Float32Array(frames)
  const half = Math.max(1, Math.round(0.15 * fps))
  let acc = 0
  let lo = 0
  let hi = -1
  let max = 0
  for (let i = 0; i < frames; i++) {
    while (hi < Math.min(frames - 1, i + half)) acc += raw[++hi]
    while (lo < i - half) acc -= raw[lo++]
    const v = raw[i] - acc / (hi - lo + 1)
    env[i] = v > 0 ? v : 0
    if (env[i] > max) max = env[i]
  }
  if (max > 0) for (let i = 0; i < frames; i++) env[i] /= max
  // The flux of a frame peaks once the attack is well inside the window.
  // Calibrated on synthetic clicks: the flux peak lands ~0.72 frames after the attack starts.
  return { env, low, fps, t0: (FRAME * 0.72) / sr }
}

/** Linear interpolation of an envelope at fractional frame `x`. */
function at(env: Float32Array, x: number): number {
  const i = Math.floor(x)
  if (i < 0 || i + 1 >= env.length) return i >= 0 && i < env.length ? env[i] : 0
  const f = x - i
  return env[i] * (1 - f) + env[i + 1] * f
}

/** Fold the envelope at `period` frames into `bins` phase bins; returns the profile. */
function fold(env: Float32Array, period: number, bins: number): Float32Array {
  const prof = new Float32Array(bins)
  for (let i = 0; i < env.length; i++) {
    const v = env[i]
    if (!v) continue
    const ph = (i % period) / period
    const b = ph * bins
    const b0 = Math.floor(b) % bins
    const fr = b - Math.floor(b)
    prof[b0] += v * (1 - fr)
    prof[(b0 + 1) % bins] += v * fr
  }
  return prof
}

/** Peak of a circular profile after a small smoothing, with its sub-bin position. */
function peakOf(prof: Float32Array): { value: number; pos: number; mean: number } {
  const n = prof.length
  const sm = new Float32Array(n)
  for (let i = 0; i < n; i++) sm[i] = 0.25 * prof[(i - 1 + n) % n] + 0.5 * prof[i] + 0.25 * prof[(i + 1) % n]
  let best = 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    sum += sm[i]
    if (sm[i] > sm[best]) best = i
  }
  const a = sm[(best - 1 + n) % n]
  const b = sm[best]
  const c = sm[(best + 1) % n]
  const den = a - 2 * b + c
  const off = den < 0 ? (0.5 * (a - c)) / den : 0
  return { value: b, pos: (best + Math.max(-0.5, Math.min(0.5, off)) + n) % n, mean: sum / n }
}

/** Detected onset times (local maxima above an adaptive threshold, >= 60 ms apart). */
export function pickOnsets(o: OnsetEnvelope, limit = 1500): number[] {
  const { env, fps, t0 } = o
  const out: number[] = []
  const w = Math.max(2, Math.round(0.1 * fps))
  const gap = Math.round(0.06 * fps)
  let last = -Infinity
  for (let i = 1; i < env.length - 1 && out.length < limit; i++) {
    const v = env[i]
    if (v < 0.12 || v < env[i - 1] || v < env[i + 1]) continue
    let m = 0
    let c = 0
    for (let k = Math.max(0, i - w); k <= Math.min(env.length - 1, i + w); k++) {
      m += env[k]
      c++
    }
    if (v < (m / c) * 1.5 + 0.05) continue
    if (i - last < gap) continue
    out.push(Math.round((t0 + i / fps) * 1000) / 1000)
    last = i
  }
  return out
}

/** Analyse a mono signal; null when it has no rhythmic content (silence, a drone). */
export function detectBeats(samples: Float32Array, sampleRate: number, opts: DetectOptions = {}): Omit<BeatGrid, 'key'> | null {
  const minBpm = opts.minBpm ?? 60
  const maxBpm = opts.maxBpm ?? 200
  const duration = samples.length / sampleRate
  if (!samples.length || !(sampleRate > 0) || duration < 1.5) return null
  const o = onsetEnvelope(samples, sampleRate, opts.maxSeconds ?? 90)
  const { env, low, fps, t0 } = o
  const n = env.length
  let energy = 0
  for (let i = 0; i < n; i++) energy += env[i]
  if (energy <= 1e-6) return null

  // ── coarse tempo: autocorrelation with a log-tempo prior centred on 115 BPM ──
  const lagMin = Math.max(2, Math.floor((60 / maxBpm) * fps))
  const lagMax = Math.min(n - 2, Math.ceil((60 / minBpm) * fps))
  if (lagMax <= lagMin) return null
  const r = new Float32Array(lagMax + 2)
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    let s = 0
    for (let i = lag; i < n; i++) s += env[i] * env[i - lag]
    r[lag] = s / (n - lag)
  }
  let bestLag = -1
  let bestScore = -Infinity
  for (let lag = lagMin; lag <= lagMax; lag++) {
    if (r[lag] < r[lag - 1] || r[lag] < r[lag + 1]) continue
    const bpm = (60 * fps) / lag
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 1.1, 2))
    const score = r[lag] * prior
    if (score > bestScore) {
      bestScore = score
      bestLag = lag
    }
  }
  if (bestLag < 0) return null
  // The prior can halve a fast tempo (174 -> 87) when every beat is equally strong: an evenly
  // strong half lag means the faster tempo is the real one (8th-note hats alone are weaker).
  const h = Math.round(bestLag / 2)
  if (h >= lagMin) {
    let hl = h
    for (let d = -1; d <= 1; d++) if (h + d >= lagMin && r[h + d] > r[hl]) hl = h + d
    if (r[hl] >= 0.8 * r[bestLag]) bestLag = hl
  }

  // ── fine period: maximise the folded peak over ±3 % of each candidate ──
  const bins = 64
  let best = { period: bestLag, value: -Infinity, pos: 0, mean: 1 }
  for (let p = bestLag * 0.97; p <= bestLag * 1.03; p += bestLag * 0.0005) {
    const pk = peakOf(fold(env, p, bins))
    // Normalise by the number of periods so slower candidates aren't favoured by bin mass.
    const v = pk.value - pk.mean
    if (v > best.value) best = { period: p, value: v, pos: pk.pos, mean: pk.mean }
  }
  const period = best.period / fps
  const bpm = 60 / period
  let phase = t0 + (best.pos / bins) * period
  phase = ((phase % period) + period) % period

  const lowAt = (t: number) => {
    const x = (t - t0) * fps
    let m = 0
    for (let d = -2; d <= 2; d++) m = Math.max(m, at(low, x + d))
    return m
  }
  const lowSum = (ph: number) => {
    let s = 0
    for (let k = 0; ph + k * period < n / fps; k++) s += lowAt(ph + k * period)
    return s
  }
  // Off-beat hats can out-flux the kick: beats sit where the low end hits.
  const offbeat = (phase + period / 2) % period
  if (lowSum(offbeat) > 1.5 * lowSum(phase) + 1e-6) phase = offbeat

  // ── downbeat: the strongest of 4 beat positions in the low band ──
  const sums = [0, 0, 0, 0]
  for (let k = 0; phase + k * period < Math.min(duration, n / fps); k++) sums[k % 4] += lowAt(phase + k * period)
  let downbeat = 0
  for (let i = 1; i < 4; i++) if (sums[i] > sums[downbeat] * 1.05) downbeat = i

  // Peak-to-mean contrast of the folded profile: ~1 for a click track, ~0 for noise.
  const peakV = best.value + best.mean
  const confidence = Math.max(0, Math.min(1, (peakV - best.mean) / Math.max(1e-9, peakV + best.mean)))
  return {
    bpm: Math.round(bpm * 100) / 100,
    period,
    phase,
    downbeat,
    duration,
    confidence: Math.round(confidence * 100) / 100,
    onsets: pickOnsets(o),
  }
}

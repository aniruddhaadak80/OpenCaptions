/** Small DSP helpers for diarization and camera sync (pure, worker-safe, no dependencies). */

/** In-place iterative radix-2 complex FFT. `re`/`im` length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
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
    const ang = ((inverse ? 2 : -2) * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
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
  if (inverse) for (let i = 0; i < n; i++) {
    re[i] /= n
    im[i] /= n
  }
}

export const nextPow2 = (n: number) => {
  let p = 1
  while (p < n) p <<= 1
  return p
}

const hz2mel = (f: number) => 2595 * Math.log10(1 + f / 700)
const mel2hz = (m: number) => 700 * (10 ** (m / 2595) - 1)

/** Triangular mel filterbank: `bands` rows of `nfft/2+1` weights. */
export function melFilterbank(bands: number, nfft: number, sampleRate: number, fmin = 60, fmax = sampleRate / 2): Float32Array[] {
  const bins = nfft / 2 + 1
  const lo = hz2mel(fmin)
  const hi = hz2mel(fmax)
  const pts = Array.from({ length: bands + 2 }, (_, i) => mel2hz(lo + ((hi - lo) * i) / (bands + 1)))
  const bin = pts.map((f) => (f * nfft) / sampleRate)
  return Array.from({ length: bands }, (_, b) => {
    const row = new Float32Array(bins)
    for (let k = 0; k < bins; k++) {
      const up = (k - bin[b]) / Math.max(1e-6, bin[b + 1] - bin[b])
      const down = (bin[b + 2] - k) / Math.max(1e-6, bin[b + 2] - bin[b + 1])
      row[k] = Math.max(0, Math.min(up, down))
    }
    return row
  })
}

export interface FrameFeatures {
  /** Seconds per frame hop. */
  hop: number
  /** Log energy (dB) per frame. */
  energy: Float32Array
  /** MFCC vectors (c1..cN, c0 dropped) per frame. */
  mfcc: Float32Array[]
}

/**
 * Short-time features at 25 ms / 10 ms: log energy and MFCCs. `onProgress` reports 0..1.
 */
export function mfccFrames(samples: Float32Array, sampleRate: number, opts: { coeffs?: number; bands?: number; onProgress?: (p: number) => void } = {}): FrameFeatures {
  const win = Math.round(sampleRate * 0.025)
  const hopN = Math.round(sampleRate * 0.01)
  const nfft = nextPow2(win)
  const bands = opts.bands ?? 26
  const coeffs = opts.coeffs ?? 13
  const fb = melFilterbank(bands, nfft, sampleRate)
  // Non-zero bin range of each filter, so the band sums skip the zeros.
  const ranges = fb.map((row) => {
    let a = 0
    while (a < row.length && !row[a]) a++
    let b = row.length - 1
    while (b > a && !row[b]) b--
    return [a, b] as const
  })
  const hamming = Float64Array.from({ length: win }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (win - 1)))
  // DCT-II basis, c1..c(coeffs-1).
  const dct = Array.from({ length: coeffs - 1 }, (_, c) => Float64Array.from({ length: bands }, (_, b) => Math.cos((Math.PI * (c + 1) * (b + 0.5)) / bands)))
  const frames = Math.max(0, Math.floor((samples.length - win) / hopN) + 1)
  const energy = new Float32Array(frames)
  const mfcc: Float32Array[] = new Array(frames)
  const re = new Float64Array(nfft)
  const im = new Float64Array(nfft)
  const logMel = new Float64Array(bands)
  for (let f = 0; f < frames; f++) {
    const off = f * hopN
    re.fill(0)
    im.fill(0)
    let e = 0
    let prev = off > 0 ? samples[off - 1] : 0
    for (let i = 0; i < win; i++) {
      const s = samples[off + i]
      e += s * s
      // Pre-emphasis flattens the spectral tilt so higher formants count.
      re[i] = (s - 0.97 * prev) * hamming[i]
      prev = s
    }
    energy[f] = 10 * Math.log10(e / win + 1e-10)
    fft(re, im)
    for (let b = 0; b < bands; b++) {
      const row = fb[b]
      let m = 0
      for (let k = ranges[b][0]; k <= ranges[b][1]; k++) m += row[k] * (re[k] * re[k] + im[k] * im[k])
      logMel[b] = Math.log(m + 1e-10)
    }
    const v = new Float32Array(coeffs - 1)
    for (let c = 0; c < coeffs - 1; c++) {
      let s = 0
      for (let b = 0; b < bands; b++) s += dct[c][b] * logMel[b]
      v[c] = s
    }
    mfcc[f] = v
    if (opts.onProgress && f % 2000 === 0) opts.onProgress(f / frames)
  }
  return { hop: hopN / sampleRate, energy, mfcc }
}

/** Value at quantile q (0..1) of a numeric array (copy-sorted). */
export function quantile(values: ArrayLike<number>, q: number): number {
  if (!values.length) return 0
  const s = Array.from(values).sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]
}

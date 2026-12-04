/**
 * Streaming audio helpers for live captions (pure, no Web Audio): resample the capture rate
 * (usually 44.1 or 48 kHz) to Whisper's 16 kHz chunk by chunk without clicks at chunk edges,
 * and measure loudness for the level meter and the silence gate.
 */
export const LIVE_RATE = 16000

/**
 * Stateful down-sampler. Each output sample averages the input samples that fall inside its
 * period (a box filter, which also keeps most aliasing out), and the fractional position is
 * carried between chunks so a stream cut into any chunk sizes resamples identically.
 */
export class StreamResampler {
  private readonly ratio: number
  private pos = 0 // position of the next output sample, in input samples relative to the carry start
  private carry: Float32Array = new Float32Array(0)

  constructor(
    readonly fromRate: number,
    readonly toRate = LIVE_RATE,
  ) {
    if (!(fromRate > 0) || !(toRate > 0) || !Number.isFinite(fromRate) || !Number.isFinite(toRate)) throw new Error('Invalid sample rate')
    this.ratio = fromRate / toRate
  }

  push(chunk: Float32Array): Float32Array {
    if (this.fromRate === this.toRate) return chunk.slice()
    const input = new Float32Array(this.carry.length + chunk.length)
    input.set(this.carry)
    input.set(chunk, this.carry.length)
    const out: number[] = []
    const r = this.ratio
    let pos = this.pos
    // Output sample k covers input [pos, pos + r) when downsampling; interpolate when upsampling.
    while (pos + Math.max(r, 1) <= input.length) {
      if (r > 1) {
        const a = Math.floor(pos)
        const b = Math.min(input.length, Math.floor(pos + r))
        let sum = 0
        for (let i = a; i < b; i++) sum += input[i]
        out.push(b > a ? sum / (b - a) : input[a])
      } else {
        const i0 = Math.floor(pos)
        const f = pos - i0
        out.push(input[i0] * (1 - f) + input[Math.min(i0 + 1, input.length - 1)] * f)
      }
      pos += r
    }
    const keep = Math.floor(pos)
    this.carry = input.slice(keep)
    this.pos = pos - keep
    return Float32Array.from(out)
  }

  reset(): void {
    this.carry = new Float32Array(0)
    this.pos = 0
  }
}

/** Root-mean-square level of a block, 0..1. */
export function rms(x: Float32Array, from = 0, to = x.length): number {
  const a = Math.max(0, from)
  const b = Math.min(x.length, to)
  if (b <= a) return 0
  let s = 0
  for (let i = a; i < b; i++) s += x[i] * x[i]
  return Math.sqrt(s / (b - a))
}

/** RMS as a 0..1 meter value on a dB scale (-60 dB → 0, 0 dB → 1). */
export function meterLevel(level: number): number {
  if (!(level > 0)) return 0
  const db = 20 * Math.log10(level)
  return Math.max(0, Math.min(1, (db + 60) / 60))
}

/** Whether a block has speech-level energy (a cheap gate; Whisper hallucinates on silence). */
export function hasVoice(x: Float32Array, threshold = 0.008): boolean {
  // 100 ms frames: any frame above the threshold counts.
  const frame = Math.max(1, Math.round(LIVE_RATE / 10))
  for (let i = 0; i < x.length; i += frame) if (rms(x, i, i + frame) >= threshold) return true
  return false
}

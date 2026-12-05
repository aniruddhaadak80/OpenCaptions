/**
 * Pure helpers for live captioning: resample the tab's audio to 16 kHz as it streams in, cut it
 * into short windows at pauses for Whisper, and map capture time onto the overlay's clock.
 * DOM-free so they run in the offscreen document, the content script and unit tests alike.
 */
import type { Word } from '../../../../src/engine/types'

export const TARGET_RATE = 16000

/**
 * Streaming linear resampler. Unlike the engine's one-shot resampleLinear it keeps its phase and
 * the last input sample between calls, so feeding 128-sample render quanta gives the same
 * output as resampling the whole signal at once (no clicks at block edges).
 */
export class StreamResampler {
  private readonly step: number
  private pos = 0 // fractional read position relative to the start of `prev` + current block
  private prev = 0
  private started = false

  constructor(
    readonly fromRate: number,
    readonly toRate = TARGET_RATE,
  ) {
    if (!(fromRate > 0) || !(toRate > 0)) throw new RangeError('sample rates must be positive')
    this.step = fromRate / toRate
  }

  push(input: Float32Array): Float32Array {
    if (input.length === 0) return new Float32Array(0)
    if (this.fromRate === this.toRate) return input.slice()
    // Virtual signal: index -1 is the previous block's last sample, 0..n-1 is this block.
    if (!this.started) {
      this.started = true
      this.prev = input[0]
      this.pos = 0
    }
    const out: number[] = []
    const n = input.length
    // Stop before a position that needs the next block's first sample; the phase carries over.
    while (this.pos < n - 1 || this.pos === n - 1) {
      const i = Math.floor(this.pos)
      const frac = this.pos - i
      const a = i < 0 ? this.prev : input[i]
      const b = i + 1 < 0 ? this.prev : input[Math.min(n - 1, i + 1)]
      out.push(a + (b - a) * frac)
      this.pos += this.step
    }
    this.pos -= n // carry the phase into the next block (now relative to its start)
    this.prev = input[n - 1]
    return Float32Array.from(out)
  }
}

export interface AudioWindow {
  /** Seconds since capture started. */
  offsetSec: number
  samples: Float32Array
}

export interface ChunkerOptions {
  /** Never cut before this many seconds (Whisper is poor on very short clips). Default 2.5. */
  minSec?: number
  /** Always cut at this length even without a pause. Default 7. */
  maxSec?: number
  /** Length of trailing quiet that counts as a pause. Default 0.3. */
  pauseSec?: number
  /** RMS below which audio is quiet. Default 0.012. */
  quietRms?: number
  rate?: number
}

function rms(a: Float32Array, from: number, to: number): number {
  let s = 0
  for (let i = from; i < to; i++) s += a[i] * a[i]
  return to > from ? Math.sqrt(s / (to - from)) : 0
}

/**
 * Collects 16 kHz audio and emits windows that end at a pause (or at maxSec), so words are rarely
 * cut in half. Windows are contiguous: offsetSec of window k+1 = offsetSec + length of window k.
 */
export class LiveChunker {
  private readonly o: Required<ChunkerOptions>
  private buf: Float32Array
  private len = 0
  private consumed = 0 // samples already emitted, i.e. the next window's offset

  constructor(opts: ChunkerOptions = {}) {
    this.o = { minSec: 2.5, maxSec: 7, pauseSec: 0.3, quietRms: 0.012, rate: TARGET_RATE, ...opts }
    this.buf = new Float32Array(Math.ceil(this.o.maxSec * this.o.rate) * 2)
  }

  /** Seconds of audio waiting for the next window. */
  get pendingSec(): number {
    return this.len / this.o.rate
  }

  push(samples: Float32Array): AudioWindow[] {
    const out: AudioWindow[] = []
    let at = 0
    while (at < samples.length) {
      const room = this.buf.length - this.len
      const take = Math.min(room, samples.length - at)
      this.buf.set(samples.subarray(at, at + take), this.len)
      this.len += take
      at += take
      for (let w = this.cut(); w; w = this.cut()) out.push(w)
    }
    return out
  }

  /** Emit whatever is buffered (on stop). Returns null when the rest is silence or too short. */
  flush(): AudioWindow | null {
    if (this.len < 0.5 * this.o.rate) {
      this.consumed += this.len
      this.len = 0
      return null
    }
    return this.emit(this.len)
  }

  private cut(): AudioWindow | null {
    const { rate, minSec, maxSec, pauseSec, quietRms } = this.o
    const min = Math.floor(minSec * rate)
    const max = Math.floor(maxSec * rate)
    if (this.len < min) return null
    const pause = Math.floor(pauseSec * rate)
    // Look for the latest quiet stretch after minSec; cut in its middle.
    const hop = Math.floor(0.05 * rate)
    for (let end = Math.min(this.len, max); end >= min && end >= pause; end -= hop) {
      if (rms(this.buf, end - pause, end) < quietRms) return this.emit(end - Math.floor(pause / 2))
    }
    if (this.len >= max) return this.emit(max)
    return null
  }

  private emit(n: number): AudioWindow {
    const samples = this.buf.slice(0, n)
    this.buf.copyWithin(0, n, this.len)
    this.len -= n
    const w = { offsetSec: this.consumed / this.o.rate, samples }
    this.consumed += n
    return w
  }
}

/**
 * When Whisper falls behind, merge queued windows (they are contiguous) into one call of at most
 * maxSec so captions catch up instead of lagging further. Returns the batch and what is left.
 */
export function takeBatch(queue: readonly AudioWindow[], maxSec = 28, rate = TARGET_RATE): { batch: AudioWindow | null; rest: AudioWindow[] } {
  if (!queue.length) return { batch: null, rest: [] }
  const parts: AudioWindow[] = [queue[0]]
  let total = queue[0].samples.length
  let i = 1
  while (i < queue.length && total + queue[i].samples.length <= maxSec * rate) {
    total += queue[i].samples.length
    parts.push(queue[i])
    i++
  }
  if (parts.length === 1) return { batch: queue[0], rest: queue.slice(1) }
  const samples = new Float32Array(total)
  let at = 0
  for (const p of parts) {
    samples.set(p.samples, at)
    at += p.samples.length
  }
  return { batch: { offsetSec: queue[0].offsetSec, samples }, rest: queue.slice(i) }
}

/**
 * The overlay replays words on capture time minus a delay, so a batch that arrives late still
 * animates word by word. The delay jumps up at once when a batch would otherwise be late and
 * eases back down slowly, so the clock never visibly rewinds by much.
 */
export class LagClock {
  private delay: number
  private origin: number | null = null // local ms at which capture time 0 happened

  constructor(
    initialDelaySec = 1,
    private readonly minDelay = 0.6,
    private readonly maxDelay = 20,
  ) {
    this.delay = initialDelaySec
  }

  get delaySec(): number {
    return this.delay
  }

  /**
   * A batch of words arrived at local time `nowMs`; `captureNowSec` is the capture clock when
   * it was sent. Returns the new delay.
   */
  onBatch(nowMs: number, captureNowSec: number, words: readonly Word[]): number {
    this.origin = nowMs - captureNowSec * 1000
    if (!words.length) return this.delay
    const needed = captureNowSec - words[0].start + 0.25
    const target = Math.min(this.maxDelay, Math.max(this.minDelay, needed))
    this.delay = target > this.delay ? target : Math.max(target, this.delay - 0.4)
    return this.delay
  }

  /** Capture-time seconds the overlay should draw at local time `nowMs`, or null before any batch. */
  displayTime(nowMs: number): number | null {
    if (this.origin === null) return null
    return (nowMs - this.origin) / 1000 - this.delay
  }
}

/** Keep the most recent `max` words (the overlay only needs what can still be on screen). */
export function appendWords(prev: readonly Word[], next: readonly Word[], max = 4000): Word[] {
  const all = prev.concat(next)
  return all.length > max ? all.slice(all.length - max) : all
}

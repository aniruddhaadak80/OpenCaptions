/** Caption latency: time from a word being captured to it being on screen. Pure. */
export type LatencyLevel = 'good' | 'ok' | 'slow'

export const LATENCY_OK_MS = 1200
export const LATENCY_SLOW_MS = 2500

export function latencyLevel(ms: number): LatencyLevel {
  return ms < LATENCY_OK_MS ? 'good' : ms < LATENCY_SLOW_MS ? 'ok' : 'slow'
}

/** Smoothed latency (exponential moving average) plus the worst of the last few readings. */
export class LatencyMeter {
  private ema: number | null = null
  private recent: number[] = []

  constructor(
    private readonly alpha = 0.3,
    private readonly window = 8,
  ) {}

  add(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return
    this.ema = this.ema == null ? ms : this.ema + this.alpha * (ms - this.ema)
    this.recent.push(ms)
    if (this.recent.length > this.window) this.recent.shift()
  }

  /** Smoothed value in ms, or null before the first reading. */
  get value(): number | null {
    return this.ema == null ? null : Math.round(this.ema)
  }

  get worst(): number | null {
    return this.recent.length ? Math.round(Math.max(...this.recent)) : null
  }

  reset(): void {
    this.ema = null
    this.recent = []
  }
}

/** "0.8 s" style label. */
export function formatLatency(ms: number | null): string {
  if (ms == null) return '–'
  return `${(ms / 1000).toFixed(1)} s`
}

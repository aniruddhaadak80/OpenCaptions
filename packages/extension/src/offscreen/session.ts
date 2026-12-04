/**
 * The live transcription loop, free of audio and Chrome APIs so it can be unit tested:
 * PCM in (any rate) -> 16 kHz -> pause-aligned windows -> Whisper one batch at a time -> words out.
 */
import { LiveChunker, StreamResampler, TARGET_RATE, takeBatch, type AudioWindow } from '../shared/live'
import type { CaptureStatus } from '../shared/messages'
import type { EngineProgress, ModelSize, Word } from '../../../../src/engine/types'

export interface LiveEngine {
  load(model: ModelSize, onProgress?: (p: EngineProgress) => void): Promise<{ device: 'webgpu' | 'wasm' }>
  detect(audio: Float32Array): Promise<string>
  transcribe(audio: Float32Array, language: string, offsetSec: number): Promise<Word[]>
}

export interface LiveSink {
  words(words: Word[], captureNowSec: number, language: string): void
  status(status: CaptureStatus): void
}

/** Peak below which a window is skipped without calling Whisper (same threshold as the engine). */
const SILENT_PEAK = 0.01

export class LiveSession {
  private readonly resampler: StreamResampler
  private readonly chunker = new LiveChunker()
  private queue: AudioWindow[] = []
  private busy = false
  private ready = false
  private stopped = false
  private received = 0 // 16 kHz samples received = capture clock
  private language: string | null
  private wordCount = 0
  private device: 'webgpu' | 'wasm' | undefined
  /** Resolves when the queue drains (tests). */
  idle: Promise<void> = Promise.resolve()
  private markIdle: (() => void) | null = null

  constructor(
    private readonly engine: LiveEngine,
    private readonly sink: LiveSink,
    inputRate: number,
    private readonly opts: { model: ModelSize; language: string },
  ) {
    this.resampler = new StreamResampler(inputRate, TARGET_RATE)
    this.language = opts.language === 'auto' ? null : opts.language
  }

  /** Capture clock in seconds (audio received so far). */
  get captureNowSec(): number {
    return this.received / TARGET_RATE
  }

  async start(): Promise<void> {
    this.sink.status({ state: 'loading', progress: 0 })
    try {
      const r = await this.engine.load(this.opts.model, (p) => {
        if (p.stage === 'download' && !this.stopped) this.sink.status({ state: 'loading', progress: p.progress })
      })
      this.device = r.device
    } catch {
      if (!this.stopped) this.sink.status({ state: 'error', error: 'errModel' })
      return
    }
    if (this.stopped) return
    this.ready = true
    this.sink.status({ state: 'listening', device: this.device, language: this.language ?? undefined })
    this.pump()
  }

  /** Feed mono PCM at the input rate. */
  push(pcm: Float32Array): void {
    if (this.stopped) return
    const s = this.resampler.push(pcm)
    this.received += s.length
    const windows = this.chunker.push(s)
    if (windows.length) {
      this.queue.push(...windows)
      this.pump()
    }
  }

  stop(): void {
    if (this.stopped) return
    const last = this.chunker.flush()
    if (last && this.ready) {
      this.queue.push(last)
      this.pump()
    }
    this.stopped = true
  }

  private pump(): void {
    if (!this.ready || this.busy || !this.queue.length) return
    const { batch, rest } = takeBatch(this.queue)
    this.queue = rest
    if (!batch) return
    this.busy = true
    if (!this.markIdle) this.idle = new Promise((r) => (this.markIdle = r))
    void this.run(batch).finally(() => {
      this.busy = false
      if (this.queue.length) this.pump()
      else {
        this.markIdle?.()
        this.markIdle = null
      }
    })
  }

  private async run(w: AudioWindow): Promise<void> {
    let peak = 0
    for (let i = 0; i < w.samples.length; i++) peak = Math.max(peak, Math.abs(w.samples[i]))
    if (peak < SILENT_PEAK) return
    try {
      if (!this.language) {
        this.language = await this.engine.detect(w.samples)
        this.sink.status({ state: 'listening', device: this.device, language: this.language })
      }
      const words = await this.engine.transcribe(w.samples, this.language, w.offsetSec)
      if (!words.length) return
      const ided = words.map((x) => ({ ...x, id: `l${this.wordCount++}` }))
      this.sink.words(ided, this.captureNowSec, this.language)
    } catch {
      // One failed window is dropped; the next one tries again.
    }
  }
}

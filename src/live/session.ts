/**
 * One live captioning session: capture → 16 kHz → rolling window → recogniser → display timing,
 * plus the optional translation line and the latency reading. UI-free; the live page subscribes
 * to its state and the broadcaster sends it to overlays. Capture, engine and clock are injected,
 * so the whole loop runs in unit tests with a fake stream.
 */
import type { EngineProgress, Word } from '../engine/types'
import { meterLevel, rms, StreamResampler } from './audio'
import { startCapture, type Capture, type CaptureFactory, type LiveSource } from './capture'
import { DisplayScheduler, type DisplayWord } from './display'
import type { LiveEngine } from './engine'
import { LatencyMeter, latencyLevel, type LatencyLevel } from './latency'
import { RollingTranscriber, type RollingOptions } from './rolling'
import { LiveTranslator, type Translate } from './translate'

export type LiveStatus = 'idle' | 'loading' | 'listening' | 'error'

export interface LiveState {
  status: LiveStatus
  source: LiveSource | null
  /** Model download / init progress while loading. */
  progress: EngineProgress | null
  device: string | null
  /** Spoken language in use ('' until detected). */
  language: string
  /** Words timed on the session clock (seconds), ready for drawCaptions. */
  words: DisplayWord[]
  translation: { text: string; language: string } | null
  latencyMs: number | null
  latency: LatencyLevel | null
  /** Input level 0..1 for the meter. */
  level: number
  /** Error to show (an Error's name and message). */
  error: { name: string; message: string } | null
  /** Committed words so far (for copy / download). */
  transcript: Word[]
}

export const IDLE_STATE: LiveState = {
  status: 'idle',
  source: null,
  progress: null,
  device: null,
  language: '',
  words: [],
  translation: null,
  latencyMs: null,
  latency: null,
  level: 0,
  error: null,
  transcript: [],
}

export interface SessionOptions {
  engine: LiveEngine
  /** Whisper code, or '' to detect from the first few seconds of speech. */
  language: string
  /** Translation target, or '' for none. */
  translateTo: string
  capture?: CaptureFactory
  /** Seconds on a monotonic clock. */
  now?: () => number
  translate?: Translate
  rolling?: Partial<RollingOptions>
}

/** Voiced audio needed before the language is detected. */
const DETECT_SEC = 2.5

export class LiveSession {
  private state: LiveState = IDLE_STATE
  private readonly listeners = new Set<(s: LiveState) => void>()
  private capture: Capture | null = null
  private resampler: StreamResampler | null = null
  private rolling: RollingTranscriber
  private display = new DisplayScheduler()
  private latency = new LatencyMeter()
  private translator: LiveTranslator | null = null
  private busy = false
  private generation = 0
  private voicedSec = 0
  private levelAt = -Infinity
  private levelPeak = 0
  private readonly now: () => number
  private readonly opts: SessionOptions

  constructor(opts: SessionOptions) {
    this.opts = opts
    this.now = opts.now ?? (() => performance.now() / 1000)
    this.rolling = new RollingTranscriber(opts.rolling)
  }

  get snapshot(): LiveState {
    return this.state
  }

  subscribe(fn: (s: LiveState) => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  private set(patch: Partial<LiveState>): void {
    this.state = { ...this.state, ...patch }
    for (const f of this.listeners) f(this.state)
  }

  async start(source: LiveSource): Promise<void> {
    const gen = ++this.generation
    this.rolling = new RollingTranscriber(this.opts.rolling)
    this.display.reset()
    this.latency.reset()
    this.voicedSec = 0
    this.levelAt = -Infinity
    this.levelPeak = 0
    this.translator = null
    this.set({ ...IDLE_STATE, status: 'loading', source, language: this.opts.language })
    try {
      const { device } = await this.opts.engine.load((p) => {
        if (gen === this.generation) this.set({ progress: p })
      })
      if (gen !== this.generation) return
      this.set({ device })
      const cap = await (this.opts.capture ?? startCapture)(
        source,
        (x, rate) => {
          if (gen === this.generation) this.onChunk(x, rate)
        },
        () => {
          if (gen === this.generation) void this.stop()
        },
      )
      if (gen !== this.generation) {
        cap.stop()
        return
      }
      this.capture = cap
      this.resampler = new StreamResampler(cap.sampleRate)
      this.set({ status: 'listening', progress: null })
    } catch (e) {
      if (gen !== this.generation) return
      const err = e instanceof Error ? e : new Error(String(e))
      this.set({ status: 'error', error: { name: err.name, message: err.message }, progress: null })
    }
  }

  /** Stop listening; the last tentative words are kept as final. */
  async stop(): Promise<void> {
    this.generation++
    this.capture?.stop()
    this.capture = null
    this.resampler = null
    this.rolling.flush()
    const words = this.display.update(this.rolling.committed, [], this.now())
    this.set({ status: 'idle', words, level: 0, transcript: [...this.rolling.committed] })
  }

  /** Clear the captions on screen (the transcript is kept). */
  clearScreen(): void {
    this.display.reset()
    this.set({ words: [], translation: null })
  }

  private onChunk(x: Float32Array, rate: number): void {
    if (!this.resampler || this.resampler.fromRate !== rate) this.resampler = new StreamResampler(rate)
    const s16 = this.resampler.push(x)
    this.rolling.push(s16)
    const level = rms(x)
    if (level > 0.008) this.voicedSec += s16.length / 16000
    // The meter shows the loudest block of the last 100 ms (fewer re-renders than one per block).
    this.levelPeak = Math.max(this.levelPeak, level)
    const now = this.now()
    if (now - this.levelAt >= 0.1) {
      this.levelAt = now
      this.set({ level: meterLevel(this.levelPeak) })
      this.levelPeak = 0
    }
    if (!this.busy && this.rolling.ready()) void this.step(this.generation)
  }

  private async step(gen: number): Promise<void> {
    this.busy = true
    const win = this.rolling.window()
    const takenAt = this.now()
    try {
      let language = this.state.language
      if (win.voiced && !language) {
        if (this.voicedSec < DETECT_SEC) {
          this.busy = false
          return
        }
        language = await this.opts.engine.detect(win.audio)
        if (gen !== this.generation) return
        this.set({ language })
      }
      const hyp = win.voiced ? await this.opts.engine.transcribe(win.audio, { language: language || 'en', offsetSec: win.offsetSec }) : []
      if (gen !== this.generation) return
      const before = this.rolling.committed.length
      const { tentative } = this.rolling.accept(hyp, win)
      const now = this.now()
      if (win.voiced) this.latency.add((now - takenAt) * 1000)
      const words = this.display.update(this.rolling.committed, tentative, now)
      const latencyMs = this.latency.value
      this.set({
        words,
        latencyMs,
        latency: latencyMs == null ? null : latencyLevel(latencyMs),
        transcript: this.rolling.committed.length !== before ? [...this.rolling.committed] : this.state.transcript,
      })
      this.feedTranslation(language)
    } catch (e) {
      if (gen !== this.generation) return
      const err = e instanceof Error ? e : new Error(String(e))
      this.capture?.stop()
      this.capture = null
      this.generation++
      this.set({ status: 'error', error: { name: err.name, message: err.message } })
    } finally {
      this.busy = false
    }
  }

  private feedTranslation(language: string): void {
    const target = this.opts.translateTo
    if (!target || !language) return
    if (!this.translator) {
      if (!LiveTranslator.modelFor(language, target)) return
      this.translator = new LiveTranslator(
        target,
        (text) => this.set({ translation: { text, language: target } }),
        (err) => this.set({ error: { name: 'TranslationError', message: err.message } }),
        undefined,
        this.opts.translate,
      )
    }
    this.translator.feed(this.rolling.committed, this.rolling.nowSec, language)
  }
}

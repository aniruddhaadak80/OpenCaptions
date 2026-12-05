/**
 * Rolling-window streaming on top of a batch Whisper (the "LocalAgreement" policy of
 * whisper_streaming, Macháček et al. 2023, simplified). The audio since the last committed word
 * is re-transcribed every step; a word is committed once two consecutive hypotheses agree on it,
 * when the speaker pauses after it, or when the window grows too long. Committed words never
 * change; the rest of the hypothesis is shown as tentative text that may still be revised.
 * Pure: the session feeds samples in and hypotheses back, so this is unit-tested without a model.
 */
import type { Word } from '../engine/types'
import { hasVoice, LIVE_RATE } from './audio'

export interface RollingOptions {
  /** Re-transcribe once at least this much new audio arrived. */
  minStepSec: number
  /** Past this window length, words older than `forceKeepSec` before the end are committed. */
  maxWindowSec: number
  forceKeepSec: number
  /** Silence after the last hypothesis word that commits the whole hypothesis. */
  pauseCommitSec: number
  /** Audio kept before the window start as context when trimming silence. */
  contextSec: number
}

export const DEFAULT_ROLLING: RollingOptions = {
  minStepSec: 0.6,
  maxWindowSec: 12,
  forceKeepSec: 2.5,
  pauseCommitSec: 1.1,
  contextSec: 0.4,
}

export interface LiveWindow {
  audio: Float32Array
  /** Stream time (s) of audio[0]. */
  offsetSec: number
  /** Stream time (s) just after the last sample. */
  endSec: number
  /** False when the window holds no speech-level audio (the model can be skipped). */
  voiced: boolean
}

export interface AcceptResult {
  /** Words committed by this step (append to the transcript). */
  committed: Word[]
  /** Current tentative tail (replaces the previous one). */
  tentative: Word[]
}

/** Comparable form of a word: case and punctuation folded. */
export function normWord(text: string): string {
  return text
    .toLocaleLowerCase()
    .normalize('NFKC')
    .replace(/[\p{P}\p{S}]/gu, '')
    .trim()
}

/** Number of leading words two hypotheses agree on. */
export function agreedPrefix(a: readonly Pick<Word, 'text'>[], b: readonly Pick<Word, 'text'>[]): number {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && normWord(a[i].text) === normWord(b[i].text) && normWord(a[i].text) !== '') i++
  return i
}

export class RollingTranscriber {
  readonly opts: RollingOptions
  private buf = new Float32Array(LIVE_RATE * 4)
  private len = 0
  /** Stream time of buf[0]. */
  private bufStart = 0
  private total = 0 // samples received since start
  private lastStepAt = 0 // stream sample count at the last window()
  private prevHyp: Word[] = []
  private nextId = 0
  readonly committed: Word[] = []
  tentative: Word[] = []

  constructor(opts: Partial<RollingOptions> = {}) {
    this.opts = { ...DEFAULT_ROLLING, ...opts }
  }

  /** Stream time (s) of the newest sample. */
  get nowSec(): number {
    return this.total / LIVE_RATE
  }

  /** Seconds of audio waiting in the window. */
  get windowSec(): number {
    return this.len / LIVE_RATE
  }

  push(samples: Float32Array): void {
    if (!samples.length) return
    if (this.len + samples.length > this.buf.length) {
      const next = new Float32Array(Math.max(this.buf.length * 2, this.len + samples.length))
      next.set(this.buf.subarray(0, this.len))
      this.buf = next
    }
    this.buf.set(samples, this.len)
    this.len += samples.length
    this.total += samples.length
  }

  /** Enough new audio for another step. */
  ready(): boolean {
    return this.total - this.lastStepAt >= this.opts.minStepSec * LIVE_RATE && this.len > 0
  }

  /** The audio to transcribe now (a copy, safe to transfer to a worker). */
  window(): LiveWindow {
    this.lastStepAt = this.total
    const audio = this.buf.slice(0, this.len)
    return { audio, offsetSec: this.bufStart, endSec: this.bufStart + this.len / LIVE_RATE, voiced: hasVoice(audio) }
  }

  /**
   * Feed back the hypothesis for a window from `window()`. Words are in stream time. Returns
   * what got committed and the new tentative tail.
   */
  accept(hypothesis: readonly Word[], win: Pick<LiveWindow, 'offsetSec' | 'endSec'>): AcceptResult {
    const o = this.opts
    const lastEnd = this.committed.at(-1)?.end ?? 0
    const lastText = normWord(this.committed.at(-1)?.text ?? '')
    // Whisper can repeat the committed word at the very start of the window: drop it.
    let hyp = hypothesis.filter((w) => normWord(w.text) !== '' && w.end > win.offsetSec - 0.05)
    while (hyp.length && hyp[0].start < lastEnd && normWord(hyp[0].text) === lastText) hyp = hyp.slice(1)

    let n = agreedPrefix(this.prevHyp, hyp)
    // The speaker paused after the hypothesis: it will not change any more.
    if (hyp.length && win.endSec - hyp[hyp.length - 1].end >= o.pauseCommitSec) n = hyp.length
    // The window got too long (one long sentence): commit everything but the last few seconds.
    if (win.endSec - win.offsetSec > o.maxWindowSec) {
      while (n < hyp.length && hyp[n].end <= win.endSec - o.forceKeepSec) n++
    }

    const committed = hyp.slice(0, n).map((w) => ({ ...w, id: `l${this.nextId++}` }))
    this.committed.push(...committed)
    const rest = hyp.slice(n)
    this.prevHyp = rest
    this.tentative = rest.map((w, i) => ({ ...w, id: `t${i}` }))

    if (committed.length) this.trimTo(committed[committed.length - 1].end)
    else if (!hyp.length && win.endSec - win.offsetSec > o.contextSec * 2 + o.minStepSec) {
      // Nothing said in this window: drop it, keeping a little context for the next word.
      this.trimTo(win.endSec - o.contextSec)
    } else if (win.endSec - win.offsetSec > o.maxWindowSec * 1.5) {
      // Hypotheses keep disagreeing for far too long: start afresh rather than grow forever.
      this.trimTo(win.endSec - o.forceKeepSec)
      this.prevHyp = []
    }
    return { committed, tentative: this.tentative }
  }

  /** Commit the tentative tail (on stop). */
  flush(): Word[] {
    const out = this.tentative.map((w) => ({ ...w, id: `l${this.nextId++}` }))
    this.committed.push(...out)
    this.tentative = []
    this.prevHyp = []
    this.len = 0
    this.bufStart = this.nowSec
    return out
  }

  /** Forget the window audio before stream time `sec`. */
  private trimTo(sec: number): void {
    const drop = Math.max(0, Math.min(this.len, Math.round((sec - this.bufStart) * LIVE_RATE)))
    if (!drop) return
    this.buf.copyWithin(0, drop, this.len)
    this.len -= drop
    this.bufStart += drop / LIVE_RATE
  }
}

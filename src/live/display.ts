/**
 * Display timing for live captions. Recognised words arrive in bursts, a second or so after they
 * were spoken. Drawing them at their spoken time would flash every word of a burst at once, so
 * each new word gets its own display slot from the moment it arrives: words then light up one by
 * one in the style's animation, catching up quickly when a backlog builds. Pure.
 */
import type { Word } from '../engine/types'
import { normWord } from './rolling'

export interface DisplayWord extends Word {
  /** Committed (will not change) or tentative. */
  final: boolean
}

export interface DisplayOptions {
  minWordSec: number
  maxWordSec: number
  /** With more than this much queued, words get the minimum slot. */
  catchUpSec: number
  /** A spoken pause longer than this keeps a gap (so the caption starts a new page). */
  pageGapSec: number
  /** Only this many recent words are kept for drawing. */
  keepWords: number
}

export const DEFAULT_DISPLAY: DisplayOptions = { minWordSec: 0.1, maxWordSec: 0.45, catchUpSec: 1, pageGapSec: 0.6, keepWords: 60 }

export class DisplayScheduler {
  readonly opts: DisplayOptions
  private times = new Map<string, { start: number; end: number }>()

  constructor(opts: Partial<DisplayOptions> = {}) {
    this.opts = { ...DEFAULT_DISPLAY, ...opts }
  }

  /**
   * Display words for the full committed transcript plus the tentative tail, at clock `now`
   * (seconds, any monotonic clock). A word keeps its slot while its position and text stay the
   * same, including when it turns from tentative to committed.
   */
  update(committed: readonly Word[], tentative: readonly Word[], now: number): DisplayWord[] {
    const o = this.opts
    const all = [...committed.map((w) => ({ w, final: true })), ...tentative.map((w) => ({ w, final: false }))]
    const from = Math.max(0, all.length - o.keepWords)
    const out: DisplayWord[] = []
    let cursor = -Infinity
    let prevSpoken: Word | null = from > 0 ? all[from - 1].w : null
    const live = new Set<string>()
    for (let i = from; i < all.length; i++) {
      const { w, final } = all[i]
      const key = `${i}:${normWord(w.text)}`
      live.add(key)
      let slot = this.times.get(key)
      if (!slot) {
        const spokenGap = prevSpoken ? w.start - prevSpoken.end : 0
        let start = Math.max(cursor, now)
        if (spokenGap > o.pageGapSec && Number.isFinite(cursor)) start = Math.max(start, cursor + o.pageGapSec + 0.01)
        const backlog = start - now
        const dur = backlog > o.catchUpSec ? o.minWordSec : Math.min(o.maxWordSec, Math.max(o.minWordSec, w.end - w.start))
        slot = { start, end: start + dur }
        this.times.set(key, slot)
      }
      cursor = slot.end
      prevSpoken = w
      out.push({ ...w, start: slot.start, end: slot.end, final })
    }
    // Forget slots of words that were revised away or scrolled out.
    for (const k of this.times.keys()) if (!live.has(k)) this.times.delete(k)
    return out
  }

  reset(): void {
    this.times.clear()
  }
}

/**
 * Time to draw at. While the last caption is still fresh it stays up with every word lit
 * (clamped just inside its page); `holdSec` after the last word it clears.
 */
export function renderTime(words: readonly Pick<Word, 'end'>[], now: number, holdSec = 2.5): number {
  const last = words.at(-1)
  if (!last) return now
  if (now >= last.end && now - last.end < holdSec) return last.end - 0.001
  return now
}

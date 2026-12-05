import { formatTimestamp, toSRT } from '../../../../src/engine/exporters'
import type { Word } from '../../../../src/engine/types'
import type { TranslatedCue } from './messages'

/**
 * SRT of everything captured, grouped into readable subtitle lines (up to 7 words / 42 chars,
 * two lines per cue: the usual subtitle limits, not the punchy one-to-three-word caption pages).
 */
export function capturedToSrt(words: readonly Word[], language: string): string {
  return toSRT(
    { words: [...words], language, durationSec: words.length ? words[words.length - 1].end : 0 },
    { maxWordsPerLine: 7, maxCharsPerLine: 42, linesPerPage: 2, maxLineDurationSec: 6, maxGapSec: 1.2, language },
  )
}

/** SRT of the translation line, one cue per translated caption page (sorted, overlaps trimmed). */
export function cuesToSrt(cues: readonly TranslatedCue[]): string {
  const sorted = [...cues].filter((c) => c.text.trim()).sort((a, b) => a.start - b.start)
  return sorted
    .map((c, i) => {
      const next = sorted[i + 1]
      const end = next ? Math.min(c.end, next.start) : c.end
      return `${i + 1}\n${formatTimestamp(c.start)} --> ${formatTimestamp(Math.max(c.start, end))}\n${c.text.trim()}\n`
    })
    .join('\n')
}

/** Merge newly reported cues into the stored list, keyed by start time (later reports win). */
export function mergeCues(prev: readonly TranslatedCue[], next: readonly TranslatedCue[], max = 5000): TranslatedCue[] {
  const byStart = new Map<number, TranslatedCue>()
  for (const c of prev) byStart.set(Math.round(c.start * 1000), c)
  for (const c of next) byStart.set(Math.round(c.start * 1000), c)
  const all = [...byStart.values()].sort((a, b) => a.start - b.start)
  return all.length > max ? all.slice(all.length - max) : all
}

/** File name for an export, from the tab title: "OpenCaptions - <title> - 2026-12-04.srt". */
export function exportFileName(title: string | undefined, suffix: string, date = new Date()): string {
  // eslint-disable-next-line no-control-regex -- strip control characters from the file name
  const clean = (title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  const day = date.toISOString().slice(0, 10)
  return `OpenCaptions${clean ? ` - ${clean}` : ''} - ${day}${suffix}.srt`
}

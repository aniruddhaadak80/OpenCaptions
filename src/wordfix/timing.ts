/**
 * Word timings after a word fix: the replaced words become the retyped words, timed across the
 * span where the new speech actually is, so captions, subtitles and exports follow the new audio.
 * Pure.
 */
import { round3 } from '../textedit/model'
import type { EditorWord } from '../timeline/edit'
import { MAX_FIX_CHARS, MAX_FIX_WORDS, MAX_FIX_SEC, type WordFix } from './types'

let seq = 0
const freshId = (base: string, k: number) => `${base.slice(0, 40)}.f${k}.${(Date.now() + seq++).toString(36)}`

/** Split retyped text into words (whitespace, capped). */
export function fixTokens(text: string): string[] {
  return text.trim().slice(0, MAX_FIX_CHARS).split(/\s+/).filter(Boolean).slice(0, MAX_FIX_WORDS * 2)
}

export type FixableReason = 'ok' | 'empty' | 'too-many' | 'too-long' | 'cut'

/** Can this selection be fixed? (1–8 words, ≤ 8 s, none removed.) */
export function fixable(words: readonly EditorWord[], from: number, to: number, isGone: (i: number) => boolean): FixableReason {
  const a = words[from]
  const b = words[to]
  if (!a || !b || to < from) return 'empty'
  if (to - from + 1 > MAX_FIX_WORDS) return 'too-many'
  if (b.end - a.start > MAX_FIX_SEC) return 'too-long'
  for (let i = from; i <= to; i++) if (isGone(i)) return 'cut'
  return 'ok'
}

/**
 * Replace words[from..to] with `text`, spread over [voiceStart, voiceEnd] in proportion to each
 * word's length. The first word keeps its id (and caption break / speaker); timings are clamped
 * so they never overlap the neighbours.
 */
export function retimeFix(words: readonly EditorWord[], from: number, to: number, text: string, voiceStart: number, voiceEnd: number): EditorWord[] {
  const a = words[from]
  if (!a || !words[to]) return [...words]
  const tokens = fixTokens(text)
  if (!tokens.length) return [...words]
  const prevEnd = words[from - 1]?.end ?? 0
  const nextStart = words[to + 1]?.start ?? Infinity
  const s = Math.max(prevEnd, Math.min(voiceStart, voiceEnd))
  const e = Math.max(s + 0.01 * tokens.length, Math.min(nextStart, Math.max(voiceStart, voiceEnd)))
  const total = tokens.reduce((n, t) => n + Array.from(t).length + 1, 0)
  let t = s
  const parts = tokens.map((tk, k): EditorWord => {
    const dur = ((e - s) * (Array.from(tk).length + 1)) / total
    const w: EditorWord = { ...a, id: k === 0 ? a.id : freshId(a.id, k), text: tk, start: round3(t), end: round3(t + dur), isFiller: false, cut: false }
    delete w.confidence
    delete w.script
    if (k > 0) delete w.brk
    t += dur
    return w
  })
  parts[parts.length - 1].end = round3(e)
  return [...words.slice(0, from), ...parts, ...words.slice(to + 1)]
}

/** Indices of the words a fix's span covers (any overlap). */
export function wordsInFix(words: readonly EditorWord[], fix: Pick<WordFix, 'start' | 'end'>): number[] {
  const out: number[] = []
  words.forEach((w, i) => {
    if (w.end > fix.start + 1e-3 && w.start < fix.end - 1e-3) out.push(i)
  })
  return out
}

/** Fixes that overlap [start, end) (a new fix replaces them). */
export function overlapping(fixes: readonly WordFix[], start: number, end: number): WordFix[] {
  return fixes.filter((f) => f.start < end && start < f.end)
}

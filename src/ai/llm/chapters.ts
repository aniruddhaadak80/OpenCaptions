/**
 * Lightweight chapters for the AI panel: topic-shift boundaries (lexical cohesion between
 * neighbouring sentence windows, plus pauses) with heuristic titles that the on-device LLM can
 * rename (see `titleChapters` in ./tasks.ts). Times are on the edited timeline, i.e. what the
 * exported video shows, so the list can be pasted straight into a YouTube description.
 */
import { normalizeWord } from '../../captions/emoji'
import { sourceToEditedTime } from '../../engine/cutlist'
import type { TimeRange, Word } from '../../engine/types'
import { STOPWORDS } from '../lexicon'
import { topTerms } from '../metadata'
import { joinText, splitSegments, type Segment } from '../segments'

export interface AiChapter {
  /** Seconds on the edited timeline (the first chapter is always 0). */
  start: number
  /** Seconds in the source media (for seeking the preview). */
  sourceStart: number
  title: string
  text: string
}

export interface ChapterSplitOptions {
  spaced?: boolean
  /** Minimum chapter length in edited seconds (YouTube requires 10 s). */
  minLen?: number
  /** Target number of chapters (default ~1 per 75 s, 3..10). */
  count?: number
}

function bag(words: readonly Word[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const w of words) {
    const k = normalizeWord(w.text)
    if (!k || k.length < 3 || STOPWORDS.has(k)) continue
    m.set(k, (m.get(k) ?? 0) + 1)
  }
  return m
}

function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (const [k, v] of a) {
    na += v * v
    const w = b.get(k)
    if (w) dot += v * w
  }
  for (const v of b.values()) nb += v * v
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

/** Boundary strength before each sentence i (0 for i = 0): low cohesion + long pause = high. */
export function boundaryStrength(words: readonly Word[], segs: readonly Segment[], window = 3): number[] {
  return segs.map((seg, i) => {
    if (i === 0) return 0
    const left = words.slice(segs[Math.max(0, i - window)].from, seg.from)
    const right = words.slice(seg.from, segs[Math.min(segs.length - 1, i + window - 1)].to)
    const gap = seg.start - segs[i - 1].end
    return 1 - cosine(bag(left), bag(right)) + Math.min(0.5, Math.max(0, gap - 0.4) * 0.5)
  })
}

/** Heuristic title: the two strongest terms of the chapter, or its first words. */
export function heuristicChapterTitle(words: readonly Word[], spaced = true): string {
  const terms = topTerms(words, 2)
  if (terms.length >= 2) return `${cap(terms[0])} & ${terms[1].toLocaleLowerCase()}`
  if (terms.length === 1) return cap(terms[0])
  const s = joinText(words.slice(0, 5), spaced).replace(/[.,!?;:]+$/, '')
  return cap(s || '…')
}

function cap(s: string): string {
  return s ? s[0].toLocaleUpperCase() + s.slice(1) : s
}

/**
 * Split live (not cut) words into chapters on the edited timeline. Returns [] when the edit is
 * too short for at least two chapters of `minLen`.
 */
export function splitChapters(words: readonly Word[], kept: readonly TimeRange[], opts: ChapterSplitOptions = {}): AiChapter[] {
  const spaced = opts.spaced ?? true
  const minLen = opts.minLen ?? 10
  if (!words.length) return []
  const edited = (t: number) => sourceToEditedTime(t, kept) ?? 0
  const total = edited(words[words.length - 1].end)
  if (total < minLen * 2) return []
  const want = Math.max(2, Math.min(10, opts.count ?? Math.round(total / 75)))
  const segs = splitSegments(words, { spaced, maxWords: 30 })
  const strength = boundaryStrength(words, segs)
  const order = segs.map((_, i) => i).filter((i) => i > 0).sort((a, b) => strength[b] - strength[a] || a - b)
  const cuts: number[] = []
  const minGap = Math.max(minLen, (total / want) * 0.5)
  for (const i of order) {
    if (cuts.length >= want - 1) break
    const t = edited(segs[i].start)
    if (t < minGap || total - t < minGap) continue
    if (cuts.some((c) => Math.abs(edited(segs[c].start) - t) < minGap)) continue
    cuts.push(i)
  }
  cuts.sort((a, b) => a - b)
  const bounds = [0, ...cuts, segs.length]
  const out: AiChapter[] = []
  for (let k = 0; k < bounds.length - 1; k++) {
    const from = segs[bounds[k]].from
    const to = segs[bounds[k + 1] - 1].to
    const ws = words.slice(from, to)
    out.push({
      start: k === 0 ? 0 : Math.round(edited(ws[0].start)),
      sourceStart: ws[0].start,
      title: heuristicChapterTitle(ws, spaced),
      text: joinText(ws, spaced),
    })
  }
  return out
}

/** `m:ss` (or `h:mm:ss` when the video is an hour or longer). */
export function chapterStamp(sec: number, total = sec): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return total >= 3600 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/** YouTube-ready chapter list, one `0:00 Title` per line. */
export function chapterText(chapters: readonly Pick<AiChapter, 'start' | 'title'>[]): string {
  const total = chapters.at(-1)?.start ?? 0
  return chapters.map((c) => `${chapterStamp(c.start, total)} ${c.title}`).join('\n')
}

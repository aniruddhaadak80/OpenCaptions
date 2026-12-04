/**
 * Auto chapters and a YouTube description with timestamps, fully on-device.
 *
 * Boundaries come from a TextTiling-style topic-shift score between neighbouring sentence
 * windows, plus long pauses and discourse markers ("now", "next", "এবার", "अब"…), placed greedily
 * with YouTube's rules in mind (first chapter at 0:00, at least 3 chapters, each ≥ 10 s).
 * Titles are heuristic; an optional local LLM may rewrite them (`chapterTitlePrompt` +
 * `parseChapterTitle`), and anything that doesn't look like a title is ignored.
 *
 * Times are on the edited timeline (after cuts), i.e. what the exported video shows.
 */
import { sourceToEditedTime } from '../engine/cutlist'
import type { TimeRange } from '../engine/types'
import type { Word } from '../engine/types'
import { STOPWORDS } from '../ai/lexicon'
import { clampTitle, suggestMetadata, topTerms } from '../ai/metadata'
import { joinText, splitSegments, type Segment } from '../ai/segments'

export interface Chapter {
  /** Start on the edited timeline, in seconds (first chapter is always 0). */
  start: number
  /** Start in source-media seconds (for seeking the preview). */
  sourceStart: number
  title: string
  /** Transcript of the chapter (for LLM titling and the UI). */
  text: string
}

export interface ChapterOptions {
  /** Join words with spaces (false for zh/ja/th). */
  spaced?: boolean
  /** Minimum chapter length on the edited timeline (YouTube requires 10 s). */
  minLen?: number
  /** Force a chapter count (otherwise ~1 per 75 s, 3..12). */
  count?: number
  /** Title for the first chapter (e.g. a localised "Intro"); default: heuristic. */
  introTitle?: string
}

const MARKERS = [
  'now',
  'next',
  'so',
  'okay',
  'ok',
  'alright',
  'first',
  'second',
  'third',
  'finally',
  'lastly',
  'step',
  'moving',
  'another',
  'lets',
  // Bengali
  'এবার',
  'তাহলে',
  'প্রথমে',
  'এরপর',
  'শেষে',
  // Hindi
  'अब',
  'तो',
  'पहले',
  'फिर',
  'चलिए',
  'आखिर',
]
const MARKER_SET = new Set(MARKERS)

/** Sentence segments; also ends sentences at the Bengali / Hindi danda (। ॥), which ../ai/segments doesn't. */
function sentences(words: readonly Word[], spaced: boolean): Segment[] {
  const out: Segment[] = []
  let from = 0
  for (let i = 0; i < words.length; i++) {
    if (!/[।॥]["'”’)\]]*$/u.test(words[i].text.trim()) && i < words.length - 1) continue
    for (const seg of splitSegments(words.slice(from, i + 1), { spaced, maxWords: 30 }))
      out.push({ ...seg, from: seg.from + from, to: seg.to + from })
    from = i + 1
  }
  return out
}

/** Lower-cased word without punctuation; keeps Indic vowel signs (\p{M}) so বাংলা / हिन्दी words survive. */
function norm(text: string): string {
  return text.toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
}

function bag(words: readonly Word[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const w of words) {
    const k = norm(w.text)
    if (!k || k.length < 3 || STOPWORDS.has(k)) continue
    // Crude stemming so "notification"/"notifications" match.
    const stem = k.length > 5 ? k.replace(/(ing|ed|es|s)$/u, '') : k
    m.set(stem, (m.get(stem) ?? 0) + 1)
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

/** Edited-timeline time of a source time; times inside a cut snap to the next kept moment. */
export function toEdited(t: number, kept: readonly TimeRange[]): number | null {
  if (!kept.length) return t
  const direct = sourceToEditedTime(t, kept)
  if (direct != null) return direct
  for (const r of kept) if (r.start >= t) return sourceToEditedTime(r.start, kept)
  return null
}

/** Score for starting a new chapter at each segment (index 0 unused). Exported for tests. */
export function boundaryScores(words: readonly Word[], segs: readonly Segment[], window = 3): number[] {
  const bags = segs.map((s) => bag(words.slice(s.from, s.to)))
  const merge = (from: number, to: number) => {
    const m = new Map<string, number>()
    for (let i = Math.max(0, from); i < Math.min(bags.length, to); i++) for (const [k, v] of bags[i]) m.set(k, (m.get(k) ?? 0) + v)
    return m
  }
  return segs.map((s, i) => {
    if (i === 0) return 0
    const shift = 1 - cosine(merge(i - window, i), merge(i, i + window))
    const gap = Math.max(0, s.start - segs[i - 1].end)
    const pause = Math.min(1, gap / 2)
    const first = norm(words[s.from]?.text ?? '')
    const marker = MARKER_SET.has(first) ? 1 : 0
    const question = /\?\s*$/.test(segs[i - 1].text) ? 0.3 : 0
    return 0.6 * shift + 0.25 * pause + 0.25 * marker + question * 0.5
  })
}

/** Short heuristic chapter title from the chapter's words. */
export function heuristicTitle(words: readonly Word[], spaced = true): string {
  const segs = sentences(words, spaced)
  const terms = topTerms(words, 3)
  const key = terms[0]?.toLocaleLowerCase()
  // A short sentence that carries the chapter's main term reads best.
  const short = segs
    .map((s) => s.text.replace(/[.?!…。？！।॥]+$/u, '').trim())
    .find((s) => {
      const n = spaced ? s.split(/\s+/).length : [...s].length / 2
      return n >= 2 && n <= 7 && (!key || s.toLocaleLowerCase().includes(key))
    })
  if (short) return capitalize(clampTitle(short, 48))
  if (terms.length >= 2) return capitalize(`${terms[0]} & ${terms[1].toLocaleLowerCase()}`)
  if (terms.length === 1) return capitalize(terms[0])
  return capitalize(clampTitle(joinText(words.slice(0, 6), spaced), 48))
}

function capitalize(s: string): string {
  return s ? s[0].toLocaleUpperCase() + s.slice(1) : s
}

/**
 * Chapters for the caption words (source time, already cut-filtered). `kept` maps source to
 * edited time; pass [] when nothing is cut.
 */
export function buildChapters(words: readonly Word[], kept: readonly TimeRange[], opts: ChapterOptions = {}): Chapter[] {
  if (!words.length) return []
  const spaced = opts.spaced ?? true
  const minLen = opts.minLen ?? 10
  const segs = sentences(words, spaced)
  const edited = segs.map((s) => toEdited(s.start, kept))
  const lastWord = words[words.length - 1]
  const total = toEdited(lastWord.end, kept) ?? (kept.length ? kept.reduce((n, r) => n + r.end - r.start, 0) : lastWord.end)
  const want = opts.count ?? Math.round(Math.min(12, Math.max(3, total / 75)))
  const maxByLen = Math.max(1, Math.floor(total / minLen))
  const k = Math.max(1, Math.min(want, maxByLen, segs.length))

  const scores = boundaryScores(words, segs)
  const order = scores
    .map((s, i) => ({ s, i }))
    .filter(({ i }) => i > 0 && edited[i] != null)
    .sort((a, b) => b.s - a.s || a.i - b.i)
  const chosen: number[] = [0]
  const ok = (i: number) => {
    const t = edited[i] as number
    if (t < minLen || total - t < minLen) return false
    return chosen.every((c) => Math.abs((edited[c] ?? 0) - t) >= minLen)
  }
  for (const { i } of order) {
    if (chosen.length >= k) break
    if (ok(i)) chosen.push(i)
  }
  // Too few strong boundaries: fill evenly so long videos still get useful chapters.
  if (chosen.length < k) {
    for (let n = 1; n < k && chosen.length < k; n++) {
      const target = (total * n) / k
      let best = -1
      let bestD = Infinity
      for (let i = 1; i < segs.length; i++) {
        if (edited[i] == null || chosen.includes(i) || !ok(i)) continue
        const d = Math.abs((edited[i] as number) - target)
        if (d < bestD) {
          bestD = d
          best = i
        }
      }
      if (best > 0) chosen.push(best)
    }
  }
  chosen.sort((a, b) => a - b)

  return chosen.map((segIdx, n) => {
    const from = segs[segIdx].from
    const to = n + 1 < chosen.length ? segs[chosen[n + 1]].from : words.length
    const slice = words.slice(from, to)
    const title = n === 0 && opts.introTitle ? opts.introTitle : heuristicTitle(slice, spaced)
    return {
      start: n === 0 ? 0 : Math.floor(edited[segIdx] as number),
      sourceStart: n === 0 ? (kept[0]?.start ?? 0) : segs[segIdx].start,
      title,
      text: joinText(slice, spaced),
    }
  })
}

/** `M:SS`, or `H:MM:SS` when the video is an hour or longer (YouTube's format). */
export function formatChapterTime(sec: number, total = sec): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  if (total >= 3600) return `${h}:${String(m).padStart(2, '0')}:${r}`
  return `${Math.floor(s / 60)}:${r}`
}

export type ChapterIssue = 'tooFew' | 'tooShort' | 'notZero'

/** What would stop YouTube from showing these chapters. */
export function chapterIssues(chapters: readonly Pick<Chapter, 'start'>[], total: number, minLen = 10): ChapterIssue[] {
  const out: ChapterIssue[] = []
  if (chapters.length < 3) out.push('tooFew')
  if (chapters[0] && chapters[0].start !== 0) out.push('notZero')
  const short = chapters.some((c, i) => (chapters[i + 1]?.start ?? total) - c.start < minLen)
  if (short) out.push('tooShort')
  return out
}

export function chapterList(chapters: readonly Pick<Chapter, 'start' | 'title'>[], total: number): string {
  return chapters.map((c) => `${formatChapterTime(c.start, total)} ${c.title}`).join('\n')
}

export interface DescriptionInput {
  /** Words of the whole edit (source time). */
  words: readonly Word[]
  chapters: readonly Pick<Chapter, 'start' | 'title'>[]
  total: number
  spaced?: boolean
  /** Localised "Chapters" heading. */
  chaptersHeading: string
  /** Optional LLM-written summary (validated by `parseSummary`). */
  summary?: string | null
}

/** A YouTube description: summary, chapter list with timestamps, topical hashtags. */
export function buildDescription(input: DescriptionInput): string {
  const meta = suggestMetadata(input.words, { spaced: input.spaced ?? true, genericTags: [], maxTags: 5 })
  const summary = input.summary?.trim() || meta.description
  const parts: string[] = []
  if (summary) parts.push(summary)
  if (input.chapters.length) parts.push(`${input.chaptersHeading}\n${chapterList(input.chapters, input.total)}`)
  if (meta.hashtags.length) parts.push(meta.hashtags.join(' '))
  return parts.join('\n\n')
}

// ── optional local LLM ──────────────────────────────────────────────────

type Msg = { role: 'system' | 'user'; content: string }

export function chapterTitlePrompt(text: string): Msg[] {
  return [
    {
      role: 'system',
      content:
        'You name chapters of a video. Answer with only a chapter title of 2 to 6 words in the same language as the transcript. No quotes, no numbers, no timestamps.',
    },
    { role: 'user', content: `Transcript of the chapter: "${text.slice(0, 700)}"\nChapter title:` },
  ]
}

/** Accept an LLM chapter title only if it looks like one; null otherwise. */
export function parseChapterTitle(out: string): string | null {
  const line = out
    .trim()
    .split('\n')[0]
    .replace(/^(chapter\s*(title)?\s*:?)\s*/i, '')
    .replace(/^\d+[:.)]\s*/, '')
    .replace(/^["'“”‘’*]+|["'“”‘’*.]+$/g, '')
    .trim()
  if (!line || /transcript|^sure\b|^here\b|^i\b|https?:/i.test(line)) return null
  const n = line.split(/\s+/).length
  if (n < 1 || n > 8 || line.length > 50) return null
  return capitalize(line)
}

export function summaryPrompt(text: string): Msg[] {
  return [
    {
      role: 'system',
      content:
        'You write YouTube video descriptions. Answer with only 1 or 2 plain sentences summarising the video, in the same language as the transcript. No hashtags, no emojis, no links.',
    },
    { role: 'user', content: `Transcript: "${text.slice(0, 1500)}"\nSummary:` },
  ]
}

/** Accept an LLM summary only if it is short plain prose. */
export function parseSummary(out: string): string | null {
  const s = out
    .trim()
    .replace(/^summary\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length < 20 || s.length > 320 || /https?:|#\w|transcript|^sure\b|^here\b/i.test(s)) return null
  return s
}

/**
 * Editor glue for the LLM-powered tools that aren't part of AI Clips: chapter titles and
 * "Fix this caption". Each runs the rule-based path first and only replaces its result with
 * a validated LLM answer.
 */
import { isSpaced } from '../translate'
import { splitSegments } from '../segments'
import type { LlmOptions } from '../actions'
import { getProject, uiStore, updateProject } from '../../state/store'
import { keptRanges, removedRanges, type EditorWord } from '../../timeline/edit'
import { splitChapters, type AiChapter } from './chapters'
import { readyGenerate, withFallback } from './engine'
import { rewriteWords } from './rewrite'
import { ruleFixCaption } from './rules'
import { fixCaption, titleChapters, type Source } from './tasks'

function gen(llm?: LlmOptions) {
  return llm?.enabled ? readyGenerate({ onProgress: llm.onProgress, signal: llm.signal }) : null
}

/* ───────────────────────── Chapters ───────────────────────── */

export interface ChapterResult {
  chapters: AiChapter[]
  source: Source
}

export async function generateAiChapters(llm?: LlmOptions): Promise<ChapterResult> {
  const p = getProject()
  if (!p || !p.words.length) return { chapters: [], source: 'rules' }
  const live = p.words.filter((w) => !w.cut)
  const removed = removedRanges(p.words, p.autoCuts)
  const duration = p.media?.duration ?? live.at(-1)?.end ?? 0
  const kept = keptRanges(removed, duration)
  const chapters = splitChapters(live, kept, { spaced: isSpaced(p.language) })
  const g = gen(llm)
  if (!g || chapters.length < 2) return { chapters, source: 'rules' }
  const { value: titles } = await withFallback(
    () => titleChapters(g, chapters.map((c) => c.text), p.language),
    chapters.map(() => null),
  )
  if (!titles.some(Boolean)) return { chapters, source: 'rules' }
  return { chapters: chapters.map((c, i) => (titles[i] ? { ...c, title: titles[i] as string } : c)), source: 'llm' }
}

/* ───────────────────────── Fix this caption ───────────────────────── */

export interface CaptionTarget {
  /** Ids of the live words of the sentence, in order. */
  ids: string[]
  text: string
  start: number
  end: number
}

/** The sentence holding the selected word, or the one under the playhead (live words only). */
export function captionTarget(): CaptionTarget | null {
  const p = getProject()
  if (!p) return null
  const live = p.words.filter((w) => !w.cut)
  if (!live.length) return null
  const segs = splitSegments(live, { spaced: isSpaced(p.language), maxWords: 30 })
  const ui = uiStore.get()
  let idx = ui.selectedWordId ? live.findIndex((w) => w.id === ui.selectedWordId) : -1
  if (idx < 0) {
    idx = live.findIndex((w) => w.end > ui.time)
    if (idx < 0) idx = live.length - 1
  }
  const seg = segs.find((s) => idx >= s.from && idx < s.to) ?? segs[0]
  const words = live.slice(seg.from, seg.to)
  return { ids: words.map((w) => w.id), text: seg.text, start: seg.start, end: seg.end }
}

export interface FixProposal {
  target: CaptionTarget
  fixed: string
  source: Source
}

/** Suggest a corrected caption (LLM when ready and faithful, rules otherwise). */
export async function proposeFix(target: CaptionTarget, llm?: LlmOptions): Promise<FixProposal> {
  const lang = getProject()?.language ?? 'en'
  const rules = ruleFixCaption(target.text, { lang })
  const g = gen(llm)
  if (g) {
    const { value } = await withFallback(() => fixCaption(g, target.text, lang), null)
    if (value) return { target, fixed: value, source: 'llm' }
  }
  return { target, fixed: rules, source: 'rules' }
}

/**
 * Apply a fix as one undo step. Returns false when the sentence changed since the proposal
 * (the user edited it meanwhile), so a stale suggestion never overwrites newer edits.
 */
export function applyFix(proposal: FixProposal): boolean {
  const p = getProject()
  if (!p) return false
  const { ids } = proposal.target
  const byId = new Map(p.words.map((w, i) => [w.id, i]))
  const idx = ids.map((id) => byId.get(id))
  if (idx.some((i) => i == null)) return false
  const first = idx[0] as number
  const last = idx[idx.length - 1] as number
  const span = p.words.slice(first, last + 1)
  const live = span.filter((w) => !w.cut)
  if (live.length !== ids.length || live.some((w, k) => w.id !== ids[k])) return false
  const rewritten = rewriteWords(live, proposal.fixed, `${ids[0]}~fix${Date.now().toString(36)}`)
  if (!rewritten.length) return false
  // Words the user cut inside the sentence stay where they were.
  const merged: EditorWord[] = [...rewritten, ...span.filter((w) => w.cut)].sort((a, b) => a.start - b.start)
  const keptIds = new Set(rewritten.map((w) => w.id))
  updateProject((pp) => {
    const meta = { ...pp.meta }
    for (const w of live) if (!keptIds.has(w.id)) delete meta[w.id]
    return { ...pp, words: [...pp.words.slice(0, first), ...merged, ...pp.words.slice(last + 1)], meta }
  })
  return true
}

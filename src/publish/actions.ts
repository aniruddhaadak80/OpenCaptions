/** Editor glue for chapters and the YouTube description (heuristic first, optional local LLM). */
import type { LlmOptions } from '../ai/actions'
import { generateText } from '../ai/client'
import { isSpaced } from '../ai/translate'
import { keptDuration } from '../engine/cutlist'
import type { Project } from '../state/project'
import { getProject } from '../state/store'
import { captionWords, keptRanges, removedRanges } from '../timeline/edit'
import {
  buildChapters,
  buildDescription,
  chapterTitlePrompt,
  parseChapterTitle,
  parseSummary,
  summaryPrompt,
  type Chapter,
} from './chapters'
import { joinText } from '../ai/segments'

export interface EditView {
  words: ReturnType<typeof captionWords>
  kept: ReturnType<typeof keptRanges>
  total: number
  spaced: boolean
}

export function editView(p: Project): EditView {
  const removed = removedRanges(p.words, p.autoCuts)
  const duration = p.media?.duration ?? p.words.at(-1)?.end ?? 0
  const kept = keptRanges(removed, duration)
  return { words: captionWords(p.words, removed), kept, total: keptDuration(kept), spaced: isSpaced(p.language) }
}

export async function generateChapters(opts: { introTitle: string; heading: string; llm?: LlmOptions }): Promise<{ chapters: Chapter[]; description: string; summary: string | null; llmUsed: boolean }> {
  const p = getProject()
  if (!p || !p.words.length) return { chapters: [], description: '', summary: null, llmUsed: false }
  const v = editView(p)
  let chapters = buildChapters(v.words, v.kept, { spaced: v.spaced, introTitle: opts.introTitle })
  let summary: string | null = null
  let llmUsed = false
  if (opts.llm?.enabled && chapters.length) {
    const gen = (messages: ReturnType<typeof chapterTitlePrompt>, maxNewTokens: number) =>
      generateText(messages, { device: opts.llm!.device, maxNewTokens, onProgress: opts.llm!.onProgress, signal: opts.llm!.signal })
    const titled: Chapter[] = []
    for (const [i, c] of chapters.entries()) {
      // Keep the localised "Intro" for the opening chapter.
      const llmTitle = i === 0 ? null : parseChapterTitle(await gen(chapterTitlePrompt(c.text), 16))
      titled.push(llmTitle ? { ...c, title: llmTitle } : c)
    }
    chapters = titled
    summary = parseSummary(await gen(summaryPrompt(joinText(v.words, v.spaced)), 80))
    llmUsed = true
  }
  const description = buildDescription({ words: v.words, chapters, total: v.total, spaced: v.spaced, chaptersHeading: opts.heading, summary })
  return { chapters, description, summary, llmUsed }
}

/** Rebuild the description after the user edits chapter titles. */
export function describe(chapters: readonly Chapter[], heading: string, summary?: string | null): string {
  const p = getProject()
  if (!p) return ''
  const v = editView(p)
  return buildDescription({ words: v.words, chapters, total: v.total, spaced: v.spaced, chaptersHeading: heading, summary })
}

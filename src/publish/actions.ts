/**
 * Editor glue for chapters and the YouTube description: heuristic first; when the on-device LLM
 * is opted in and downloaded (see ../ai/llm/engine.ts) it names the chapters in one validated
 * batch and writes a summary, falling back to the heuristic result on any failure.
 */
import type { LlmOptions } from '../ai/actions'
import { readyGenerate, withFallback } from '../ai/llm/engine'
import { budget, titleChapters } from '../ai/llm/tasks'
import { isSpaced } from '../ai/translate'
import { keptDuration } from '../engine/cutlist'
import type { Project } from '../state/project'
import { getProject } from '../state/store'
import { captionWords, keptRanges, removedRanges } from '../timeline/edit'
import {
  buildChapters,
  buildDescription,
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
  const gen = opts.llm?.enabled ? readyGenerate({ onProgress: opts.llm.onProgress, signal: opts.llm.signal }) : null
  if (gen && chapters.length) {
    // Keep the localised "Intro" for the opening chapter; name the rest in one batched call.
    const rest = chapters.slice(1)
    const { value: titles } = rest.length
      ? await withFallback(() => titleChapters(gen, rest.map((c) => c.text), p.language), rest.map(() => null))
      : { value: [] as (string | null)[] }
    chapters = chapters.map((c, i) => (i > 0 && titles[i - 1] ? { ...c, title: titles[i - 1] as string } : c))
    const { value: s } = await withFallback(
      async () => parseSummary(await gen(summaryPrompt(joinText(v.words, v.spaced)), { maxNewTokens: budget(80, p.language) })),
      null,
    )
    summary = s
    llmUsed = titles.some(Boolean) || summary != null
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

import { getProject, updateProject } from '../state/store'
import type { EditorWord } from '../timeline/edit'
import { alignScript, type AlignStats } from './align'

/** Largest script accepted (characters); ~150k words, far beyond a long video. */
export const MAX_SCRIPT_CHARS = 1_000_000

/** Last script per project for this session, so it survives an undo of the alignment. */
const drafts = new Map<string, { text: string; lineBreaks: boolean }>()

export function scriptDraft(projectId: string | undefined): { text: string; lineBreaks: boolean } | null {
  return (projectId && drafts.get(projectId)) || null
}

export function saveScriptDraft(projectId: string, text: string, lineBreaks: boolean): void {
  drafts.set(projectId, { text: text.slice(0, MAX_SCRIPT_CHARS), lineBreaks })
}

/**
 * Align `text` to the open project's words and apply it as one undoable edit.
 * Returns the alignment stats, or null when there is nothing to align to.
 */
export function applyScript(text: string, opts: { lineBreaks?: boolean } = {}): AlignStats | null {
  const p = getProject()
  if (!p || !p.words.length || !text.trim()) return null
  const res = alignScript<EditorWord>(p.words, text.slice(0, MAX_SCRIPT_CHARS), { language: p.language ?? undefined, lineBreaks: opts.lineBreaks })
  saveScriptDraft(p.id, text, !!opts.lineBreaks)
  const ids = new Set(res.words.map((w) => w.id))
  updateProject((pp) => ({
    ...pp,
    words: res.words,
    // Drop styling for ids that no longer exist (defensive: ASR ids are kept by the alignment).
    meta: Object.fromEntries(Object.entries(pp.meta).filter(([id]) => ids.has(id))),
    script: { text: text.slice(0, MAX_SCRIPT_CHARS), lineBreaks: !!opts.lineBreaks },
  }))
  return res.stats
}

/** Remove the review marks ("looks right"). Undoable. */
export function clearScriptMarks(): void {
  updateProject((p) => (p.words.some((w) => w.script) ? { ...p, words: p.words.map((w) => (w.script ? { ...w, script: undefined } : w)) } : p))
}

/** Count of words still marked for review. */
export function scriptMarkCounts(words: readonly EditorWord[]): { low: number; adlib: number } {
  let low = 0
  let adlib = 0
  for (const w of words) {
    if (w.script === 'low') low++
    else if (w.script === 'adlib') adlib++
  }
  return { low, adlib }
}

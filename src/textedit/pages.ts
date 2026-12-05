import type { CaptionStyle } from '../captions/types'
import type { CaptionPage, Word } from '../engine'
import { buildPages } from '../render/captions'
import type { EditorWord } from '../timeline/edit'
import { applyLineEdits } from './model'

/**
 * A new speaker always starts a new caption: mark the first word of each speaker turn as a
 * line split (unless the user already set a split / join there).
 */
export function markSpeakerBreaks<W extends Word>(words: readonly W[]): W[] {
  let changed = false
  const out = words.map((w, i) => {
    const prev = words[i - 1]
    if (!prev || !w.speaker || !prev.speaker || w.speaker === prev.speaker || (w as EditorWord).brk) return w
    changed = true
    return { ...w, brk: 'split' as const }
  })
  return changed ? out : (words as W[])
}

/** Caption pages with the user's manual split/merge line edits applied (preview + export). */
export function buildEditedPages(words: readonly Word[], style: CaptionStyle, language?: string): CaptionPage[] {
  return applyLineEdits(buildPages(markSpeakerBreaks(words), style, language), language)
}

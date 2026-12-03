import { useMemo } from 'react'
import { getPreset } from '../captions/presets'
import { useProject } from '../state/store'
import { buildEditedPages } from '../textedit/pages'
import { captionWords, keptDuration, keptRanges, removedRanges } from '../timeline/edit'

/** Memoised edit derived from the open project (removed/kept ranges, caption pages). */
export function useEdit() {
  const words = useProject((p) => p.words)
  const autoCuts = useProject((p) => p.autoCuts)
  const styleId = useProject((p) => p.styleId)
  const language = useProject((p) => p.language)
  const duration = useProject((p) => p.media?.duration ?? 0)
  return useMemo(() => {
    const removed = removedRanges(words, autoCuts)
    const kept = keptRanges(removed, duration)
    const style = getPreset(styleId)
    const pages = buildEditedPages(captionWords(words, removed), style, language ?? undefined)
    return { removed, kept, style, pages, duration, editedDuration: keptDuration(kept) }
  }, [words, autoCuts, styleId, language, duration])
}

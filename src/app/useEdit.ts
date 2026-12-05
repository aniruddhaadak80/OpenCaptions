import { useMemo } from 'react'
import { getPreset } from '../captions/presets'
import { useProject } from '../state/store'
import { buildEditedPages } from '../textedit/pages'
import { captionWords, keptDuration, keptRanges, removedRanges } from '../timeline/edit'
import { censoredIds, censorOf, maskCaptionWords } from '../censor'
import { applyScript, applyScriptToCues, scriptSettingsOf } from '../translit'
import { useSpellingDict } from '../translit/dictionary'
import { emojiEnabled } from '../captions/overlays'

/** Memoised edit derived from the open project (removed/kept ranges, caption pages). */
export function useEdit() {
  const words = useProject((p) => p.words)
  const autoCuts = useProject((p) => p.autoCuts)
  const styleId = useProject((p) => p.styleId)
  const language = useProject((p) => p.language)
  const duration = useProject((p) => p.media?.duration ?? 0)
  const censor = useProject((p) => p.censor)
  const captionScript = useProject((p) => p.captionScript)
  const cues = useProject((p) => p.subtitles)
  const userDict = useSpellingDict()
  const autoEmoji = useProject((p) => p.overlays?.autoEmoji)
  return useMemo(() => {
    const removed = removedRanges(words, autoCuts)
    const kept = keptRanges(removed, duration)
    const preset = getPreset(styleId)
    // Overlays → keyword emoji can force the style's emoji on or off.
    const emoji = emojiEnabled({ autoEmoji }, preset.emoji)
    const style = emoji === preset.emoji ? preset : { ...preset, emoji }
    const cs = censorOf({ censor })
    const censored = censoredIds(words, cs)
    const scriptCtx = { settings: scriptSettingsOf({ captionScript }), userDict, language }
    const shown = applyScript(captionWords(words, removed), scriptCtx)
    const subtitles = applyScriptToCues(cues, scriptCtx)
    const pages = buildEditedPages(maskCaptionWords(shown, censored, cs.mode), style, language ?? undefined)
    return { removed, kept, style, pages, duration, editedDuration: keptDuration(kept), censored, censorMode: cs.mode, subtitles }
  }, [words, autoCuts, styleId, language, duration, censor, captionScript, cues, userDict, autoEmoji])
}

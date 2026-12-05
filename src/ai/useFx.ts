import { useMemo } from 'react'
import { useEdit } from '../app/useEdit'
import { useProject } from '../state/store'
import { captionWords } from '../timeline/edit'
import { sfxEvents } from '../sfx/events'
import { previewCues } from '../sfx/preview'
import { buildFxPlan, fxOf } from './fx'
import { isSpaced } from './translate'
import { useBeatPlan } from '../beat/useBeat'
import { withBeatFx } from '../beat/apply'

/** The open project's AI motion plan and preview SFX cues (same inputs as the exporter's buildPlan). */
export function useFxPlan() {
  const edit = useEdit()
  const words = useProject((p) => p.words)
  const meta = useProject((p) => p.meta)
  const language = useProject((p) => p.language)
  const fxRaw = useProject((p) => p.fx)
  const beat = useBeatPlan()
  return useMemo(() => {
    const fx = fxOf({ fx: fxRaw })
    const base = buildFxPlan({ fx, words: captionWords(words, edit.removed), meta, styleEmphasis: edit.style.emphasis, spaced: isSpaced(language) })
    const plan = withBeatFx(base, beat.plan, beat.beat, edit.kept)
    const cues = fx.sfx.enabled ? previewCues(sfxEvents(edit.kept, plan?.zooms ?? []), edit.kept) : []
    return { plan, cues, volume: fx.sfx.volume }
  }, [edit, words, meta, language, fxRaw, beat])
}

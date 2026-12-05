import { useMemo } from 'react'
import { useEdit } from '../app/useEdit'
import { useProject } from '../state/store'
import { beatPlanFor } from './apply'
import { beatOf } from './settings'

/** The open project's beat plan (same inputs as the exporter's deriveEdit). */
export function useBeatPlan() {
  const edit = useEdit()
  const id = useProject((p) => p.id)
  const audio = useProject((p) => p.audio)
  const raw = useProject((p) => p.beat)
  return useMemo(() => {
    const beat = beatOf({ beat: raw })
    return { beat, plan: beatPlanFor({ id, audio, beat: raw }, edit.kept, edit.editedDuration) }
  }, [id, audio, raw, edit.kept, edit.editedDuration])
}

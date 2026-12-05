import { useMemo } from 'react'
import { useEdit } from '../app/useEdit'
import { useProject } from '../state/store'
import { captionWords } from '../timeline/edit'
import { buildMulticamPlan, buildSpeakerCaptionPlan } from './plan'

/** The open project's speaker caption looks and multicam shot list (same inputs as the exporter). */
export function useSpeakerPlan() {
  const edit = useEdit()
  const words = useProject((p) => p.words)
  const speakers = useProject((p) => p.speakers)
  return useMemo(() => {
    const live = captionWords(words, edit.removed)
    return { captions: buildSpeakerCaptionPlan({ speakers }, live), multicam: buildMulticamPlan({ speakers }, live, edit.duration) }
  }, [edit, words, speakers])
}

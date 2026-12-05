import type { Project } from '../state/project'
import { renameSpeaker } from '../textedit/model'
import { speakersOf } from './types'

/** Rename a speaker everywhere: every word, and their look / seat / camera. */
export function renameSpeakerEverywhere(p: Project, from: string, to: string): Project {
  const name = to.trim()
  if (!name || name === from) return p
  const words = renameSpeaker(p.words, from, name)
  if (!p.speakers?.profiles?.[from]) return { ...p, words }
  const s = speakersOf(p)
  const profiles = { ...s.profiles }
  // Renaming onto an existing speaker merges them; the target keeps its own look.
  if (!profiles[name]) profiles[name] = profiles[from]
  delete profiles[from]
  return { ...p, words, speakers: { ...s, profiles } }
}

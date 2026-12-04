import type { EngineProgress } from '../engine/types'
import { getProject, updateProject } from '../state/store'
import type { Project } from '../state/project'
import { scriptSettingsOf, type ScriptMode, type ScriptSettings } from './index'
import { getDict } from './dictionary'
import { nativeWordsNeedingModel } from './translit'
import { transliterateWithModel } from './xlit-client'

function patch(fn: (s: ScriptSettings) => ScriptSettings, opts?: { undoable?: boolean }): void {
  updateProject((p) => ({ ...p, captionScript: fn(scriptSettingsOf(p)) }), opts)
}

export function setScriptMode(mode: ScriptMode): void {
  patch((s) => ({ ...s, mode }))
}

/** Native-script words in the captions and the bilingual line that the model hasn't seen yet. */
export function pendingModelWords(p: Pick<Project, 'words' | 'subtitles' | 'captionScript'>): { word: string; lang: 'bn' | 'hi' }[] {
  const known = scriptSettingsOf(p).model ?? {}
  const texts = [...p.words.map((w) => w.text), ...(p.subtitles ?? []).map((c) => c.text)]
  return nativeWordsNeedingModel(texts, getDict()).filter((w) => !Object.hasOwn(known, w.word))
}

/**
 * Turn on AI spelling: run IndicXlit (downloaded once, ~13 MB) over every native word the
 * built-in list doesn't cover and keep the results in the project. Resolves with the number
 * of new words spelled.
 */
export async function refineSpellingWithAi(onProgress: (p: EngineProgress) => void, signal?: AbortSignal): Promise<number> {
  const p = getProject()
  if (!p) return 0
  const todo = pendingModelWords(p)
  if (!todo.length) {
    patch((s) => ({ ...s, ai: true, mode: 'roman' }))
    return 0
  }
  const out = await transliterateWithModel(todo, onProgress, signal)
  const add: Record<string, string> = {}
  todo.forEach((w, i) => {
    const r = out[i]
    if (r) add[w.word] = r
  })
  patch((s) => ({ ...s, ai: true, mode: 'roman', model: { ...(s.model ?? {}), ...add } }))
  return Object.keys(add).length
}

export function setScriptAi(on: boolean): void {
  patch((s) => ({ ...s, ai: on }))
}

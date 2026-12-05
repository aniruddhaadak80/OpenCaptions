/** Editor glue for templates: every apply is one undo step. */
import { suggestMetadata, clampTitle } from '../ai/metadata'
import { isSpaced } from '../ai/translate'
import type { Project } from '../state/project'
import { getProject, updateProject } from '../state/store'
import { applyTemplate, lookFromProject } from './apply'
import { saveTemplate } from './io'
import type { Template } from './types'

/** The transcript's strongest hook, short enough for a title card (empty without a transcript). */
export function hookTitleFor(p: Pick<Project, 'words' | 'language'>): string {
  const words = p.words.filter((w) => !w.cut)
  if (!words.length) return ''
  const title = suggestMetadata(words, { spaced: isSpaced(p.language) }).titles[0] ?? ''
  return clampTitle(title, 42)
}

export function applyTemplateNow(tpl: Pick<Template, 'id' | 'look'>): void {
  const p = getProject()
  if (!p) return
  const hookTitle = tpl.look.title.enabled ? hookTitleFor(p) : ''
  updateProject((pp) => applyTemplate(pp, tpl, { hookTitle }))
}

export function saveCurrentAsTemplate(name: string): Template | null {
  const p = getProject()
  if (!p) return null
  const clean = name.trim().slice(0, 60) || 'My template'
  const t = saveTemplate({ name: clean, niche: 'custom', tagline: '', tags: [], sample: 'This changes everything', hue: 260, look: lookFromProject(p) })
  updateProject((pp) => ({ ...pp, templateId: t.id }), { undoable: false })
  return t
}

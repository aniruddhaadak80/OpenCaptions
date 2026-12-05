/**
 * Pure template <-> project mapping. `applyTemplate` returns a new project (the caller wraps it
 * in one `updateProject`, so a whole look is a single undo step); `lookFromProject` captures the
 * current look so the user can save it as their own template.
 */
import { audioOf } from '../audio/settings'
import { fxOf } from '../ai/fx'
import { getPreset } from '../captions/presets'
import { resolveOverlays } from '../captions/overlays'
import type { Project } from '../state/project'
import type { Template, TemplateLook } from './types'

export interface ApplyOptions {
  /** Hook title used when the template shows a title card and the project has no title text yet. */
  hookTitle?: string
}

export function applyTemplate(p: Project, tpl: Pick<Template, 'id' | 'look'>, opts: ApplyOptions = {}): Project {
  const look = tpl.look
  const o = resolveOverlays(p.overlays)
  const fx = fxOf(p)
  const audio = audioOf(p)
  const styleId = getPreset(look.styleId).id === look.styleId ? look.styleId : p.styleId
  const titleText = o.title.text.trim() ? o.title.text : (opts.hookTitle ?? '').trim()
  // A music file the user uploaded is kept; the template only sets level and ducking then.
  const keepFile = audio.music.source.kind === 'file'
  return {
    ...p,
    templateId: tpl.id,
    styleId,
    brand: {
      ...p.brand,
      fontFamily: look.brand.fontFamily,
      textColor: look.brand.textColor,
      activeColor: look.brand.activeColor,
      emphasisColor: look.brand.emphasisColor,
      positionY: look.brand.positionY,
      positionX: 0.5,
      scale: look.brand.scale,
      safeZone: look.brand.safeZone,
    },
    overlays: {
      ...o,
      progress: { ...look.progress },
      title: { ...look.title, text: titleText },
    },
    fx: { ...fx, zoom: { ...look.zoom }, sfx: { ...look.sfx } },
    audio: {
      ...audio,
      music: {
        ...audio.music,
        enabled: look.music.enabled,
        source: keepFile ? audio.music.source : { kind: 'bed', id: look.music.bed },
        volumeDb: look.music.volumeDb,
        duck: look.music.duck,
      },
    },
    cutSettings: { ...p.cutSettings, silences: look.cuts.silences, fillers: look.cuts.fillers },
  }
}

/** The look of the open project, to save as a custom template. */
export function lookFromProject(p: Project): TemplateLook {
  const o = resolveOverlays(p.overlays)
  const fx = fxOf(p)
  const audio = audioOf(p)
  const { text: _text, ...title } = o.title
  return {
    styleId: p.styleId,
    brand: {
      fontFamily: p.brand.fontFamily,
      textColor: p.brand.textColor,
      activeColor: p.brand.activeColor,
      emphasisColor: p.brand.emphasisColor,
      positionY: p.brand.positionY,
      scale: p.brand.scale,
      safeZone: p.brand.safeZone,
    },
    progress: { ...o.progress },
    title,
    zoom: { ...fx.zoom },
    sfx: { ...fx.sfx },
    music: {
      enabled: audio.music.enabled,
      bed: audio.music.source.kind === 'bed' ? audio.music.source.id : 'lofi',
      volumeDb: audio.music.volumeDb,
      duck: audio.music.duck,
    },
    cuts: { silences: p.cutSettings.silences, fillers: p.cutSettings.fillers },
  }
}

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')

/**
 * Filter templates for the gallery. Every query term must match the name, tagline, niche, tags,
 * style id or any of the extra (localised) strings returned by `extra`.
 */
export function searchTemplates(
  list: readonly Template[],
  query: string,
  opts: { niche?: Template['niche'] | 'all' | 'mine'; extra?: (t: Template) => string } = {},
): Template[] {
  const terms = fold(query).split(/\s+/).filter(Boolean)
  const niche = opts.niche ?? 'all'
  return list.filter((t) => {
    if (niche === 'mine' && t.builtin) return false
    if (niche !== 'all' && niche !== 'mine' && t.niche !== niche) return false
    if (!terms.length) return true
    const hay = fold([t.name, t.tagline, t.niche, t.look.styleId, ...t.tags, opts.extra?.(t) ?? ''].join(' '))
    return terms.every((term) => hay.includes(term))
  })
}

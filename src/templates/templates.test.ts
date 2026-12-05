import { beforeEach, describe, expect, it } from 'vitest'
import { getPreset } from '../captions/presets'
import { en } from '../i18n/en'
import { createProject, type Project } from '../state/project'
import { getProject, loadProject, undo, updateProject } from '../state/store'
import { applyTemplate, lookFromProject, searchTemplates } from './apply'
import { applyTemplateNow, hookTitleFor, saveCurrentAsTemplate } from './actions'
import { BUILTIN_TEMPLATES, getBuiltinTemplate, makeLook } from './builtins'
import {
  _resetTemplateCache,
  allTemplates,
  deleteTemplate,
  listSavedTemplates,
  MAX_TEMPLATE_FILE_BYTES,
  parseTemplateFile,
  saveTemplate,
  sanitizeLook,
  templateFile,
  templateFileName,
} from './io'
import { NICHES, TEMPLATE_KIND } from './types'

const media = { name: 'clip.mp4', type: 'video/mp4', size: 1, width: 1080, height: 1920, duration: 30 }

function project(): Project {
  const p = createProject(media)
  const text = 'Here is the secret nobody tells you about saving money. It works every single time.'.split(' ')
  return { ...p, words: text.map((w, i) => ({ id: `w${i}`, text: w, start: i * 0.4, end: i * 0.4 + 0.35 })) }
}

describe('built-in templates', () => {
  it('ships at least 12 templates covering every niche, with valid styles and unique ids', () => {
    expect(BUILTIN_TEMPLATES.length).toBeGreaterThanOrEqual(12)
    expect(new Set(BUILTIN_TEMPLATES.map((t) => t.id)).size).toBe(BUILTIN_TEMPLATES.length)
    for (const n of NICHES) expect(BUILTIN_TEMPLATES.some((t) => t.niche === n), n).toBe(true)
    for (const t of BUILTIN_TEMPLATES) {
      expect(getPreset(t.look.styleId).id, t.id).toBe(t.look.styleId)
      expect(t.builtin).toBe(true)
      // Every built-in survives its own validation unchanged (so export -> import is lossless).
      expect(sanitizeLook(JSON.parse(JSON.stringify(t.look)))).toEqual(t.look)
    }
  })

  it('has a translated name and tagline for each built-in', () => {
    const keys = en as Record<string, string>
    for (const t of BUILTIN_TEMPLATES) {
      expect(keys[`tpl.${t.id}`], t.id).toBeTruthy()
      expect(keys[`tpl.${t.id}.d`], t.id).toBeTruthy()
    }
    for (const n of [...NICHES, 'custom']) expect(keys[`templates.niche.${n}`], n).toBeTruthy()
  })

  it('includes Bengali and Hindi creator looks', () => {
    expect(getBuiltinTemplate('bangla-creator')?.sample).toMatch(/[\u0980-\u09ff]/)
    expect(getBuiltinTemplate('hindi-creator')?.sample).toMatch(/[\u0900-\u097f]/)
  })
})

describe('applyTemplate', () => {
  it('sets style, brand, overlays, zoom, SFX, music, safe zone and cut switches in one go', () => {
    const tpl = getBuiltinTemplate('gaming-hype')!
    const next = applyTemplate(project(), tpl, { hookTitle: 'No way he hit that' })
    expect(next.templateId).toBe('gaming-hype')
    expect(next.styleId).toBe('arcade')
    expect(next.brand.safeZone).toBe('tiktok')
    expect(next.brand.scale).toBeCloseTo(1.1)
    expect(next.fx?.zoom).toEqual({ enabled: true, intensity: 0.85 })
    expect(next.fx?.sfx.enabled).toBe(true)
    expect(next.audio?.music).toMatchObject({ enabled: true, source: { kind: 'bed', id: 'upbeat' }, volumeDb: -22, duck: true })
    expect(next.overlays?.title).toMatchObject({ enabled: true, text: 'No way he hit that', look: 'pill' })
    expect(next.cutSettings).toMatchObject({ silences: true, fillers: true })
  })

  it('keeps the user title text, an uploaded music file and unrelated settings', () => {
    const base = project()
    const p: Project = {
      ...base,
      overlays: { stickers: [{ id: 's', content: '🔥', x: 0.5, y: 0.5, size: 0.1, start: 0, end: null, animation: 'pop' }], progress: { enabled: false, position: 'bottom', color: '#fff', track: '', thickness: 0.01 }, title: { enabled: true, text: 'Mine', look: 'pill', y: 0.2, color: '#000', background: '#fff', duration: 0 }, lottie: [], autoEmoji: 'style', animatedEmoji: false },
      audio: {
        denoise: { enabled: true, strength: 0.7 },
        loudness: { target: '-14', truePeak: -1 },
        music: { enabled: true, source: { kind: 'file', name: 'song.mp3', at: 5 }, volumeDb: -10, duck: false, duckDb: 9, fadeIn: 1, fadeOut: 2 },
      },
      brand: { ...base.brand, showSafeZone: true },
    }
    const next = applyTemplate(p, getBuiltinTemplate('news-brief')!, { hookTitle: 'Ignored' })
    expect(next.overlays?.title.text).toBe('Mine')
    expect(next.overlays?.stickers).toHaveLength(1)
    expect(next.audio?.music.source).toEqual({ kind: 'file', name: 'song.mp3', at: 5 })
    // News brief has no music: the bed switches off, denoise and loudness stay.
    expect(next.audio?.music.enabled).toBe(false)
    expect(next.audio?.denoise.enabled).toBe(true)
    expect(next.audio?.loudness.target).toBe('-14')
    expect(next.brand.showSafeZone).toBe(true)
    expect(next.words).toBe(p.words)
  })

  it('round-trips a project look through lookFromProject', () => {
    const p = applyTemplate(project(), getBuiltinTemplate('product-demo')!)
    const look = lookFromProject(p)
    const again = applyTemplate(project(), { id: 'x', look })
    expect(lookFromProject(again)).toEqual(look)
    expect(look.styleId).toBe('ali-pill')
  })

  it('is a single undo step in the editor and fills the title card with the transcript hook', () => {
    loadProject(project())
    const before = getProject()!
    applyTemplateNow(getBuiltinTemplate('hindi-creator')!)
    const after = getProject()!
    expect(after.styleId).toBe('hormozi-box')
    expect(after.overlays?.title.text.length).toBeGreaterThan(5)
    expect(after.overlays?.title.text).toBe(hookTitleFor(before))
    undo()
    expect(getProject()!.styleId).toBe(before.styleId)
    expect(getProject()!.templateId).toBeUndefined()
  })
})

describe('template files', () => {
  it('exports and re-imports templates without loss', () => {
    const list = BUILTIN_TEMPLATES.slice(0, 3)
    const res = parseTemplateFile(templateFile(list))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.templates).toHaveLength(3)
    expect(res.templates[0].look).toEqual(list[0].look)
    expect(res.templates[0].name).toBe(list[0].name)
    expect(JSON.parse(templateFile(list)).kind).toBe(TEMPLATE_KIND)
  })

  it('rejects broken, foreign, future and oversized files', () => {
    expect(parseTemplateFile('{nope')).toEqual({ ok: false, error: 'json' })
    expect(parseTemplateFile(JSON.stringify({ kind: 'opencaptions/brand-kit', version: 1, kits: [] }))).toEqual({ ok: false, error: 'kind' })
    expect(parseTemplateFile(JSON.stringify({ kind: TEMPLATE_KIND, version: 99, templates: [] }))).toEqual({ ok: false, error: 'version' })
    expect(parseTemplateFile(JSON.stringify({ kind: TEMPLATE_KIND, version: 1, templates: [{ look: { styleId: 'does-not-exist' } }] }))).toEqual({
      ok: false,
      error: 'empty',
    })
    expect(parseTemplateFile('x'.repeat(MAX_TEMPLATE_FILE_BYTES + 1))).toEqual({ ok: false, error: 'size' })
  })

  it('clamps values and drops unsafe colours and unknown keys', () => {
    const res = parseTemplateFile(
      JSON.stringify({
        kind: TEMPLATE_KIND,
        version: 1,
        templates: [
          {
            name: 'Hack <img src=x onerror=alert(1)>',
            niche: 'evil',
            tags: ['ok', '<script>', 'x'.repeat(50)],
            hue: 9999,
            extra: 'dropped',
            look: {
              styleId: 'neon',
              brand: { textColor: 'url(javascript:alert(1))', activeColor: '#ff0000', positionY: 7, scale: -3, safeZone: 'myspace' },
              zoom: { enabled: 'yes', intensity: 5 },
              sfx: { enabled: true, volume: -1 },
              music: { enabled: true, bed: '../../etc/passwd', volumeDb: 50 },
              progress: { enabled: true, color: 'expression(alert(1))', thickness: 9 },
            },
          },
        ],
      }),
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const t = res.templates[0]
    expect(t).not.toHaveProperty('extra')
    expect(t.niche).toBe('custom')
    expect(t.tags).toEqual(['ok'])
    expect(t.hue).toBe(360)
    expect(t.look.brand.textColor).toBeNull()
    expect(t.look.brand.activeColor).toBe('#ff0000')
    expect(t.look.brand.positionY).toBe(0.95)
    expect(t.look.brand.scale).toBe(0.5)
    expect(t.look.brand.safeZone).toBe('tiktok')
    expect(t.look.zoom).toEqual({ enabled: false, intensity: 1 })
    expect(t.look.sfx).toEqual({ enabled: true, volume: 0 })
    expect(t.look.music).toMatchObject({ enabled: true, bed: 'lofi', volumeDb: 0 })
    expect(t.look.progress.color).toBe('#FACC15')
    expect(t.look.progress.thickness).toBe(0.03)
  })

  it('makes safe file names', () => {
    expect(templateFileName('My Podcast Look!')).toBe('my-podcast-look.octemplate.json')
    expect(templateFileName('বাংলা লুক')).toBe('বাংলা-লুক.octemplate.json')
    expect(templateFileName('***')).toBe('template.octemplate.json')
  })
})

describe('saved templates', () => {
  beforeEach(() => {
    localStorage.clear()
    _resetTemplateCache()
  })

  it('saves, overwrites by name, lists after a reload and deletes', () => {
    const look = makeLook({ styleId: 'neon' })
    const a = saveTemplate({ name: 'Mine', niche: 'custom', tagline: '', tags: [], sample: 'Hi', hue: 10, look })
    saveTemplate({ name: 'mine', niche: 'custom', tagline: 'v2', tags: [], sample: 'Hi', hue: 10, look })
    expect(listSavedTemplates()).toHaveLength(1)
    expect(listSavedTemplates()[0].id).toBe(a.id)
    _resetTemplateCache()
    expect(listSavedTemplates()[0].tagline).toBe('v2')
    expect(allTemplates().length).toBe(BUILTIN_TEMPLATES.length + 1)
    deleteTemplate(a.id)
    expect(listSavedTemplates()).toHaveLength(0)
  })

  it('ignores tampered storage entries', () => {
    localStorage.setItem(
      'oc:templates',
      JSON.stringify([{ id: 'podcast-clip', name: 'Shadow', look: makeLook({ styleId: 'neon' }) }, { id: 'my-ok', name: 'Ok', look: makeLook({ styleId: 'neon' }) }, 'junk']),
    )
    _resetTemplateCache()
    expect(listSavedTemplates().map((t) => t.id)).toEqual(['my-ok'])
  })

  it('saves the open project as a template', () => {
    loadProject(project())
    updateProject((p) => ({ ...p, styleId: 'cyber' }))
    const t = saveCurrentAsTemplate('  Cyber look  ')!
    expect(t.name).toBe('Cyber look')
    expect(t.look.styleId).toBe('cyber')
    expect(getProject()!.templateId).toBe(t.id)
  })
})

describe('searchTemplates', () => {
  it('filters by niche, own templates and every query term', () => {
    expect(searchTemplates(BUILTIN_TEMPLATES, '', { niche: 'indic' }).map((t) => t.id)).toEqual(['bangla-creator', 'hindi-creator'])
    expect(searchTemplates(BUILTIN_TEMPLATES, 'podcast lofi').map((t) => t.id)).toEqual(['podcast-clip'])
    expect(searchTemplates(BUILTIN_TEMPLATES, 'বাংলা').map((t) => t.id)).toEqual(['bangla-creator'])
    expect(searchTemplates(BUILTIN_TEMPLATES, '', { niche: 'mine' })).toEqual([])
    expect(searchTemplates(BUILTIN_TEMPLATES, 'zzz-nothing')).toEqual([])
    expect(searchTemplates(BUILTIN_TEMPLATES, 'खेल', { extra: (t) => (t.niche === 'gaming' ? 'खेल' : '') }).map((t) => t.id)).toEqual(['gaming-hype'])
  })
})

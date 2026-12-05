/**
 * Custom templates: validation of untrusted JSON (import files and localStorage), the
 * `*.octemplate.json` file format and the saved-template list.
 */
import { sanitizeBrand, sanitizeProgress, sanitizeTitle } from '../captions/brand-kits'
import { getPreset } from '../captions/presets'
import type { BedId } from '../audio/settings'
import { BUILTIN_TEMPLATES, makeLook } from './builtins'
import { NICHES, TEMPLATE_KIND, TEMPLATE_VERSION, type Template, type TemplateLook, type TemplateNiche } from './types'

const STORE_KEY = 'oc:templates'
/** Import files larger than this are rejected before parsing. */
export const MAX_TEMPLATE_FILE_BYTES = 512 * 1024
const MAX_TEMPLATES = 60
const BEDS: BedId[] = ['lofi', 'upbeat', 'ambient']

const str = (v: unknown, max = 80): string | null => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null)
const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Coerce untrusted input into a valid look (unknown keys dropped, values clamped, unknown style -> null). */
export function sanitizeLook(raw: unknown): TemplateLook | null {
  const r = rec(raw)
  const styleId = str(r.styleId, 40)
  if (!styleId || getPreset(styleId).id !== styleId) return null
  const b = sanitizeBrand(r.brand)
  const zoom = rec(r.zoom)
  const sfx = rec(r.sfx)
  const music = rec(r.music)
  const cuts = rec(r.cuts)
  const base = makeLook({ styleId })
  return {
    styleId,
    brand: {
      fontFamily: b.fontFamily,
      textColor: b.textColor,
      activeColor: b.activeColor,
      emphasisColor: b.emphasisColor,
      positionY: b.positionY,
      scale: b.scale,
      safeZone: b.safeZone,
    },
    progress: sanitizeProgress(r.progress) ?? base.progress,
    title: sanitizeTitle(r.title) ?? base.title,
    zoom: { enabled: bool(zoom.enabled, false), intensity: num(zoom.intensity, 0, 1, base.zoom.intensity) },
    sfx: { enabled: bool(sfx.enabled, false), volume: num(sfx.volume, 0, 1, base.sfx.volume) },
    music: {
      enabled: bool(music.enabled, false),
      bed: BEDS.includes(music.bed as BedId) ? (music.bed as BedId) : 'lofi',
      volumeDb: num(music.volumeDb, -40, 0, base.music.volumeDb),
      duck: bool(music.duck, true),
    },
    cuts: { silences: bool(cuts.silences, true), fillers: bool(cuts.fillers, true) },
  }
}

const TAG_RE = /^[\p{L}\p{N}&' -]{1,30}$/u

/** Validate one template-like object from a file or storage. Built-in ids are never trusted from input. */
export function sanitizeTemplate(raw: unknown, fallbackName = 'My template'): Omit<Template, 'id' | 'builtin' | 'savedAt'> | null {
  const r = rec(raw)
  const look = sanitizeLook(r.look)
  if (!look) return null
  const niche: Template['niche'] = NICHES.includes(r.niche as TemplateNiche) ? (r.niche as TemplateNiche) : 'custom'
  const tags = Array.isArray(r.tags) ? r.tags.flatMap((t) => (typeof t === 'string' && TAG_RE.test(t.trim()) ? [t.trim()] : [])).slice(0, 12) : []
  return {
    name: str(r.name, 60) ?? fallbackName,
    niche,
    tagline: str(r.tagline, 120) ?? '',
    tags,
    sample: str(r.sample, 40) ?? 'Your caption here',
    hue: Math.round(num(r.hue, 0, 360, 260)),
    look,
  }
}

export type TemplateParseResult =
  | { ok: true; templates: Omit<Template, 'id' | 'builtin' | 'savedAt'>[] }
  | { ok: false; error: 'size' | 'json' | 'kind' | 'version' | 'empty' }

/** Parse a template file: `{ kind, version, templates: [...] }` or a single template object. */
export function parseTemplateFile(text: string): TemplateParseResult {
  if (text.length > MAX_TEMPLATE_FILE_BYTES) return { ok: false, error: 'size' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'json' }
  }
  const r = rec(raw)
  if (r.kind !== TEMPLATE_KIND) return { ok: false, error: 'kind' }
  if (typeof r.version !== 'number' || r.version > TEMPLATE_VERSION) return { ok: false, error: 'version' }
  const list = Array.isArray(r.templates) ? r.templates : r.look ? [r] : []
  const templates = list.slice(0, MAX_TEMPLATES).flatMap((item, i) => {
    const t = sanitizeTemplate(item, `Template ${i + 1}`)
    return t ? [t] : []
  })
  return templates.length ? { ok: true, templates } : { ok: false, error: 'empty' }
}

/** The JSON file for a set of templates (ids and save times are local, so they are left out). */
export function templateFile(list: readonly Template[]): string {
  const templates = list.map(({ name, niche, tagline, tags, sample, hue, look }) => ({ name, niche, tagline, tags, sample, hue, look }))
  return JSON.stringify({ kind: TEMPLATE_KIND, version: TEMPLATE_VERSION, templates }, null, 2)
}

export function templateFileName(name: string): string {
  const slug = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40)
  return `${slug || 'template'}.octemplate.json`
}

// ── saved templates (localStorage) ──────────────────────────────────────

const listeners = new Set<() => void>()
let cache: Template[] | null = null
const EMPTY: Template[] = []

function read(): Template[] {
  if (cache) return cache
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORE_KEY) : null
    const list: unknown = raw ? JSON.parse(raw) : []
    cache = Array.isArray(list)
      ? list.flatMap((item) => {
          const r = rec(item)
          const id = str(r.id, 60)
          const t = sanitizeTemplate(item)
          if (!id || !id.startsWith('my-') || !t) return []
          return [{ ...t, id, builtin: false, savedAt: typeof r.savedAt === 'number' ? r.savedAt : 0 }]
        })
      : []
  } catch {
    cache = []
  }
  return cache.length ? cache : EMPTY
}

function write(list: Template[]): void {
  cache = list
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list))
  } catch {
    /* quota / private mode: keep the in-memory list */
  }
  listeners.forEach((l) => l())
}

export function listSavedTemplates(): Template[] {
  return read()
}

export function subscribeTemplates(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Save (or overwrite by name) a custom template. */
export function saveTemplate(t: Omit<Template, 'id' | 'builtin' | 'savedAt'>): Template {
  const list = read()
  const same = list.find((x) => x.name.toLowerCase() === t.name.toLowerCase())
  const id = same?.id ?? `my-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const next: Template = { ...t, id, builtin: false, savedAt: Date.now() }
  write([next, ...list.filter((x) => x.id !== id)].slice(0, MAX_TEMPLATES))
  return next
}

export function deleteTemplate(id: string): void {
  write(read().filter((t) => t.id !== id))
}

/** Built-ins followed by the user's own templates. */
export function allTemplates(): Template[] {
  return [...BUILTIN_TEMPLATES, ...read()]
}

export function findTemplate(id: string | undefined | null): Template | undefined {
  if (!id) return undefined
  return allTemplates().find((t) => t.id === id)
}

/** Test hook: forget the in-memory cache. */
export function _resetTemplateCache(): void {
  cache = null
}

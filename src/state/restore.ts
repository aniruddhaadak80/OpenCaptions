/**
 * Validation of projects restored from IndexedDB. Storage is same-origin, but every GitHub Pages
 * site of the same owner shares that origin, so a stored project is treated like an imported
 * file: core fields are checked and clamped, malformed words and ranges are dropped, and a
 * record that is not a project at all is refused. Nothing here ever reaches the DOM as HTML.
 */
import { sanitizeBrand } from '../captions/brand-kits'
import { DEFAULT_STYLE_ID } from '../captions/presets'
import { isRecord } from '../lib/worker-message'
import { clampTime, MAX_WORDS } from '../lib/limits'
import { ASPECTS, DEFAULT_REFRAME } from '../render/frame'
import { sanitizeLottieAssets, STICKER_LOTTIE_KEY } from '../stickers/lottie-file'
import type { EditorWord } from '../timeline/edit'
import type { TimeRange } from '../engine'
import { DEFAULT_CUTS, type CutSettings, type MediaInfo, type Project } from './project'
import type { ProjectSummary } from './persist'
import { sanitizeWordFixes } from '../wordfix/types'

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown, max: number, fallback = ''): string => (typeof v === 'string' ? v.slice(0, max) : fallback)

export function isProjectId(v: unknown): v is string {
  return typeof v === 'string' && ID_RE.test(v)
}

function media(v: unknown): MediaInfo | null {
  if (!isRecord(v)) return null
  const size = (x: unknown) => (finite(x) && x > 0 ? Math.min(Math.round(x), 16384) : 0)
  return {
    name: str(v.name, 255),
    type: str(v.type, 100),
    size: finite(v.size) && v.size >= 0 ? v.size : 0,
    width: size(v.width),
    height: size(v.height),
    duration: finite(v.duration) ? clampTime(v.duration) : 0,
  }
}

function word(v: unknown): EditorWord | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !v.id || typeof v.text !== 'string' || !finite(v.start) || !finite(v.end)) return null
  const start = clampTime(v.start)
  const w: EditorWord = { id: v.id.slice(0, 64), text: v.text.slice(0, 500), start, end: Math.max(start, clampTime(v.end)) }
  if (finite(v.confidence)) w.confidence = v.confidence
  if (typeof v.isFiller === 'boolean') w.isFiller = v.isFiller
  if (typeof v.cut === 'boolean') w.cut = v.cut
  if (v.brk === 'split' || v.brk === 'join') w.brk = v.brk
  if (typeof v.speaker === 'string') w.speaker = v.speaker.slice(0, 64)
  if (v.script === 'low' || v.script === 'adlib') w.script = v.script
  return w
}

function ranges(v: unknown): TimeRange[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, MAX_WORDS).flatMap((r) => (isRecord(r) && finite(r.start) && finite(r.end) && r.end > r.start ? [{ start: clampTime(r.start), end: clampTime(r.end) }] : []))
}

function cuts(v: unknown): CutSettings {
  if (!isRecord(v)) return { ...DEFAULT_CUTS }
  return {
    silences: typeof v.silences === 'boolean' ? v.silences : DEFAULT_CUTS.silences,
    fillers: typeof v.fillers === 'boolean' ? v.fillers : DEFAULT_CUTS.fillers,
    minGapSec: finite(v.minGapSec) && v.minGapSec >= 0 && v.minGapSec <= 60 ? v.minGapSec : DEFAULT_CUTS.minGapSec,
    padSec: finite(v.padSec) && v.padSec >= 0 && v.padSec <= 10 ? v.padSec : DEFAULT_CUTS.padSec,
  }
}

function reframe(v: unknown): Project['reframe'] {
  const r: Project['reframe'] = { ...DEFAULT_REFRAME }
  if (!isRecord(v)) return r
  const unit = (x: unknown, d: number) => (finite(x) && x >= 0 && x <= 1 ? x : d)
  const aspect = ASPECTS.find((a) => a.id === v.aspect)
  if (aspect) r.aspect = aspect.id
  if (v.fit === 'fill' || v.fit === 'blur') r.fit = v.fit
  r.x = unit(v.x, r.x)
  r.y = unit(v.y, r.y)
  if (finite(v.zoom) && v.zoom >= 0.5 && v.zoom <= 5) r.zoom = v.zoom
  return { ...v, ...r } as Project['reframe']
}

const CORE_KEYS = new Set(['id', 'name', 'createdAt', 'updatedAt', 'media', 'language', 'words', 'meta', 'autoCuts', 'cutSettings', 'styleId', 'brand', 'reframe', 'subtitles', 'wordFixes'])
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** A stored project, validated and clamped, or null when the record is not a project. */
export function sanitizeStoredProject(raw: unknown): Project | null {
  if (!isRecord(raw) || !isProjectId(raw.id) || !Array.isArray(raw.words)) return null
  const words = raw.words.slice(0, MAX_WORDS).flatMap((w) => word(w) ?? [])
  const meta: Project['meta'] = {}
  if (isRecord(raw.meta)) {
    for (const [k, m] of Object.entries(raw.meta)) {
      // defineProperty: a stored "__proto__" key stays a plain own key, never a prototype.
      if (isRecord(m) && k.length <= 64) Object.defineProperty(meta, k, { value: m, enumerable: true, writable: true, configurable: true })
    }
  }
  const p: Project = {
    id: raw.id,
    name: str(raw.name, 200, 'Untitled') || 'Untitled',
    createdAt: finite(raw.createdAt) ? raw.createdAt : 0,
    updatedAt: finite(raw.updatedAt) ? raw.updatedAt : 0,
    media: media(raw.media),
    language: typeof raw.language === 'string' && /^[A-Za-z-]{1,16}$/.test(raw.language) ? raw.language : null,
    words,
    meta,
    autoCuts: ranges(raw.autoCuts),
    cutSettings: cuts(raw.cutSettings),
    styleId: typeof raw.styleId === 'string' && /^[a-z0-9-]{1,64}$/.test(raw.styleId) ? raw.styleId : DEFAULT_STYLE_ID,
    brand: sanitizeBrand(raw.brand),
    reframe: reframe(raw.reframe),
  }
  if (Array.isArray(raw.subtitles)) p.subtitles = raw.subtitles.filter(isRecord) as unknown as Project['subtitles']
  // Word fixes reach the audio mix: every field and the patch audio are validated.
  if (raw.wordFixes !== undefined) {
    const fixes = sanitizeWordFixes(raw.wordFixes)
    if (fixes.length) p.wordFixes = fixes
  }
  // Feature blocks (overlays, audio, B-roll, speakers, …) keep their own defaults; carry over
  // only plain values under safe keys.
  for (const [key, v] of Object.entries(raw)) {
    if (CORE_KEYS.has(key) || FORBIDDEN_KEYS.has(key)) continue
    if (isRecord(v) || Array.isArray(v) || typeof v === 'string' || typeof v === 'boolean' || finite(v)) (p as unknown as Record<string, unknown>)[key] = v
  }
  if (isRecord(p.overlays)) p.overlays = overlays(p.overlays)
  return p
}

/**
 * Overlays carried over by the lenient path: imported Lottie files go through the Lottie
 * sanitiser again and stickers keep an animated-art key only when it is well formed.
 */
function overlays(o: Record<string, unknown>): Project['overlays'] {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (!FORBIDDEN_KEYS.has(k)) out[k] = v
  out.lottie = sanitizeLottieAssets(o.lottie)
  if (Array.isArray(o.stickers)) {
    out.stickers = o.stickers.slice(0, 1000).flatMap((s) => {
      if (!isRecord(s)) return []
      const copy: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(s)) if (!FORBIDDEN_KEYS.has(k)) copy[k] = v
      if (copy.lottie !== undefined && (typeof copy.lottie !== 'string' || !STICKER_LOTTIE_KEY.test(copy.lottie))) delete copy.lottie
      return [copy]
    })
  }
  return out as unknown as Project['overlays']
}

/**
 * A stored project through the full .ocproj schema (zod, loaded lazily) when it passes, else the
 * lenient checks above, so an older project that misses a newer field still opens.
 */
export async function restoreStoredProject(raw: unknown): Promise<Project | null> {
  if (!isRecord(raw) || !isProjectId(raw.id)) return null
  try {
    const { validateProject } = await import('../projectfile/schema')
    return validateProject(raw)
  } catch {
    return sanitizeStoredProject(raw)
  }
}

/** The stored project list, keeping only well-formed entries. */
export function sanitizeSummaries(raw: unknown): ProjectSummary[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 100).flatMap((s) =>
    isRecord(s) && isProjectId(s.id)
      ? [
          {
            id: s.id,
            name: str(s.name, 200, 'Untitled'),
            updatedAt: finite(s.updatedAt) ? s.updatedAt : 0,
            duration: finite(s.duration) ? clampTime(s.duration) : 0,
            styleId: str(s.styleId, 64),
            words: finite(s.words) && s.words >= 0 ? Math.min(s.words, MAX_WORDS) : 0,
          },
        ]
      : [],
  )
}

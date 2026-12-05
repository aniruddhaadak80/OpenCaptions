import { z } from 'zod'
import { DEFAULT_FX } from '../ai/fx'
import { DEFAULT_AUDIO } from '../audio/settings'
import { DEFAULT_OVERLAYS } from '../captions/overlays'
import { MAX_LOTTIE_ASSETS, MAX_LOTTIE_BYTES, sanitizeLottieAssets } from '../stickers/lottie-file'
import { DEFAULT_BRAND } from '../captions/types'
import { DEFAULT_CENSOR } from '../censor'
import { DEFAULT_REFRAME } from '../render/frame'
import { DEFAULT_CUTS, type Project } from '../state/project'
import { sanitizeWordFixes } from '../wordfix/types'

/**
 * Validation for project JSON that arrives from outside (an .ocproj someone sent you).
 *
 * The core (media, words, cuts, styles) is checked field by field with zod. Feature settings
 * (overlays, AI fx, audio, censor) are conformed to their defaults: every known field must have
 * the default's type or it falls back to the default, so a crafted file can never hand the
 * renderer a string where it expects a number. Everything passes through `jsonSafe`, which drops
 * prototype-polluting keys and caps depth, string length and array length.
 */

const LIMITS = { words: 200_000, string: 10_000, array: 100_000, depth: 12 }
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export class ProjectFileError extends Error {
  constructor(
    message: string,
    readonly code: 'not-project' | 'newer-version' | 'invalid' | 'missing',
  ) {
    super(message)
    this.name = 'ProjectFileError'
  }
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

/** Deep copy of plain JSON data with dangerous keys removed and sizes capped; undefined if not JSON. */
export function jsonSafe(v: unknown, depth = 0): Json | undefined {
  if (depth > LIMITS.depth) return undefined
  if (v === null || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string') return v.length > LIMITS.string ? v.slice(0, LIMITS.string) : v
  if (Array.isArray(v)) {
    const out: Json[] = []
    for (const item of v.slice(0, LIMITS.array)) {
      const s = jsonSafe(item, depth + 1)
      if (s !== undefined) out.push(s)
    }
    return out
  }
  if (isPlainObject(v)) {
    const out: { [k: string]: Json } = {}
    for (const [k, val] of Object.entries(v)) {
      if (FORBIDDEN_KEYS.has(k) || k.length > 200) continue
      const s = jsonSafe(val, depth + 1)
      if (s !== undefined) out[k] = s
    }
    return out
  }
  return undefined
}

/**
 * `value` shaped like `defaults`: known keys keep the default's type (recursing into objects),
 * unknown keys are kept only when JSON-safe. A non-object value yields a copy of the defaults.
 */
export function conform<T>(defaults: T, value: unknown, depth = 0): T {
  const base = defaults as unknown
  if (!isPlainObject(base)) return defaults
  if (!isPlainObject(value) || depth > LIMITS.depth) return structuredClone(defaults)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k) || k in base) continue
    const s = jsonSafe(v, depth + 1)
    if (s !== undefined) out[k] = s
  }
  for (const [k, d] of Object.entries(base)) {
    const v = value[k]
    if (isPlainObject(d)) out[k] = conform(d, v, depth + 1)
    else if (Array.isArray(d)) out[k] = Array.isArray(v) ? jsonSafe(v, depth + 1) : structuredClone(d)
    else if (d === null) out[k] = v === null || ['string', 'number', 'boolean'].includes(typeof v) ? (jsonSafe(v) ?? null) : null
    else if (typeof d === 'number') out[k] = typeof v === 'number' && Number.isFinite(v) ? v : d
    else if (typeof d === typeof v) out[k] = typeof v === 'string' ? (jsonSafe(v) as string) : v
    else out[k] = d
  }
  return out as T
}

const num = z.number().finite()
const time = num.min(0).max(24 * 3600)
const id = z.string().min(1).max(128)
const str = (max: number) => z.string().max(max)

const wordSchema = z.object({
  id,
  text: str(500),
  start: time,
  end: time,
  confidence: num.min(0).max(1).optional(),
  isFiller: z.boolean().optional(),
  cut: z.boolean().optional(),
  brk: z.enum(['split', 'join']).optional(),
  speaker: str(64).optional(),
  script: z.enum(['low', 'adlib']).optional(),
})

const mediaSchema = z.object({
  name: str(255),
  type: str(100),
  size: num.min(0),
  width: num.min(0).max(16384),
  height: num.min(0).max(16384),
  duration: time,
})

const metaSchema = z.object({
  emphasis: z.boolean().optional(),
  emoji: str(32).optional(),
  color: str(64).optional(),
  scale: num.min(0.1).max(10).optional(),
})

const rangeSchema = z.object({ start: time, end: time })

const stickerSchema = z.object({
  id,
  content: str(64),
  x: num,
  y: num,
  size: num.min(0).max(2),
  start: time,
  end: time.nullable(),
  animation: z.enum(['pop', 'bounce', 'float', 'spin', 'pulse', 'wiggle']),
  rotate: num.min(-3600).max(3600).optional(),
  // Animated stickers (#9): `noto:<code>` or `lottie:<asset id>`; unknown keys are dropped below.
  lottie: z.string().max(80).regex(/^(noto:[0-9a-f_]{1,40}|lottie:[A-Za-z0-9_-]{1,64})$/).optional(),
  speed: num.min(0.05).max(10).optional(),
  loop: z.boolean().optional(),
  flip: z.boolean().optional(),
})

/** Imported Lottie files: shape-checked here, and sanitised again (sanitizeLottie) before they are drawn. */
const lottieAssetSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: str(120),
  json: z.string().max(MAX_LOTTIE_BYTES),
  fr: num.min(1).max(240),
  ip: num,
  op: num,
  w: num.min(1).max(8192),
  h: num.min(1).max(8192),
})

/** B-roll asset ids end up in storage keys and archive paths: keep them to a tight alphabet. */
const assetId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
const brollSchema = z.object({
  assets: z
    .array(
      z.object({
        id: assetId,
        name: str(255),
        kind: z.enum(['image', 'gif', 'video']),
        mime: str(100),
        width: num.min(0).max(16384),
        height: num.min(0).max(16384),
        duration: time,
      }),
    )
    .max(500),
  clips: z
    .array(
      z.object({
        id,
        assetId: assetId.nullable(),
        keyword: str(200).optional(),
        start: time,
        end: time,
        mode: z.enum(['full', 'pip', 'split']),
        transition: z.enum(['cut', 'fade', 'zoom']),
        kenBurns: z.boolean(),
        x: num,
        y: num,
        w: num,
      }),
    )
    .max(2000),
})

const coreSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: str(300),
  createdAt: num.min(0),
  updatedAt: num.min(0),
  media: mediaSchema.nullable(),
  language: str(32).nullable(),
  words: z.array(wordSchema).max(LIMITS.words),
  meta: z.record(id, metaSchema),
  autoCuts: z.array(rangeSchema).max(LIMITS.words),
  styleId: str(100),
  subtitles: z.array(z.object({ start: time, end: time, text: str(2000) })).max(LIMITS.words).optional(),
  broll: brollSchema.optional(),
})

function describeIssue(err: z.ZodError): string {
  const i = err.issues[0]
  return i ? `${i.path.join('.') || 'project'}: ${i.message}` : 'invalid project'
}

/** Validate and normalise untrusted project JSON. Throws ProjectFileError('invalid'). */
export function validateProject(raw: unknown): Project {
  if (!isPlainObject(raw)) throw new ProjectFileError('Project data is not an object', 'invalid')
  const parsed = coreSchema.safeParse(raw)
  if (!parsed.success) throw new ProjectFileError(`Invalid project file (${describeIssue(parsed.error)})`, 'invalid')
  const c = parsed.data
  const ids = new Set<string>()
  for (const w of c.words) {
    if (ids.has(w.id)) throw new ProjectFileError(`Invalid project file (duplicate word id ${w.id})`, 'invalid')
    ids.add(w.id)
  }
  const words = c.words.map((w) => (w.end < w.start ? { ...w, end: w.start } : w))
  const reframe = conform(DEFAULT_REFRAME, raw.reframe)
  if (!['original', '9:16', '1:1', '4:5', '16:9'].includes(reframe.aspect)) reframe.aspect = DEFAULT_REFRAME.aspect
  if (reframe.fit !== 'fill' && reframe.fit !== 'blur') reframe.fit = DEFAULT_REFRAME.fit
  const project: Project = {
    id: c.id,
    name: c.name.trim() || 'Untitled',
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    media: c.media,
    language: c.language,
    words,
    meta: Object.fromEntries(Object.entries(c.meta).filter(([k]) => ids.has(k) && !FORBIDDEN_KEYS.has(k))),
    autoCuts: c.autoCuts.filter((r) => r.end > r.start),
    cutSettings: conform(DEFAULT_CUTS, raw.cutSettings),
    styleId: c.styleId,
    brand: conform(DEFAULT_BRAND, raw.brand),
    reframe,
  }
  if (c.subtitles) project.subtitles = c.subtitles
  if (c.broll) project.broll = c.broll
  if (raw.overlays !== undefined) {
    const o = conform(DEFAULT_OVERLAYS, raw.overlays)
    const stickers = z.array(stickerSchema).max(1000).safeParse(isPlainObject(raw.overlays) ? raw.overlays.stickers : [])
    const lottie = z.array(lottieAssetSchema).max(MAX_LOTTIE_ASSETS).safeParse(isPlainObject(raw.overlays) ? (raw.overlays.lottie ?? []) : [])
    project.overlays = { ...o, stickers: stickers.success ? stickers.data : [], lottie: lottie.success ? sanitizeLottieAssets(lottie.data) : [] }
  }
  if (raw.fx !== undefined) {
    const fx = conform(DEFAULT_FX, raw.fx)
    // A face track is re-analysed on demand; keep it only if it has the expected shape.
    const track = z
      .object({ points: z.array(z.object({ t: time, x: num, y: num }).loose()).max(200_000), coverage: num, fps: num })
      .loose()
      .nullable()
      .safeParse(isPlainObject(raw.fx) ? (raw.fx.track ?? null) : null)
    project.fx = { ...fx, track: track.success ? (jsonSafe(track.data) as typeof fx.track) : null }
  }
  if (raw.audio !== undefined) project.audio = conform(DEFAULT_AUDIO, raw.audio)
  if (raw.censor !== undefined) {
    const cs = conform(DEFAULT_CENSOR, raw.censor)
    const overrides: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(cs.overrides ?? {})) if (ids.has(k) && typeof v === 'boolean') overrides[k] = v
    project.censor = { ...cs, overrides }
  }
  // Word fixes carry their patch audio (base64, larger than the generic string cap): validated on their own.
  if (raw.wordFixes !== undefined) {
    const fixes = sanitizeWordFixes(raw.wordFixes, c.media?.duration || undefined)
    if (fixes.length) project.wordFixes = fixes
  }
  // Fields added by later features are carried over as plain, sanitised JSON.
  const known = new Set([...Object.keys(coreSchema.shape), 'reframe', 'cutSettings', 'brand', 'overlays', 'fx', 'audio', 'censor', 'wordFixes'])
  for (const [k, v] of Object.entries(raw)) {
    if (known.has(k) || FORBIDDEN_KEYS.has(k)) continue
    const s = jsonSafe(v)
    if (s !== undefined) (project as unknown as Record<string, Json>)[k] = s
  }
  return project
}

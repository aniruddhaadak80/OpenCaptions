/**
 * Imported Lottie files: validation, sanitising and timing. Pure (no DOM, no WebAssembly), so it
 * runs in the export worker and in unit tests.
 */

/** Largest Lottie JSON we accept (after sanitising), in bytes. */
export const MAX_LOTTIE_BYTES = 1_500_000
/** Most imported Lottie files per project. */
export const MAX_LOTTIE_ASSETS = 12

/** Timing and size of a Lottie animation, read from its header. */
export interface LottieInfo {
  /** Frames per second. */
  fr: number
  /** In and out point, in frames. */
  ip: number
  op: number
  w: number
  h: number
}

/** An imported Lottie file kept in the project. */
export interface LottieAsset extends LottieInfo {
  id: string
  name: string
  /** Sanitised, minified Lottie JSON. */
  json: string
}

/** Most JSON nodes (objects, arrays and values) an imported file may hold; guards the parser and renderer. */
export const MAX_LOTTIE_NODES = 400_000

export class LottieImportError extends Error {
  override name = 'LottieImportError'
  constructor(
    readonly code: 'too-big' | 'not-json' | 'not-lottie' | 'external-assets',
    message: string,
  ) {
    super(message)
  }
}

const isNum = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Header fields, or null when `v` is not a Lottie animation. */
export function lottieInfo(v: unknown): LottieInfo | null {
  if (!isRecord(v)) return null
  const { fr, ip, op, w, h, layers } = v
  if (!isNum(fr, 1, 240) || !isNum(ip, -1e6, 1e6) || !isNum(op, -1e6, 1e6) || op <= ip) return null
  if (!isNum(w, 1, 8192) || !isNum(h, 1, 8192) || !Array.isArray(layers)) return null
  return { fr, ip, op, w, h }
}

/**
 * Remove what a sticker must not do: run expressions (`x` strings on animated properties, which
 * lottie-web would `eval`; our renderer would not, but the file may travel on) and reference
 * external files (image assets with a URL). Embedded data: images are kept.
 * Returns how many expressions were dropped.
 */
function scrub(node: unknown, depth = 0, count = { n: 0 }): number {
  if (depth > 200) throw new LottieImportError('not-lottie', 'Lottie file is nested too deeply')
  if (++count.n > MAX_LOTTIE_NODES) throw new LottieImportError('too-big', 'Lottie file has too many elements')
  let dropped = 0
  if (Array.isArray(node)) {
    for (const x of node) dropped += scrub(x, depth + 1, count)
    return dropped
  }
  if (!isRecord(node)) return 0
  // An animated property is { a, k, x? }: `x` holds an expression string.
  if ('k' in node && typeof node.x === 'string') {
    delete node.x
    dropped++
  }
  for (const value of Object.values(node)) dropped += scrub(value, depth + 1, count)
  return dropped
}

/** Embedded raster images only: no SVG (it can carry script) and no other media type. */
const EMBEDDED_IMAGE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]*$/

function checkAssets(v: Record<string, unknown>): void {
  const assets = v.assets
  if (assets !== undefined) {
    if (!Array.isArray(assets)) throw new LottieImportError('not-lottie', 'Lottie assets must be a list')
    for (const a of assets) {
      if (!isRecord(a)) throw new LottieImportError('not-lottie', 'Lottie asset must be an object')
      if (a.p === undefined) continue // precomposition
      // Image (or audio) asset: only embedded raster data: URIs, no network, no file paths.
      if (typeof a.p !== 'string' || !EMBEDDED_IMAGE.test(a.p)) throw new LottieImportError('external-assets', 'Lottie file links to external files; embed images (export with "embed images")')
      a.u = ''
      a.e = 1
    }
  }
  // Text layers can point at font files on the web: drop those links (the renderer then uses its own font).
  const fonts = v.fonts
  if (isRecord(fonts) && Array.isArray(fonts.list)) {
    for (const f of fonts.list) if (isRecord(f) && 'fPath' in f) delete f.fPath
  }
}

/** Validate, scrub and minify an imported Lottie JSON file. */
export function sanitizeLottie(text: string): { json: string; info: LottieInfo; expressionsRemoved: number } {
  if (text.length > MAX_LOTTIE_BYTES * 2) throw new LottieImportError('too-big', 'Lottie file is too large')
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    throw new LottieImportError('not-json', 'Not a JSON file')
  }
  const info = lottieInfo(v)
  if (!info || !isRecord(v)) throw new LottieImportError('not-lottie', 'Not a Lottie animation')
  checkAssets(v)
  const expressionsRemoved = scrub(v)
  const json = JSON.stringify(v)
  if (json.length > MAX_LOTTIE_BYTES) throw new LottieImportError('too-big', 'Lottie file is too large')
  return { json, info, expressionsRemoved }
}

/** Animation length in seconds. */
export function lottieDuration(info: LottieInfo): number {
  return (info.op - info.ip) / info.fr
}

/**
 * Frame to show `elapsed` seconds after the sticker appears, counted from the animation's in
 * point (0 .. op - ip). Looping stickers wrap; others hold their last frame. Deterministic, so the
 * preview and the export pick the same frame for the same time.
 */
export function lottieFrame(info: LottieInfo, elapsed: number, opts: { speed?: number; loop?: boolean } = {}): number {
  const total = info.op - info.ip
  if (!(total > 0)) return 0
  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1
  const f = Math.max(0, elapsed) * info.fr * speed
  // Frames are 0 .. total - 1 (the out point itself is not drawn).
  const last = Math.max(0, total - 1)
  if (opts.loop === false) return Math.min(f, last)
  const wrapped = f % total
  return Math.min(wrapped, last)
}

const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A sticker's animated-art key: a bundled Noto emoji or an imported Lottie file. */
export const STICKER_LOTTIE_KEY = /^(noto:[0-9a-f_]{1,40}|lottie:[A-Za-z0-9_-]{1,64})$/

/**
 * Imported Lottie files from a stored or opened project, treated as untrusted: each one is run
 * through {@link sanitizeLottie} again (expressions, outside images and font links removed, size
 * and nesting caps) and its header is re-read from the sanitised JSON, so stored timing fields are
 * never trusted. Malformed entries and duplicate ids are dropped; never throws.
 */
export function sanitizeLottieAssets(raw: unknown): LottieAsset[] {
  if (!Array.isArray(raw)) return []
  const out: LottieAsset[] = []
  const seen = new Set<string>()
  for (const a of raw) {
    if (out.length >= MAX_LOTTIE_ASSETS) break
    if (!isRecord(a) || typeof a.id !== 'string' || !ASSET_ID.test(a.id) || seen.has(a.id) || typeof a.json !== 'string') continue
    try {
      const { json, info } = sanitizeLottie(a.json)
      seen.add(a.id)
      out.push({ id: a.id, name: typeof a.name === 'string' ? a.name.slice(0, 120) : 'Lottie', json, ...info })
    } catch {
      // Not a valid Lottie file any more: drop it (its stickers fall back to their emoji).
    }
  }
  return out
}

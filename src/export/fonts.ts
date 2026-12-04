/**
 * Moving the caption renderer into a worker means the worker needs the same webfonts the page
 * uses. The page loads them through @font-face rules (self-hosted @fontsource files); we read
 * those rules, resolve their URLs, and recreate them as FontFace objects in the worker.
 */

export interface FontSpec {
  family: string
  /** CSS `src` value with absolute URLs. */
  src: string
  weight?: string
  style?: string
  stretch?: string
  unicodeRange?: string
}

const unquote = (s: string) => s.trim().replace(/^["']|["']$/g, '')

/** Rewrite every url(...) in a CSS `src` value to an absolute URL. */
export function absolutizeSrc(src: string, base: string): string {
  return src.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (_m, _q, u: string) => {
    try {
      return `url("${new URL(u, base).href}")`
    } catch {
      return `url("${u}")`
    }
  })
}

/**
 * Whether a CSS unicode-range covers any of the code points. Large CJK families ship ~120 slices
 * per weight; the worker should only fetch the slices the captions actually use.
 */
export function rangeCoversAny(range: string | undefined, codePoints: ReadonlySet<number> | null): boolean {
  if (!range || !codePoints) return true
  for (const part of range.split(',')) {
    const m = /^\s*U\+([0-9a-f?]+)(?:-([0-9a-f]+))?\s*$/i.exec(part)
    if (!m) return true // unknown syntax: keep the face rather than drop glyphs
    const lo = parseInt(m[1].replace(/\?/g, '0'), 16)
    const hi = m[2] ? parseInt(m[2], 16) : m[1].includes('?') ? parseInt(m[1].replace(/\?/g, 'f'), 16) : lo
    for (const cp of codePoints) if (cp >= lo && cp <= hi) return true
  }
  return false
}

function collectRules(rules: CSSRuleList, base: string, wanted: Set<string>, out: FontSpec[], codePoints: ReadonlySet<number> | null) {
  for (const rule of Array.from(rules)) {
    if (typeof CSSFontFaceRule === 'undefined' || !(rule instanceof CSSFontFaceRule)) {
      // @media / @supports / @layer blocks can hold @font-face rules too.
      if ('cssRules' in rule) collectRules((rule as CSSGroupingRule).cssRules, base, wanted, out, codePoints)
      continue
    }
    const style = rule.style
    const family = unquote(style.getPropertyValue('font-family'))
    const src = style.getPropertyValue('src')
    if (!src || !wanted.has(family.toLowerCase())) continue
    const spec: FontSpec = { family, src: absolutizeSrc(src, base) }
    const weight = style.getPropertyValue('font-weight')
    const fstyle = style.getPropertyValue('font-style')
    const stretch = style.getPropertyValue('font-stretch')
    const range = style.getPropertyValue('unicode-range')
    if (weight) spec.weight = weight
    if (fstyle) spec.style = fstyle
    if (stretch) spec.stretch = stretch
    if (range) spec.unicodeRange = range
    if (!rangeCoversAny(range, codePoints)) continue
    out.push(spec)
  }
}

/**
 * @font-face rules of the document for the given families (case-insensitive). With `text`, faces
 * whose unicode-range misses every character of it are skipped.
 */
export function collectFontSpecs(families: readonly string[], text?: string): FontSpec[] {
  if (typeof document === 'undefined') return []
  const wanted = new Set(families.map((f) => f.toLowerCase()))
  const codePoints = text == null ? null : new Set(Array.from(text, (c) => c.codePointAt(0) ?? 0))
  const out: FontSpec[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue // cross-origin sheet
    }
    collectRules(rules, sheet.href ?? document.baseURI, wanted, out, codePoints)
  }
  return out
}

/**
 * Register the fonts in a worker (or any FontFaceSet) and load them.
 * Resolves with the families that have at least one face loaded.
 */
export async function loadFontSpecs(specs: readonly FontSpec[], set: FontFaceSet): Promise<Set<string>> {
  const loaded = new Set<string>()
  await Promise.all(
    specs.map(async (s) => {
      try {
        const desc: FontFaceDescriptors = {}
        if (s.weight) desc.weight = s.weight
        if (s.style) desc.style = s.style
        if (s.stretch) desc.stretch = s.stretch
        if (s.unicodeRange) desc.unicodeRange = s.unicodeRange
        const face = new FontFace(s.family, s.src, desc)
        set.add(face)
        await face.load()
        loaded.add(s.family.toLowerCase())
      } catch {
        /* a subset that fails to load only matters if the whole family fails */
      }
    }),
  )
  return loaded
}

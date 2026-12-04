/**
 * Fonts the caption styles use, bundled into the extension (latin subsets from @fontsource, OFL)
 * plus Noto Sans Bengali / Devanagari for bn/hi captions. Web pages often block third-party font
 * loads with their CSP, so the background reads the bundled files and hands the bytes to the
 * content script, which registers them with the FontFace API (no network fetch involved).
 */

export interface BundledFont {
  family: string
  /** CSS font-weight descriptor: "400" or a variable range "100 900". */
  weight: string
  /** Path inside the extension package. */
  file: string
  /** npm package + file it is copied from at build time. */
  source: string
}

const fs = (pkg: string, file: string, family: string, weight: string): BundledFont => ({
  family,
  weight,
  file: `fonts/${file}`,
  source: `${pkg}/files/${file}`,
})

const STATIC: Record<string, readonly number[]> = {
  Montserrat: [400, 500, 600, 700, 800, 900],
  Poppins: [400, 500, 600, 700, 800, 900],
  'Space Grotesk': [400, 500, 600, 700],
  Caveat: [400, 700],
  Anton: [400],
  'Archivo Black': [400],
  Bangers: [400],
  'Bebas Neue': [400],
  'DM Serif Display': [400],
  'Instrument Serif': [400],
  'Luckiest Guy': [400],
  'Permanent Marker': [400],
}

const slug = (family: string) => family.toLowerCase().replace(/ /g, '-')

export const BUNDLED_FONTS: readonly BundledFont[] = [
  ...Object.entries(STATIC).flatMap(([family, weights]) =>
    weights.map((w) => fs(`@fontsource/${slug(family)}`, `${slug(family)}-latin-${w}-normal.woff2`, family, String(w))),
  ),
  fs('@fontsource-variable/geist', 'geist-latin-wght-normal.woff2', 'Geist Variable', '100 900'),
  fs('@fontsource-variable/geist-mono', 'geist-mono-latin-wght-normal.woff2', 'Geist Mono Variable', '100 900'),
  fs('@fontsource-variable/bricolage-grotesque', 'bricolage-grotesque-latin-wght-normal.woff2', 'Bricolage Grotesque Variable', '200 800'),
  fs('@fontsource/noto-sans-bengali', 'noto-sans-bengali-bengali-700-normal.woff2', 'Noto Sans Bengali', '700'),
  fs('@fontsource/noto-sans-devanagari', 'noto-sans-devanagari-devanagari-700-normal.woff2', 'Noto Sans Devanagari', '700'),
]

/** Regular weights for the popup's Bengali / Hindi body text (not sent to pages). */
export const POPUP_FONTS: readonly BundledFont[] = [
  fs('@fontsource/noto-sans-bengali', 'noto-sans-bengali-bengali-400-normal.woff2', 'Noto Sans Bengali', '400'),
  fs('@fontsource/noto-sans-devanagari', 'noto-sans-devanagari-devanagari-400-normal.woff2', 'Noto Sans Devanagari', '400'),
]

/**
 * Files to load for a style's font at a given weight: the closest bundled weight of that family,
 * plus the Bengali and Devanagari fallbacks the renderer's font stack names.
 */
export function fontsFor(family: string, weight: number): BundledFont[] {
  const same = BUNDLED_FONTS.filter((f) => f.family === family)
  let pick: BundledFont | undefined
  if (same.length) {
    pick = same.reduce((a, b) => {
      const d = (f: BundledFont) => {
        const [lo, hi = lo] = f.weight.split(' ').map(Number)
        return weight < lo ? lo - weight : weight > hi ? weight - hi : 0
      }
      return d(b) < d(a) ? b : a
    })
  }
  const fallbacks = BUNDLED_FONTS.filter((f) => (f.family === 'Noto Sans Bengali' || f.family === 'Noto Sans Devanagari') && f.weight === '700')
  return pick ? [pick, ...fallbacks] : fallbacks
}

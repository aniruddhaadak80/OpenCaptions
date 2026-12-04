/** WCAG 2.x contrast helpers. Colours: #rgb, #rrggbb or rgb()/rgba() strings. */

export type Rgba = [number, number, number, number]

export function parseColor(c: string): Rgba {
  const s = c.trim().toLowerCase()
  if (s.startsWith('#')) {
    const h = s.length === 4 ? [...s.slice(1)].map((x) => x + x).join('') : s.slice(1, 7)
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1]
  }
  const m = s.match(/rgba?\(([^)]+)\)/)
  if (!m) throw new Error(`Unsupported colour: ${c}`)
  const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
  return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1]
}

/** Paint `top` over an opaque `bottom`. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3]
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1]
}

export function luminance([r, g, b]: Rgba): number {
  const f = (v: number) => {
    const x = v / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/** Contrast ratio of text `fg` on background `bg` (translucent colours are composited onto `base`). */
export function contrastRatio(fg: string, bg: string, base = '#ffffff'): number {
  const b = composite(parseColor(bg), parseColor(base))
  const f = composite(parseColor(fg), b)
  const [l1, l2] = [luminance(f), luminance(b)].sort((x, y) => y - x)
  return (l1 + 0.05) / (l2 + 0.05)
}

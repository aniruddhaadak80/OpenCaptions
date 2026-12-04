/**
 * Bengali / Devanagari fallbacks for text drawn outside the DOM font stacks.
 *
 * The DOM picks the bundled Noto faces up by itself through their unicode-range
 * (src/styles/indic-fonts.css). A canvas does not: it draws with whatever faces are already
 * loaded and never starts a download, so Hindi or Bengali text on a machine without an Indic
 * system font shows empty boxes. Canvas code uses these stacks and calls ensureScriptFonts()
 * with the text it is about to draw, then redraws once the faces arrive.
 */

/** Families that cover Bengali and Devanagari, in stack order. */
export const INDIC_FAMILIES = ['Noto Sans Bengali', 'Noto Sans Devanagari'] as const

const INDIC = INDIC_FAMILIES.map((f) => `"${f}"`).join(', ')

/** Canvas stack for interface text (matches --font-sans). */
export const UI_FONT_STACK = `"Geist Variable", ${INDIC}, system-ui, sans-serif`
/** Canvas stack for monospace labels (matches --font-mono). */
export const MONO_FONT_STACK = `"Geist Mono Variable", ${INDIC}, ui-monospace, monospace`

const BENGALI = /\p{Script=Bengali}/u
// The danda (।, ॥) is shared by both scripts; only the Devanagari face is needed for it alone.
const DEVANAGARI = /[\p{Script=Devanagari}\u0964\u0965]/u

/** The Indic families a string needs (empty for Latin-only text). */
export function scriptFamiliesFor(text: string): string[] {
  const out: string[] = []
  if (BENGALI.test(text)) out.push('Noto Sans Bengali')
  if (DEVANAGARI.test(text)) out.push('Noto Sans Devanagari')
  return out
}

const SAMPLE: Record<string, string> = { 'Noto Sans Bengali': 'অআ', 'Noto Sans Devanagari': 'अआ' }

const ready = new Set<string>()
const pending = new Map<string, Promise<boolean>>()

/** Whether the face for this family and weight is already loaded (no download needed). */
export function isScriptFontReady(family: string, weight: number): boolean {
  return ready.has(`${weight} ${family}`)
}

/**
 * Load the Bengali / Devanagari faces the text needs at this weight.
 * Resolves true when at least one face was newly loaded (the caller should redraw), false when
 * nothing was needed, everything was already loaded, or the browser has no FontFaceSet.
 */
export async function ensureScriptFonts(text: string, weight = 400): Promise<boolean> {
  if (typeof document === 'undefined' || !document.fonts) return false
  const families = scriptFamiliesFor(text).filter((f) => !isScriptFontReady(f, weight))
  if (!families.length) return false
  const results = await Promise.all(
    families.map((family) => {
      const key = `${weight} ${family}`
      let p = pending.get(key)
      if (!p) {
        p = document.fonts
          .load(`${weight} 16px "${family}"`, SAMPLE[family])
          .then((faces) => {
            if (faces.length) ready.add(key)
            return faces.length > 0
          })
          .catch(() => false)
          .finally(() => pending.delete(key))
        pending.set(key, p)
      }
      return p
    }),
  )
  return results.some(Boolean)
}

/** Test hook: forget which faces were loaded. */
export function resetScriptFontsForTest(): void {
  ready.clear()
  pending.clear()
}

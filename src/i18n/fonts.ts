import { loadScriptCss, type Script } from '../captions/script-fonts'
import type { Locale } from './index'

/** UI locales whose script needs a webfont we do not ship in the main bundle. */
const UI_SCRIPTS: Partial<Record<Locale, { scripts: Script[]; weights: (400 | 500 | 600 | 700)[] }>> = {
  ta: { scripts: ['tamil'], weights: [400, 500, 600, 700] },
  te: { scripts: ['telugu'], weights: [400, 500, 600, 700] },
  gu: { scripts: ['gujarati'], weights: [400, 500, 600, 700] },
  ar: { scripts: ['arabic'], weights: [400, 500, 600, 700] },
  // Nastaliq for Urdu prose; Noto Sans Arabic covers any glyph it lacks.
  ur: { scripts: ['urdu', 'arabic'], weights: [400, 700] },
  ja: { scripts: ['japanese'], weights: [400, 700] },
}

/** Load the UI webfont for a locale's script (no-op for Latin, Bengali and Devanagari). */
export function ensureUiFont(l: Locale): Promise<void> {
  const need = UI_SCRIPTS[l]
  if (!need) return Promise.resolve()
  return Promise.all(need.scripts.map((s) => loadScriptCss(s, need.weights))).then(() => undefined)
}

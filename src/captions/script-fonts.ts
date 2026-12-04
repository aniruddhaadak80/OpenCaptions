/**
 * Noto webfonts for scripts beyond Latin, Bengali and Devanagari, loaded only when a script is
 * actually used: by the UI language (ta, te, gu, ar, ur, ja) or by caption text in that script.
 * Each loader is a dynamic import of the @fontsource CSS, so Vite splits it into its own chunk and
 * the font files themselves still download per unicode-range subset, on demand.
 */

export type Script = 'tamil' | 'telugu' | 'gujarati' | 'arabic' | 'urdu' | 'japanese'

/** Family each script renders with. Urdu UI text uses Nastaliq; captions use Noto Sans Arabic. */
export const SCRIPT_FAMILY: Record<Script, string> = {
  tamil: 'Noto Sans Tamil',
  telugu: 'Noto Sans Telugu',
  gujarati: 'Noto Sans Gujarati',
  arabic: 'Noto Sans Arabic',
  urdu: 'Noto Nastaliq Urdu',
  japanese: 'Noto Sans JP',
}

const SCRIPT_TEST: [Exclude<Script, 'urdu'>, RegExp][] = [
  ['tamil', /[\u0B80-\u0BFF]/],
  ['telugu', /[\u0C00-\u0C7F]/],
  ['gujarati', /[\u0A80-\u0AFF]/],
  ['arabic', /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/],
  ['japanese', /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF66-\uFF9F]/],
]

/** Scripts (with a lazily loaded font) that occur in `text`. */
export function scriptsIn(text: string): Exclude<Script, 'urdu'>[] {
  return SCRIPT_TEST.filter(([, re]) => re.test(text)).map(([s]) => s)
}

type Weight = 400 | 500 | 600 | 700
const CSS: Record<Script, Partial<Record<Weight, () => Promise<unknown>>>> = {
  tamil: {
    400: () => import('@fontsource/noto-sans-tamil/tamil-400.css'),
    500: () => import('@fontsource/noto-sans-tamil/tamil-500.css'),
    600: () => import('@fontsource/noto-sans-tamil/tamil-600.css'),
    700: () => import('@fontsource/noto-sans-tamil/tamil-700.css'),
  },
  telugu: {
    400: () => import('@fontsource/noto-sans-telugu/telugu-400.css'),
    500: () => import('@fontsource/noto-sans-telugu/telugu-500.css'),
    600: () => import('@fontsource/noto-sans-telugu/telugu-600.css'),
    700: () => import('@fontsource/noto-sans-telugu/telugu-700.css'),
  },
  gujarati: {
    400: () => import('@fontsource/noto-sans-gujarati/gujarati-400.css'),
    500: () => import('@fontsource/noto-sans-gujarati/gujarati-500.css'),
    600: () => import('@fontsource/noto-sans-gujarati/gujarati-600.css'),
    700: () => import('@fontsource/noto-sans-gujarati/gujarati-700.css'),
  },
  arabic: {
    400: () => import('@fontsource/noto-sans-arabic/arabic-400.css'),
    500: () => import('@fontsource/noto-sans-arabic/arabic-500.css'),
    600: () => import('@fontsource/noto-sans-arabic/arabic-600.css'),
    700: () => import('@fontsource/noto-sans-arabic/arabic-700.css'),
  },
  urdu: {
    400: () => import('@fontsource/noto-nastaliq-urdu/arabic-400.css'),
    700: () => import('@fontsource/noto-nastaliq-urdu/arabic-700.css'),
  },
  // Full-weight files: ~120 unicode-range slices each, so only the kanji on screen download.
  japanese: {
    400: () => import('@fontsource/noto-sans-jp/400.css'),
    700: () => import('@fontsource/noto-sans-jp/700.css'),
  },
}

const pending = new Map<string, Promise<void>>()

/** Register the @font-face rules for a script at the given weights (each only once). */
export function loadScriptCss(script: Script, weights: readonly Weight[]): Promise<void> {
  return Promise.all(
    weights.map((w) => {
      const load = CSS[script][w]
      if (!load) return undefined
      const key = `${script}-${w}`
      let p = pending.get(key)
      if (!p) {
        p = load().then(
          () => undefined,
          () => {
            pending.delete(key) // offline before the chunk was cached: try again next time
          },
        )
        pending.set(key, p)
      }
      return p
    }),
  ).then(() => undefined)
}

const SAMPLE: Record<Script, string> = {
  tamil: 'தமிழ்',
  telugu: 'తెలుగు',
  gujarati: 'ગુજરાતી',
  arabic: 'العربية',
  urdu: 'اردو',
  japanese: '日本語の字幕',
}

/**
 * Make sure caption text renders in its script on canvas: register the bold Noto face for every
 * script found in `text` and wait for the glyphs it needs. Resolves with the families loaded.
 */
export async function ensureCaptionScripts(text: string): Promise<string[]> {
  const scripts = scriptsIn(text)
  if (!scripts.length || typeof document === 'undefined') return []
  await Promise.all(scripts.map((s) => loadScriptCss(s, [700])))
  if (document.fonts) {
    await Promise.all(
      scripts.map((s) => document.fonts.load(`700 48px "${SCRIPT_FAMILY[s]}"`, text.slice(0, 400) || SAMPLE[s]).catch(() => undefined)),
    )
  }
  return scripts.map((s) => SCRIPT_FAMILY[s])
}
